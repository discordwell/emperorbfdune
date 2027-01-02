//! All that flies, shells, rockets, flames: src/simulation/combat/Shots.ts.
use crate::calls;
use crate::damage::{aim_at, blast, blast_gap, hit, share, side_of, Culprit};
use crate::fighters::{gap_to, height_at, is_foe, lives, of, owner};
use crate::math::{atan2, cos, hypot, max, min, round, sin, to_i32, PI};
use crate::nearby::{self, Around};
use crate::world::{at, is, World, MOST_SHOTS};

/// Steps between two bites of gas that stays where its jet ended
const GAS_BITES: i32 = 10;
/// A straight shell hits what stands this near to where it comes down.
const TOUCH: f64 = 0.75;
const AT_THE_WALL: f64 = 0.2;
/// Half the width of a sound wave or a gas jet that has no `BlastRadius`
const LEAST_WIDTH: f64 = 1.0;
/// So many units are looked at around one shot.
const MOST_AROUND: usize = 1024;

/// `Flight` of combat/Arsenal.ts
pub const INSTANT: u8 = 0;
pub const HOMING: u8 = 2;
pub const ARC: u8 = 3;
pub const STREAM: u8 = 4;

pub fn stream_width(w: &World, gun: usize) -> f64 { if w.gun_blast[gun] > 0.0 { w.gun_blast[gun] } else { LEAST_WIDTH } }

/// Steps from the gun to what stands so far away; for what does not fly along a line to there, as if it did
pub fn flight_time(w: &World, gun: usize, far: f64) -> f64 {
    match w.gun_flight[gun] {
        INSTANT => 0.0,
        // Thrown at 45 degrees: far = speed² / gravity
        ARC => max(4.0, round((2.0 * far / w.rules_gravity[0]).sqrt())),
        _ => max(1.0, round(far / w.gun_speed[gun])),
    }
}

/// Fire at a body (`target` >= 0) or at a place.
pub fn fire(w: &mut World, gun: usize, shooter: i32, target: i32, x: f64, z: f64, strength: f64) {
    let s = at(shooter);
    let (sx, sz) = (w.Position_x[s] as f64, w.Position_z[s] as f64);
    let (x, z) = if target >= 0 { aim_at(w, target, sx, sz) } else { (x, z) };
    calls::fired(w, gun as i32, shooter, target, x, z);

    let by = Culprit { eid: shooter, owner: owner(w, shooter), spares_own: target >= 0 && (w.ft_building[at(target)] == 1 || w.lo_flags[of(w, target)] & is::WORM != 0) };
    let flight = w.gun_flight[gun];
    if flight == INSTANT {
        if w.gun_blast[gun] > 0.0 { let in_air = target >= 0 && w.ft_flies[at(target)] == 1; blast(w, gun, x, z, in_air, by, strength, -1); }
        else if target >= 0 { hit(w, gun, target, by, strength); }
        return;
    }
    let i = w.sh_count[0] as usize;
    if i >= MOST_SHOTS { return; }
    w.sh_count[0] += 1;
    w.sh_fired[0] += 1;
    w.sh_gun[i] = gun as i32;
    w.sh_serial[i] = w.sh_fired[0];
    let (dx, dz) = (x - sx, z - sz);
    let far = max(0.01, (dx * dx + dz * dz).sqrt());
    w.sh_fromX[i] = sx as f32; w.sh_x[i] = sx as f32;
    w.sh_fromZ[i] = sz as f32; w.sh_z[i] = sz as f32;
    w.sh_fromY[i] = (w.Position_y[s] as f64 + 1.0) as f32; w.sh_y[i] = w.sh_fromY[i];
    w.sh_toX[i] = x as f32; w.sh_toZ[i] = z as f32;
    w.sh_toY[i] = ((if target >= 0 { w.Position_y[at(target)] as f64 } else { height_at(w, x, z) }) + 0.5) as f32;
    let (mut speed, range) = (w.gun_speed[gun], w.gun_range[gun]);
    let life = match flight {
        STREAM => max(2.0, round((max(range, far) + 1.0) / speed)),
        HOMING => round((range * 2.0 + 8.0) / speed),
        _ => flight_time(w, gun, far),
    };
    if flight == ARC { speed = far / life; }
    w.sh_vx[i] = (dx / far * speed) as f32; w.sh_vz[i] = (dz / far * speed) as f32;
    if flight == HOMING && w.gun_turns[gun] == 0 && w.gun_homingDelay[gun] > 0.0 {
        let ahead = w.Rotation_y[s] as f64;
        w.sh_vx[i] = (sin(ahead) * speed) as f32; w.sh_vz[i] = (cos(ahead) * speed) as f32;
    }
    w.sh_age[i] = 0; w.sh_life[i] = to_i32(life);
    w.sh_owner[i] = by.owner;
    w.sh_sparesOwn[i] = by.spares_own as u8;
    w.sh_shooter[i] = shooter; w.sh_shooterSerial[i] = w.ft_serial[s] as i32;
    w.sh_target[i] = target; w.sh_targetSerial[i] = if target >= 0 { w.ft_serial[at(target)] as i32 } else { 0 };
    w.sh_strength[i] = strength as f32;
    w.sh_expected[i] = 0.0;
    if target >= 0 && flight != STREAM {
        w.sh_expected[i] = (w.gun_damage[gun] * strength * share(w, gun, target)) as f32;
        let t = at(target);
        w.ft_incoming[t] = (w.ft_incoming[t] as f64 + w.sh_expected[i] as f64) as f32;
    }
}

pub fn update(w: &mut World) {
    for i in (0..w.sh_count[0] as usize).rev() { if advance(w, i) { remove(w, i); } }
}

/// True when the shot is over
fn advance(w: &mut World, i: usize) -> bool {
    let (gun, shooter) = (w.sh_gun[i] as usize, w.sh_shooter[i]);
    let is_there = w.ft_serial[at(shooter)] == w.sh_shooterSerial[i] as u32 && lives(w, shooter);
    let by = Culprit { eid: if is_there { shooter } else { -1 }, owner: w.sh_owner[i], spares_own: w.sh_sparesOwn[i] == 1 };
    let mut target = w.sh_target[i];
    if target >= 0 && (w.ft_serial[at(target)] != w.sh_targetSerial[i] as u32 || !lives(w, target)) { target = -1; w.sh_target[i] = -1; }
    w.sh_age[i] += 1;
    let flight = w.gun_flight[gun];
    if flight == STREAM { return flow(w, i, gun, by); }

    let (age, life) = (w.sh_age[i], w.sh_life[i]);
    if flight == HOMING {
        if target >= 0 {
            let (x, z) = aim_at(w, target, w.sh_x[i] as f64, w.sh_z[i] as f64);
            w.sh_toX[i] = x as f32; w.sh_toZ[i] = z as f32; w.sh_toY[i] = (w.Position_y[at(target)] as f64 + 0.5) as f32;
        }
        let (dx, dz) = (w.sh_toX[i] as f64 - w.sh_x[i] as f64, w.sh_toZ[i] as f64 - w.sh_z[i] as f64);
        let (far, speed) = ((dx * dx + dz * dz).sqrt(), w.gun_speed[gun]);
        if far <= speed + 0.5 || age >= life {
            w.sh_x[i] = w.sh_toX[i]; w.sh_y[i] = w.sh_toY[i]; w.sh_z[i] = w.sh_toZ[i];
            land(w, i, gun, target, by);
            return true;
        }
        if age as f64 > w.gun_homingDelay[gun] { steer(w, i, gun, dx, dz, far); }
        w.sh_y[i] = (w.sh_y[i] as f64 + (w.sh_toY[i] as f64 - w.sh_y[i] as f64) * min(1.0, speed / far)) as f32;
    } else {
        let t = age as f64 / life as f64;
        w.sh_y[i] = (w.sh_fromY[i] as f64 + (w.sh_toY[i] as f64 - w.sh_fromY[i] as f64) * t) as f32;
        if flight == ARC {
            let far = hypot(w.sh_toX[i] as f64 - w.sh_fromX[i] as f64, w.sh_toZ[i] as f64 - w.sh_fromZ[i] as f64);
            w.sh_y[i] = (w.sh_y[i] as f64 + far * t * (1.0 - t)) as f32;
        }
    }
    go_on(w, i);
    if age < life { return false; }
    if flight != HOMING { land(w, i, gun, target, by); }
    true
}

#[inline(always)]
fn go_on(w: &mut World, i: usize) {
    w.sh_x[i] = (w.sh_x[i] as f64 + w.sh_vx[i] as f64) as f32;
    w.sh_z[i] = (w.sh_z[i] as f64 + w.sh_vz[i] as f64) as f32;
}

/// Through everybody to the end of its range. Gas stays there for `LingerDuration` steps with `LingerDamage` percent of its strength.
fn flow(w: &mut World, i: usize, gun: usize, by: Culprit) -> bool {
    let (age, life) = (w.sh_age[i], w.sh_life[i]);
    let (over, strength) = (age - life, w.sh_strength[i] as f64);
    if over <= 0 {
        go_on(w, i);
        w.sh_y[i] = (w.sh_fromY[i] as f64 + (w.sh_toY[i] as f64 - w.sh_fromY[i] as f64) * age as f64 / life as f64) as f32;
        sweep(w, i, gun, by, strength);
    } else if over == 1 { w.sh_vx[i] = 0.0; w.sh_vz[i] = 0.0; }
    else if over % GAS_BITES == 0 { sweep(w, i, gun, by, strength * GAS_BITES as f64 * w.gun_lingerDamage[gun] / 100.0); }
    over as f64 >= w.gun_lingerDuration[gun]
}

fn steer(w: &mut World, i: usize, gun: usize, dx: f64, dz: f64, far: f64) {
    let now = atan2(w.sh_vx[i] as f64, w.sh_vz[i] as f64);
    let mut turn = atan2(dx, dz) - now;
    if turn > PI { turn -= 2.0 * PI; } else if turn < -PI { turn += 2.0 * PI; }
    // Near its target it turns as sharply as it must, or it would circle around it
    let most = if far < 4.0 { PI } else { w.gun_steer[gun] };
    let angle = now + max(-most, min(most, turn));
    w.sh_vx[i] = (sin(angle) * w.gun_speed[gun]) as f32;
    w.sh_vz[i] = (cos(angle) * w.gun_speed[gun]) as f32;
}

fn land(w: &mut World, i: usize, gun: usize, target: i32, by: Culprit) {
    let (x, z, strength) = (w.sh_x[i] as f64, w.sh_z[i] as f64, w.sh_strength[i] as f64);
    calls::landed(w, gun as i32, x, w.sh_y[i] as f64, z, by.owner);
    if w.gun_blast[gun] > 0.0 {
        let in_air = target >= 0 && w.ft_flies[at(target)] == 1;
        blast(w, gun, x, z, in_air, by, strength, -1);
        return;
    }
    let is_hit = target >= 0 && (w.gun_flight[gun] == HOMING || gap_to(w, x, z, target) <= TOUCH);
    let victim = if is_hit { target } else { standing_at(w, x, z, gun, by.owner) };
    if victim >= 0 { hit(w, gun, victim, by, strength); }
}

/// The enemy whose body a shell meets where it comes down
fn standing_at(w: &mut World, x: f64, z: f64, gun: usize, side: i32) -> i32 {
    if w.gun_hitsGround[gun] == 0 { return -1; }
    let (mut best, mut near) = (-1, TOUCH);
    nearby::each(w, x, z, 3.0, MOST_AROUND, |w, eid| {
        if w.ft_flies[at(eid)] != 0 || !is_foe(w, side, eid) { return; }
        let gap = gap_to(w, x, z, eid);
        if gap <= near && lives(w, eid) { near = gap; best = eid; }
    });
    if best < 0 {
        nearby::each_building(w, Around::foes(w, side, false, x, z, AT_THE_WALL), |w, eid| {
            if best < 0 && is_foe(w, side, eid) && gap_to(w, x, z, eid) <= AT_THE_WALL && lives(w, eid) { best = eid; }
        });
    }
    best
}

/// A jet hurts whoever is in it in each step, as in the original, so one behind the other gets it too.
fn sweep(w: &mut World, i: usize, gun: usize, by: Culprit, strength: f64) {
    let (width, x, z, shooter) = (stream_width(w, gun), w.sh_x[i] as f64, w.sh_z[i] as f64, w.sh_shooter[i]);
    let sear = |w: &mut World, eid: i32| {
        let share = side_of(w, gun, eid, by);
        if share > 0.0 { hit(w, gun, eid, by, strength * share); }
    };
    nearby::each(w, x, z, width + 3.0, MOST_AROUND, |w, eid| {
        if eid != shooter && w.ft_flies[at(eid)] == 0 && lives(w, eid) && blast_gap(w, x, z, eid) < width { sear(w, eid); }
    });
    nearby::each_building(w, Around::all(w, x, z, width), |w, eid| if gap_to(w, x, z, eid) < width { sear(w, eid); });
}

fn remove(w: &mut World, i: usize) {
    let (expected, target) = (w.sh_expected[i] as f64, w.sh_target[i]);
    if expected > 0.0 && target >= 0 { let t = at(target); w.ft_incoming[t] = max(0.0, w.ft_incoming[t] as f64 - expected) as f32; }
    w.sh_count[0] -= 1;
    let last = w.sh_count[0] as usize;
    if i == last { return; }
    macro_rules! move_up { ($($column:ident)*) => { $(w.$column[i] = w.$column[last];)* } }
    move_up!(sh_gun sh_serial sh_x sh_y sh_z sh_vx sh_vz sh_fromX sh_fromY sh_fromZ sh_toX sh_toY sh_toZ sh_age sh_life sh_owner sh_shooter sh_shooterSerial sh_target sh_targetSerial sh_strength sh_expected sh_sparesOwn);
}

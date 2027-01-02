//! How Ornithopters and Gunships attack: AttackRuns of src/simulation/Aircraft.ts.
use crate::math::{angle_between, cos, hypot, max, min, sin};
use crate::world::{at, World};

/// World units: a run ends so near to its target, leads so far past it, and nobody turns to a target that is nearer than this.
const OVER: f64 = 4.0;
const PAST: f64 = 22.0;
const TOO_NEAR: f64 = 26.0;
/// Steps after which it turns back in any case
const LONGEST_WAY_OUT: i32 = 60;
/// A gunship circles so far from the target's walls, and flies so far ahead along the circle.
const RING: f64 = 5.0;
const LEAST_RING: f64 = 8.5;
const AHEAD: f64 = 0.8;
/// Steps between the shots of one run, and the most it saves for one while it turns
const BURST: f64 = 5.0;
const MOST_SAVED: f64 = 4.0;

/// Where it flies in this step, and whether it may shoot. `size`: from the middle of the target to its walls.
pub fn steer(w: &mut World, eid: i32, target: i32, size: f64, turns_round: bool, reload: f64) -> (f64, f64, bool) {
    let (e, t, step) = (at(eid), at(target), w.cb_step[0]);
    let (x, z, tx, tz) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.Position_x[t] as f64, w.Position_z[t] as f64);
    let far = hypot(tx - x, tz - z);
    if turns_round {
        let ring = max(LEAST_RING, size + RING);
        if far > ring + 9.0 { return (tx, tz, true); }
        let ahead = angle_between(tx, tz, x, z) + if eid % 2 != 0 { AHEAD } else { -AHEAD };
        return (tx + sin(ahead) * ring, tz + cos(ahead) * ring, true);
    }

    if w.run_has[e] == 0 { w.run_count[e] = 0; w.run_saved[e] = 0.0; }
    if w.run_has[e] == 0 || w.run_target[e] != target {
        w.run_has[e] = 1; w.run_target[e] = target; w.run_isLeaving[e] = 0; w.run_exitX[e] = 0.0; w.run_exitZ[e] = 0.0; w.run_since[e] = step;
    }
    w.run_saved[e] = min(MOST_SAVED, w.run_saved[e] + 1.0 / reload);
    let to_target = angle_between(x, z, tx, tz);
    let ahead = w.Rotation_y[e] as f64;
    let is_behind = cos(to_target - ahead) < 0.5;
    if w.run_isLeaving[e] == 0 && (far < OVER || (is_behind && far < TOO_NEAR)) {
        // It turns away to one side, and next time to the other
        let away = ahead + if (eid + w.run_count[e]) % 2 != 0 { 0.45 } else { -0.45 };
        w.run_isLeaving[e] = 1; w.run_since[e] = step; w.run_count[e] += 1;
        w.run_exitX[e] = x + sin(away) * PAST; w.run_exitZ[e] = z + cos(away) * PAST;
    }
    if w.run_isLeaving[e] != 0 {
        if hypot(w.run_exitX[e] - x, w.run_exitZ[e] - z) < 6.0 || step - w.run_since[e] > LONGEST_WAY_OUT { w.run_isLeaving[e] = 0; }
        else { return (w.run_exitX[e], w.run_exitZ[e], false); }
    }
    // Several of them do not fly in one line
    let beside = ((eid % 3 - 1) * 2) as f64;
    (tx + cos(to_target) * beside, tz - sin(to_target) * beside, true)
}

/// Steps until its next shot: what it could not shoot while it turned follows in one burst.
pub fn reload(w: &mut World, eid: i32, usual: f64) -> f64 {
    let e = at(eid);
    if w.run_has[e] == 0 || w.run_saved[e] < 1.0 { return usual; }
    let saved = w.run_saved[e];
    w.run_saved[e] = saved - 1.0;
    if saved >= 2.0 { BURST } else { usual }
}

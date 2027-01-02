//! Everything that both halves of the engine look at: one block of memory with a column for each field. TypeScript has a
//! typed array over each of them by its name (src/engine/Engine.ts), so what stands here is the only list of them.

/// No unit, building or corpse has a number from here on. A power of two, so that an index needs no check.
pub const MAX: usize = 1 << 15;
/// The largest map has 256 tiles on each side.
pub const TILES: usize = 1 << 16;
/// Corners of its tiles
pub const CORNERS: usize = 257 * 257;
/// Cells of 2 tiles for sight, of 8 world units for who is near
pub const SIGHT_CELLS: usize = 1 << 14;
pub const NEAR_CELLS: usize = 1 << 12;
pub const MOST_SHOTS: usize = 4096;
pub const MOST_BETRAYED: usize = 1 << 16;
pub const MOST_REVEALED: usize = 256;
pub const MOST_SHELLERS: usize = 1 << 14;
pub const MOST_AT_DOORS: usize = 1 << 12;
pub const MOST_PERILS: usize = 64;
/// Numbers that the owner of a unit can have
pub const OWNERS: usize = 256;
pub const GROUPS: usize = 1024;
pub const GUNS: usize = 2048;
pub const LOADOUTS: usize = 1024;
/// Armour classes, guns of one unit, ranks
pub const ARMOURS: usize = 16;
pub const GUNS_OF_ONE: usize = 4;
pub const RANKS: usize = 8;
pub const SIDES: usize = 16;

/// What can lie in a column, and its name for TypeScript
pub trait Number: Copy { const NAME: &'static str; }
macro_rules! numbers { ($($t:ty),*) => { $(impl Number for $t { const NAME: &'static str = stringify!($t); })* } }
numbers!(u8, i8, u16, i16, u32, i32, f32, f64);

pub struct Column { pub name: &'static str, pub kind: &'static str, pub offset: usize, pub len: usize }

macro_rules! world {
    ($($(#[$note:meta])* $name:ident : $t:ty, $n:expr;)*) => {
        #[repr(C)]
        #[allow(non_snake_case)]
        pub struct World { $($(#[$note])* pub $name: [$t; $n],)* }
        pub static COLUMNS: &[Column] = &[$(Column { name: stringify!($name), kind: <$t as Number>::NAME, offset: core::mem::offset_of!(World, $name), len: $n }),*];
    };
}

world! {
    // --- The entities, as in src/core/ECS.ts: Component_field ---
    Position_x: f32, MAX; Position_y: f32, MAX; Position_z: f32, MAX;
    Velocity_x: f32, MAX; Velocity_y: f32, MAX; Velocity_z: f32, MAX;
    Rotation_y: f32, MAX;
    TurretRotation_y: f32, MAX; TurretRotation_y2: f32, MAX;
    Health_current: f32, MAX; Health_max: f32, MAX;
    Owner_playerId: u8, MAX;
    UnitType_id: u16, MAX;
    BuildingType_id: u16, MAX;
    MoveTarget_x: f32, MAX; MoveTarget_z: f32, MAX; MoveTarget_active: u8, MAX;
    AttackTarget_entityId: u32, MAX; AttackTarget_active: u8, MAX;
    Harvester_spiceCarried: f32, MAX; Harvester_maxCapacity: f32, MAX; Harvester_state: u8, MAX; Harvester_unloadRate: f32, MAX;
    Body_radius: f32, MAX; Body_halfX: f32, MAX; Body_halfZ: f32, MAX;
    Selectable_selected: u8, MAX;
    Combat_weaponId: u16, MAX; Combat_attackRange: f32, MAX; Combat_fireTimer: f32, MAX; Combat_rof: f32, MAX; Combat_salvo: u8, MAX; Combat_fireTimer2: f32, MAX; Combat_salvo2: u8, MAX;
    Armour_type: u8, MAX;
    Production_queueSlot0: u16, MAX; Production_progress: f32, MAX; Production_active: u8, MAX;
    PowerSource_amount: i16, MAX;
    Veterancy_xp: u32, MAX; Veterancy_rank: u8, MAX;
    Speed_max: f32, MAX; Speed_turnRate: f32, MAX; Speed_acceleration: f32, MAX; Speed_current: f32, MAX;
    ViewRange_range: f32, MAX;
    Shield_current: f32, MAX; Shield_max: f32, MAX;
    Renderable_modelId: u16, MAX; Renderable_sceneIndex: i32, MAX;
    /// A bit for each component that an entity has (`has` below)
    components: u32, MAX;

    // --- The queries of ECS.ts, in their order, as they were when the step began; who comes meanwhile is added at the end ---
    movable: i32, MAX; movable_count: i32, 1;
    armed: i32, MAX; armed_count: i32, 1;
    units: i32, MAX; units_count: i32, 1;
    buildings: i32, MAX; buildings_count: i32, 1;

    // --- What all share ---
    /// State of `simRng` (utils/DeterministicRNG.ts)
    random: i32, 4;
    /// Who takes whom for what: [from * SIDES + to], 0 friend, 1 neutral, 2 enemy (simulation/Diplomacy.ts)
    relations: u8, SIDES * SIDES;
    // For each side a bit for each whose sight it has
    eyes: u16, SIDES;
    /// How many sides players lead; those above belong to mission scripts and the map
    led_sides: i32, 1;
    /// Middle of the whirlwind; `storm_is` 0 = none
    storm_x: f64, 1; storm_z: f64, 1; storm_is: i32, 1;

    // --- The ground ---
    map_width: i32, 1; map_height: i32, 1;
    heights: f32, CORNERS;
    /// Bit 0: infantry rock. Bits 1 to 3: men, vehicles, hoverers can pass. Bit 4: sand
    ground: u8, TILES;
    /// What buildings do to a tile (simulation/BuildingGrid.ts: FREE, APRON, DECK, SOLID), and building + 1 on it
    grid_cells: u8, TILES; grid_ids: i32, TILES; grid_version: i32, 1;

    // --- MovementSystem, by entity ---
    mv_kind: u16, MAX; mv_altitude: f32, MAX; mv_goalX: f32, MAX; mv_goalZ: f32, MAX; mv_anchorX: f32, MAX; mv_anchorZ: f32, MAX;
    mv_placeX: f32, MAX; mv_placeZ: f32, MAX; mv_returns: u8, MAX; mv_rank: i8, MAX; mv_group: i32, MAX; mv_lane: f32, MAX;
    mv_underway: u8, MAX; mv_lookIn: u8, MAX; mv_wayX: f32, MAX; mv_wayZ: f32, MAX; mv_wayIsGoal: u8, MAX; mv_remaining: f32, MAX; mv_toGo: f32, MAX;
    mv_best: f32, MAX; mv_stall: u16, MAX; mv_turn: u8, MAX; mv_dirX: f32, MAX; mv_dirZ: f32, MAX; mv_pace: f32, MAX; mv_aside: u8, MAX; mv_squeeze: u8, MAX;
    mv_asideX: f32, MAX; mv_asideZ: f32, MAX; mv_face: f32, MAX; mv_facing: u8, MAX; mv_fieldSerial: i32, MAX;
    mv_groupCount: i32, GROUPS;
    /// How far the foremost who is in a fight has to go, -1 when they only run from one
    mv_groupFight: f32, GROUPS;
    /// The speeds in each group, the slowest first, how far those have to go for whom somebody of that speed waits, and whether they are on their way to a
    /// fight: `mv_groupKinds` of them from `mv_groupFirst` on
    mv_groupFirst: i32, GROUPS; mv_groupKinds: i32, GROUPS; mv_kindSpeed: f32, MAX; mv_kindToGo: f64, MAX; mv_kindCome: u8, MAX;
    mv_tick: i32, 1; mv_lastGroup: i32, 1; mv_mapMaxX: f64, 1; mv_mapMaxZ: f64, 1;
    /// The ways that it follows: its place in `Ways` + 1 (ways.rs), 0 = none
    mv_field: i32, MAX;
    /// Whom an order is for
    listed: i32, MAX;
    /// Whirlwinds and worms, which everybody who may drives round: `peril_isWorm` 1 concerns only who is on sand and does not fight
    peril_count: i32, 1; peril_x: f64, MOST_PERILS; peril_z: f64, MOST_PERILS; peril_room: f64, MOST_PERILS; peril_isWorm: u8, MOST_PERILS;
    /// Where a whirlwind goes on to
    peril_toX: f64, MOST_PERILS; peril_toZ: f64, MOST_PERILS;
    /// Whose units wait for the present whirlwind, and who began to in this step and where
    mv_stormHolds: u8, OWNERS; held_count: i32, 1; held_owner: i32, OWNERS; held_x: f64, OWNERS; held_z: f64, OWNERS;
    /// Far ahead of slower ones on his way to a fight, and slow himself for that
    mv_lingers: u8, MAX;

    // --- combat/Fighters.ts, by entity ---
    ft_loadout: i16, MAX; ft_serial: u32, MAX; ft_building: u8, MAX; ft_infantry: u8, MAX; ft_flies: u8, MAX; ft_deployed: u8, MAX; ft_hidden: u8, MAX; ft_foundBy: u16, MAX;
    ft_idle: u8, MAX; ft_replica: u8, MAX; ft_aboard: u8, MAX; ft_onRock: u8, MAX; ft_rangeIntoRock: f32, MAX; ft_slowedFor: u16, MAX; ft_crawlsFor: u16, MAX; ft_berserkFor: u16, MAX;
    ft_attacker: i32, MAX; ft_attackedAt: i32, MAX; ft_incoming: f32, MAX; ft_claimed: f32, MAX;

    // --- CombatSystem, by entity ---
    cb_engaged: i32, MAX; cb_claim: f32, MAX; cb_stance: u8, MAX; cb_hasPost: u8, MAX; cb_postX: f32, MAX; cb_postZ: f32, MAX; cb_pursues: u8, MAX; cb_wayX: f32, MAX; cb_wayZ: f32, MAX;
    cb_repathAt: i32, MAX; cb_second: i32, MAX; cb_sentAt: i32, MAX; cb_sentX: f32, MAX; cb_sentZ: f32, MAX; cb_aidsUntil: i32, MAX; cb_calledAt: i32, MAX; cb_waits: u8, MAX;
    cb_firedAt: i32, MAX; cb_errandAt: i32, MAX; cb_aside: u8, MAX;
    /// Around which place it helps somebody, and how far from there; and so many looks in a row it was ahead of the fight
    cb_aidX: f32, MAX; cb_aidZ: f32, MAX; cb_aidReach: f32, MAX; cb_stood: u8, MAX;
    /// Who ran from it until it let him go, -1 for nobody
    cb_letGo: i32, MAX;
    cb_step: i32, 1;
    /// Maps of CombatSystem from an entity to something: 1 = it is in it. In the order in which they came: a list through `next` and `prev`.
    attackMoves_has: u8, MAX; attackMoves_x: f64, MAX; attackMoves_z: f64, MAX; attackMoves_next: i32, MAX; attackMoves_prev: i32, MAX; attackMoves_ends: i32, 3;
    strayed_has: u8, MAX; strayed_x: f64, MAX; strayed_z: f64, MAX; strayed_next: i32, MAX; strayed_prev: i32, MAX; strayed_ends: i32, 3;
    /// 2 = at whatever it was sent at, without a place
    forced_has: u8, MAX; forced_x: f64, MAX; forced_z: f64, MAX; forced_next: i32, MAX; forced_prev: i32, MAX; forced_ends: i32, 3;
    /// Where somebody on an attack-move left his way for a vehicle without guns, or for an enemy who runs from him
    strayedAt_has: u8, MAX; strayedAt_x: f64, MAX; strayedAt_z: f64, MAX; strayedAt_next: i32, MAX; strayedAt_prev: i32, MAX; strayedAt_ends: i32, 3;
    /// Who was sent at somebody that can drive off: where that order was given, and where the target was then or at the last hit, how far away, and when
    hunts_has: u8, MAX; hunts_target: i32, MAX; hunts_homeX: f32, MAX; hunts_homeZ: f32, MAX; hunts_x: f32, MAX; hunts_z: f32, MAX; hunts_gap: f64, MAX; hunts_step: i32, MAX;
    escorts_has: u8, MAX; escorts_whom: i32, MAX; escorts_next: i32, MAX; escorts_prev: i32, MAX; escorts_ends: i32, 3;
    withoutPower: u8, MAX; garrison: u8, MAX; spared: u8, MAX;
    /// Who hit somebody on an attack-move from farther off than that one looks (eid * SIDES + player of the one who was hit), where and when last, in the
    /// order in which they came; and the place of each in this list (`shellers` in lists.rs)
    sl_key: i32, MOST_SHELLERS; sl_x: f32, MOST_SHELLERS; sl_z: f32, MOST_SHELLERS; sl_step: i32, MOST_SHELLERS; sl_count: i32, 1; sl_at: u16, MAX * SIDES;
    /// Engineers and saboteurs close to a building (eid * SIDES + its player), until which step that is known
    door_key: i32, MOST_AT_DOORS; door_until: i32, MOST_AT_DOORS; door_count: i32, 1;
    /// Who has fired in this step: the step
    rapid: i32, MAX;
    /// Who lost the target of his order in this step, and that target * SIDES + player; and a group that is sent somewhere
    lost: i32, MAX; lost_key: i32, MAX; lost_count: i32, 1;
    /// Runs of aircraft (AttackRuns in simulation/Aircraft.ts), by entity: 1 = it has one
    run_has: u8, MAX; run_target: i32, MAX; run_isLeaving: u8, MAX; run_exitX: f64, MAX; run_exitZ: f64, MAX; run_since: i32, MAX; run_count: i32, MAX; run_saved: f64, MAX;
    /// What blows up at this moment because it fell, -1 for nothing (combat/Damage.ts)
    dm_bursting: i32, 1;

    // --- combat/Nearby.ts ---
    /// The living sorted by cells: `nb_start` says where each cell begins in `nb_eids`
    nb_w: i32, 1; nb_h: i32, 1; nb_start: i32, NEAR_CELLS + 1; nb_eids: i32, MAX; nb_cell: i32, MAX; nb_found: i32, MAX;
    /// Of each in `nb_eids`, side by side: where he stands, his body and range, his side, and that again if he fights on an attack-move (else NOBODY).
    /// And the place of each there. A look around goes over these first; 16 more than can be, so that it may read behind the last.
    nb_x: f32, MAX + 16; nb_z: f32, MAX + 16; nb_body: f32, MAX + 16; nb_range: f32, MAX + 16; nb_side: u8, MAX + 16; nb_fighting: u8, MAX + 16; nb_at: i32, MAX;
    /// Living buildings, and the worms
    nb_buildings: i32, MAX; nb_buildings_count: i32, 1; nb_wild: i32, 256; nb_wild_count: i32, 1;
    /// Of each in `nb_buildings`, as above: its middle, how far its walls are from there, its side
    nb_houseX: f32, MAX + 16; nb_houseZ: f32, MAX + 16; nb_houseHalfX: f32, MAX + 16; nb_houseHalfZ: f32, MAX + 16; nb_houseSide: u8, MAX + 16;

    // --- combat/Sight.ts ---
    st_w: i32, 1; st_h: i32, 1; st_seen: u16, SIGHT_CELLS; st_seenOnRock: u16, SIGHT_CELLS; st_explored: u16, SIGHT_CELLS;
    /// Whoever hit something of a player (eid * SIDES + player) in the order in which they did it, until which step he is seen, and the place of each in this list
    st_betrayers: i32, MOST_BETRAYED; st_betrayedUntil: i32, MOST_BETRAYED; st_betrayedCount: i32, 1; st_betrayedAt: u16, MAX * SIDES;
    /// Places that a player sees with nobody there
    st_revealedTo: i32, MOST_REVEALED; st_revealedX: f64, MOST_REVEALED; st_revealedZ: f64, MOST_REVEALED; st_revealedRange: f64, MOST_REVEALED; st_revealedUntil: i32, MOST_REVEALED;
    st_revealedCount: i32, 1;
    /// By entity: a bit for each player who has seen this building, or a part of it
    st_remembered: u16, MAX;

    // --- combat/Shots.ts, by place in the list ---
    sh_count: i32, 1; sh_fired: i32, 1;
    sh_gun: i32, MOST_SHOTS; sh_serial: i32, MOST_SHOTS; sh_x: f32, MOST_SHOTS; sh_y: f32, MOST_SHOTS; sh_z: f32, MOST_SHOTS; sh_vx: f32, MOST_SHOTS; sh_vz: f32, MOST_SHOTS;
    sh_fromX: f32, MOST_SHOTS; sh_fromY: f32, MOST_SHOTS; sh_fromZ: f32, MOST_SHOTS; sh_toX: f32, MOST_SHOTS; sh_toY: f32, MOST_SHOTS; sh_toZ: f32, MOST_SHOTS;
    sh_age: i32, MOST_SHOTS; sh_life: i32, MOST_SHOTS; sh_owner: i32, MOST_SHOTS; sh_shooter: i32, MOST_SHOTS; sh_shooterSerial: i32, MOST_SHOTS;
    sh_target: i32, MOST_SHOTS; sh_targetSerial: i32, MOST_SHOTS; sh_strength: f32, MOST_SHOTS; sh_expected: f32, MOST_SHOTS; sh_sparesOwn: u8, MOST_SHOTS;

    // --- combat/Arsenal.ts: what rules.txt says. Written once, when the battle begins ---
    gun_reload: f64, GUNS; gun_salvo: f64, GUNS; gun_gap: f64, GUNS; gun_arcs: f64, GUNS; gun_range: f64, GUNS; gun_minRange: f64, GUNS; gun_minYaw: f64, GUNS; gun_maxYaw: f64, GUNS;
    gun_turnRate: f64, GUNS; gun_aim: f64, GUNS; gun_speed: f64, GUNS; gun_steer: f64, GUNS; gun_damage: f64, GUNS; gun_blast: f64, GUNS; gun_toFriends: f64, GUNS;
    gun_turns: u8, GUNS; gun_stand: u8, GUNS; gun_flight: u8, GUNS; gun_hitsAir: u8, GUNS; gun_hitsGround: u8, GUNS; gun_full: u8, GUNS; gun_ignoresShield: u8, GUNS; gun_knife: u8, GUNS;
    gun_impact: u8, GUNS;
    gun_versus: f64, GUNS * ARMOURS;
    /// Of its bullet
    gun_homingDelay: f64, GUNS; gun_lingerDuration: f64, GUNS; gun_lingerDamage: f64, GUNS; gun_isLaser: u8, GUNS; gun_deviate: u8, GUNS; gun_leech: u8, GUNS; gun_fadesWithDistance: u8, GUNS;
    /// infantryDeathType: 0 normal, 1 Burnt, 2 Gassed, 3 BlowUp
    gun_death: u8, GUNS;
    /// 1: `worth` in TypeScript says what it is good for (deviates, leeches, contaminates)
    gun_isOdd: u8, GUNS;
    lo_count: i32, 1;
    lo_guns: i32, LOADOUTS * GUNS_OF_ONE; lo_gunCount: i32, LOADOUTS; lo_turns: u8, LOADOUTS; lo_reach: f64, LOADOUTS * 2; lo_pace: f64, LOADOUTS; lo_power: f64, LOADOUTS * 4 * ARMOURS; lo_bestPower: f64, LOADOUTS * 2;
    lo_ranks: i32, LOADOUTS; lo_score: f64, LOADOUTS * RANKS; lo_damage: f64, LOADOUTS * RANKS; lo_through: f64, LOADOUTS * RANKS; lo_range: f64, LOADOUTS * RANKS; lo_speed: f64, LOADOUTS * RANKS; lo_health: f64, LOADOUTS * RANKS;
    /// 1 unit, 2 building
    lo_is: u8, LOADOUTS;
    /// Of its UnitDef or BuildingDef
    lo_flags: u32, LOADOUTS; lo_unitSpeed: f64, LOADOUTS; lo_size: f64, LOADOUTS; lo_cost: f64, LOADOUTS; lo_points: f64, LOADOUTS; lo_aiThreat: f64, LOADOUTS; lo_knifeRange: f64, LOADOUTS;
    lo_hitSlowDownAmount: f64, LOADOUTS; lo_hitSlowDownDuration: f64, LOADOUTS; lo_armourTerrainBonus: f64, LOADOUTS; lo_padHeight: f64, LOADOUTS;
    /// How much a building without guns counts (`worthOfBuilding` in CombatSystem.ts)
    lo_worth: f64, LOADOUTS;
    /// What a mission says of a type in place of its `AiThreat`; NaN = nothing
    lo_said: f64, LOADOUTS;
    /// utils/Constants.ts
    rules_guardTiles: f64, 1; rules_heightRangeBonus: f64, 1; rules_rockRangeBonus: f64, 1; rules_rockDamage: f64, 1; rules_crawl: f64, 1; rules_gravity: f64, 1; rules_suppressionChance: f64, 1; rules_suppressionDelay: f64, 1;
}

/// Components by their bit: the order of COMPONENTS in ECS.ts, which src/engine/Engine.ts checks.
pub mod has {
    pub const POSITION: u32 = 1; pub const VELOCITY: u32 = 1 << 1; pub const ROTATION: u32 = 1 << 2; pub const TURRET_ROTATION: u32 = 1 << 3;
    pub const HEALTH: u32 = 1 << 4; pub const OWNER: u32 = 1 << 5; pub const UNIT_TYPE: u32 = 1 << 6; pub const BUILDING_TYPE: u32 = 1 << 7;
    pub const MOVE_TARGET: u32 = 1 << 8; pub const ATTACK_TARGET: u32 = 1 << 9; pub const HARVESTER: u32 = 1 << 10; pub const BODY: u32 = 1 << 11;
    pub const SELECTABLE: u32 = 1 << 12; pub const COMBAT: u32 = 1 << 13; pub const ARMOUR: u32 = 1 << 14; pub const PRODUCTION: u32 = 1 << 15;
    pub const POWER_SOURCE: u32 = 1 << 16; pub const VETERANCY: u32 = 1 << 17; pub const SPEED: u32 = 1 << 18; pub const VIEW_RANGE: u32 = 1 << 19;
    pub const SHIELD: u32 = 1 << 20; pub const RENDERABLE: u32 = 1 << 21;
}

/// Bits of `lo_flags`, set by src/engine/rulesTables.ts
pub mod is {
    pub const INFANTRY: u32 = 1; pub const CAN_FLY: u32 = 1 << 1; pub const ENGINEER: u32 = 1 << 2; pub const SABOTEUR: u32 = 1 << 3; pub const INFILTRATOR: u32 = 1 << 4;
    pub const HARVESTER: u32 = 1 << 5; pub const APC: u32 = 1 << 6; pub const ORNITHOPTER: u32 = 1 << 7; pub const PREFERS_CRUSH: u32 = 1 << 8; pub const WORM: u32 = 1 << 9;
    pub const CAN_BE_SUPPRESSED: u32 = 1 << 10; pub const HEIGHT_ADVANTAGE: u32 = 1 << 11; pub const ROCK_RANGE_BONUS: u32 = 1 << 12; pub const WALL: u32 = 1 << 13;
    /// Its name or house in rules.txt: the MCV, men with masks, what is no real building, barrels and wrecks
    pub const MCV: u32 = 1 << 14; pub const MASKED: u32 = 1 << 15; pub const INCIDENTAL: u32 = 1 << 16; pub const SCENERY: u32 = 1 << 17;
    /// Aircraft land on it
    pub const PAD: u32 = 1 << 18;
}

/// An entity's number as an index, without a check: nobody has a number from MAX on.
#[inline(always)]
pub fn at(eid: i32) -> usize { eid as usize & (MAX - 1) }

impl World {
    #[inline(always)]
    pub fn has(&self, eid: i32, component: u32) -> bool { self.components[at(eid)] & component != 0 }
}

/// For programs and tests without a page
pub fn new_world() -> Box<World> {
    // All columns are plain numbers, for which zero is a value
    unsafe {
        let layout = std::alloc::Layout::new::<World>();
        Box::from_raw(std::alloc::alloc_zeroed(layout) as *mut World)
    }
}

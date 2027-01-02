/**
 * What happens on the battlefield -> which event of the original is heard.
 * The rule there is the name: a gun is heard under its turret's name, an
 * engine under <unit>MoveFxStart, a death under <house>NormalManDying.
 */
import { hasComponent } from 'bitecs';
import { buildingQuery, BuildingType, Harvester, Health, Owner, Position, TurretRotation, UnitType, unitQuery } from '../core/ECS';
import { EventBus, type DeathType, type SpecialEvent } from '../core/EventBus';
import type { GameContext } from '../core/GameContext';
import { PLAYER as ME } from '../core/Me';
import { HarvesterState } from '../simulation/HarvestSystem';
import { ownSide } from '../ui/Sides';
import { worldToTile } from '../utils/MathUtils';
import type { AudioManager } from './AudioManager';
import { earAt } from './Loudness';

/** Guns the table has no entry for under their own name. */
const GUN_SOUND: Record<string, string> = {
  orlasertankbase: 'orlaser1', orapcbase: 'orapcgun', orkobraundeployedgun: 'kobraattack', orkobradeployedgun: 'kobraattack',
  orgasturretbase: 'orgasturretgun', hkflametankright: 'largeflamespray', hkflametankleft: 'largeflamespray',
  hkbuzzsawright: 'hkmedmg-shortburst', hkbuzzsawleft: 'hkmedmg-shortburst', hkassaulttankbase: 'hkcannonsingleloudshot',
  hkgunturretbase: 'hkgunturretgun', hkadpgun: 'hkheavymg-shortburst', hkinkvinegun: 'catapult',
  atapcbase: 'atapcgun', atadpgun: 'atairdronegun', atpillboxgun: 'atmedmg-shortburst', atrocketturretbase: 'atrocketturretgun',
  atminotaurusbase: 'atminotaurusgun', ixprojectorturretbase: 'ixprojectorturretgun',
  imsardaukargun: 'elitesardukar', imadvsardaukargun: 'saheavymg-longburst1', wormridergun: 'frsingleshotrifle',
  guniapgun: 'electricdischarge',
};

const SPECIAL_SOUNDS: Partial<Record<SpecialEvent, string>> = {
  reactor: 'large', saboteur: 'large', infiltrator: 'large', bombs: 'medium', mineBurst: 'small', foldTo: 'medium',
  larvaOn: 'leechAttack', contaminated: 'fleshBorn', setUp: 'sonicDeploy', packUp: 'sonicDeploy', hidden: 'stealth',
  thumper: 'thumperDeploy', thumping: 'thumperRhythm', boarded: 'select', unloaded: 'select', noRoom: 'denied',
};

const DYING: Partial<Record<DeathType, string>> = { burn: 'burningmandying', dissolve: 'choking', crush: 'crush' };
const OWN_DEATH: Record<string, string> = {
  tlcontaminator: 'contaminatordying', gumaker: 'guildmdying', infemaleciv: 'femalecivdying', inyak: 'yakdying',
  inyakhauder: 'yakdying', inyakrider: 'yakdying',
};
/** Steps */
const LOOK_EVERY = 5;
const TAKE_OFF: Record<string, string> = {
  carryall: 'atcarryalltakeoff', atorni: 'atornitoff', hkgunship: 'hkgunshipoff', oreits: 'eitstakeoff', frigate: 'frigatetakeoff',
};

export function gunSound(turretAttach: string, has: (name: string) => boolean): string | null {
  const name = turretAttach.split(',')[0].trim().toLowerCase();
  return has(name) ? name : GUN_SOUND[name] ?? null;
}

export function deathSound(unit: string, infantry: boolean, explosion: string, how: DeathType | undefined, has: (name: string) => boolean): string {
  const name = unit.toLowerCase();
  if (OWN_DEATH[name]) return OWN_DEATH[name];
  if (infantry) {
    const kind = (how && DYING[how]) ?? 'normalmandying';
    const own = name.slice(0, 2) + kind;
    return has(own) ? own : kind === 'burningmandying' ? 'burningsmall' : kind;
  }
  if (/^sm/i.test(explosion)) return 'small';
  return /^big/i.test(explosion) ? 'large' : 'medium';
}

export function wireBattleSounds(ctx: GameContext, audio: AudioManager): void {
  const { gameRules, game } = ctx;
  const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  const has = (name: string): boolean => audio.has(name);
  /** A sound would give away what the player cannot see. */
  const isSeen = (x: number, z: number): boolean => {
    const { tx, tz } = worldToTile(x, z);
    return !ctx.fogOfWar.isEnabled() || ctx.fogOfWar.isTileVisible(tx, tz);
  };
  const isHeard = (eid: number): boolean => Owner.playerId[eid] === ME || isSeen(Position.x[eid], Position.z[eid]);
  const say = (event: Parameters<NonNullable<ReturnType<AudioManager['getDialogManager']>>['trigger']>[0]): void => audio.getDialogManager()?.trigger(event);
  const isBuilding = (eid: number): boolean => hasComponent(game.getWorld(), BuildingType, eid);
  const nameOf = (eid: number): string => (isBuilding(eid) ? buildingTypeNames[BuildingType.id[eid]] : unitTypeNames[UnitType.id[eid]]) ?? '';

  audio.setUnitTypeResolver(eid => isBuilding(eid) ? '' : nameOf(eid));

  // What both sides can fire, build and drive loads while the battle opens.
  const houses = new Set(ctx.sides.map(({ prefix }) => prefix));
  const early: string[] = [];
  for (const [name, def] of [...gameRules.units, ...gameRules.buildings]) {
    if (!houses.has(name.slice(0, 2))) continue;
    const gun = def.turretAttach ? gunSound(def.turretAttach, has) : null;
    if (gun) early.push(gun);
    for (const mover of [name, def.turretAttach?.split(',')[0].trim()]) if (mover) early.push(`${mover}movefxstart`, `${mover}movefx`);
  }
  for (const h of houses) early.push(`${h}normalmandying`, `${h}burningmandying`, `${h}choking`, `${h}crush`, `${h}largebuildingbang`);
  early.push('stealth', 'veteranupgrade', 'newunitdraw', 'harvesterharvest', 'elitesardukar', 'wormsignlarge', 'deathhandlaunch', 'chaoslightning', 'image', 'screech', 'wingbeat', 'mcvundeploy', 'mcvmovefxstart', 'powerdown', 'powerup', 'radaronline', 'greentvscreenoff', 'navbuttonclick', 'harvesterdeposit', 'groundrumble');
  audio.preloadEvents([...new Set(early)]);

  EventBus.on('unit:selected', ({ entityIds, quiet }) => {
    if (entityIds.length === 0 || quiet) return;
    if (isBuilding(entityIds[0]) || Owner.playerId[entityIds[0]] !== ME) audio.playSfx('click');
    else audio.playUnitVoice('select', entityIds);
  });

  EventBus.on('combat:fire', ({ attackerX, attackerZ, attackerEntity }) => {
    if (attackerEntity === undefined) return;
    const name = nameOf(attackerEntity);
    const def = gameRules.units.get(name) ?? gameRules.buildings.get(name);
    const gun = def?.turretAttach ? gunSound(def.turretAttach, has) : null;
    if (gun) audio.playSoundAt(gun, attackerX, attackerZ);
  });
  EventBus.on('combat:blast', ({ x, z }) => audio.playSoundAt('shelldetonation', x, z));

  EventBus.on('unit:died', ({ entityId, deathType, silent, consumed }) => {
    if (silent || isBuilding(entityId)) return;
    const name = nameOf(entityId);
    const def = gameRules.units.get(name);
    if (!def) return;
    audio.playSoundAt(deathSound(name, def.infantry, def.explosionType, deathType, has), Position.x[entityId], Position.z[entityId]);
    if (Owner.playerId[entityId] === ME && !consumed && !ctx.victorySystem.isBeaten(ME)) say('unitLost');
  });

  EventBus.on('building:destroyed', ({ entityId, owner, x, z, taken }) => {
    if (owner !== ME && !isSeen(x, z)) return;
    if (taken) { audio.playSoundAt('mcvundeploy', x, z); return; }
    const own = `${nameOf(entityId).slice(0, 2).toLowerCase()}largebuildingbang`;
    audio.playSoundAt(has(own) ? own : 'largebuildingbang', x, z);
    if (owner === ME && !ctx.victorySystem.isBeaten(ME)) say('buildingLost');
  });
  EventBus.on('special', ({ what, eid, owner, victim, x, z }) => {
    if (what === 'captured') {
      if (victim === ME) say('buildingStolen');
      else if (owner === ME) say('buildingCaptured');
    }
    const sound = SPECIAL_SOUNDS[what];
    if (sound && (what === 'hidden' ? owner === ME : isHeard(eid) || victim === ME)) audio.playAbilitySfxAt(sound, x, z);
  });
  EventBus.on('unit:promoted', ({ entityId }) => {
    if (Owner.playerId[entityId] === ME) audio.playAbilitySfxAt('veterancyUp', Position.x[entityId], Position.z[entityId]);
  });
  EventBus.on('building:sold', ({ owner }) => { if (owner === ME) say('buildingSold'); });
  EventBus.on('building:repair', ({ owner, what }) => { if (owner === ME && what === 'poor') say('insufficientFunds'); });
  EventBus.on('money:short', ({ owner }) => { if (owner === ME) say('insufficientFunds'); });

  EventBus.on('unit:damaged', ({ entityId, attackerOwner, isBuilding: hitBuilding }) => {
    if (Owner.playerId[entityId] !== ME || attackerOwner === ME) return;
    if (hitBuilding) say('baseUnderAttack');
    else if (hasComponent(game.getWorld(), Harvester, entityId)) say('harvesterUnderAttack');
  });

  EventBus.on('production:started', ({ owner, isBuilding: b, unitType }) => {
    if (owner === ME) say(unitType.endsWith(' Upgrade') ? 'upgrading' : b ? 'buildingStarted' : 'training');
  });
  EventBus.on('production:complete', ({ owner, isBuilding: b, unitType }) => {
    if (owner !== ME) return;
    if (unitType.endsWith(' Upgrade')) say('newConstructionOptions');
    else say(b ? 'constructionComplete' : 'unitReady');
  });
  EventBus.on('starport:landed', ({ owner }) => { if (owner === ME) say('unitReady'); });
  EventBus.on('building:completed', ({ playerId, typeName }) => {
    if (playerId === ME && gameRules.buildings.get(typeName ?? '')?.getUnitWhenBuilt) say('unitReady');
  });
  EventBus.on('building:placed', ({ entityId, buildingType }) => {
    if (!isHeard(entityId)) return;
    const at = [Position.x[entityId], Position.z[entityId]] as const;
    audio.playSoundAt(/wall/i.test(buildingType) ? 'wallthud' : 'buildingthud', ...at);
    const house = buildingType.slice(0, 2).toLowerCase();
    const cost = gameRules.buildings.get(buildingType)?.cost ?? 0;
    const size = cost >= 1500 ? 'large' : cost >= 500 ? 'medium' : 'small';
    if (!/wall/i.test(buildingType)) setTimeout(() => audio.playSoundAt(has(`${house}${size}construction`) ? `${house}${size}construction` : `${size}construction`, ...at), 350);
  });

  EventBus.on('worm:sign', ({ x, z }) => { audio.playSoundAt('wormsignlarge', x, z); say('wormSign'); });
  EventBus.on('worm:emerge', ({ x, z }) => audio.playSoundAt('groundrumble', x, z));
  EventBus.on('worm:eat', ({ x, z, ownerId }) => { audio.playSoundAt('wormattacking', x, z); if (ownerId === ME) say('wormAttack'); });
  EventBus.on('bloom:warning', ({ x, z }) => audio.playSoundAt('groundrumble', x, z, 0.5));
  EventBus.on('bloom:eruption', ({ x, z }) => audio.playSoundAt('large', x, z));
  EventBus.on('crate:collected', ({ x, z }) => audio.playSoundAt('steponcrate', x, z));

  EventBus.on('superweapon:ready', ({ owner }) => { if (owner === ME) say('superweaponReady'); });
  EventBus.on('superweapon:fired', ({ owner, type, x, z }) => {
    const kind = { DeathHand: 'HK', ChaosLightning: 'OR', HawkStrike: 'AT' }[type];
    if (kind === 'HK') audio.playEvent('deathhandlaunch');
    // The lightning is heard from its model. So is the hawk, but for what happens before the picture of it begins
    else if (kind === 'AT') { audio.playSoundAt('image', x, z); setTimeout(() => audio.playSoundAt('screech', x, z), 400); }
    if (owner !== ME && kind === 'HK') say('deathHandIncoming');
    if (owner !== ME && kind === 'OR') say('chaosIncoming');
    if (owner !== ME && kind === 'AT') say('hawkIncoming');
  });

  // --- Things that have no event: looked at five times a second, of the units a fifth in each step ---
  /** By the number of the unit: where it was, whether it drove, what it did as a harvester, and the step of the last look: after a longer while it is somebody else */
  const wasX = new Float32Array(Position.x.length), wasZ = new Float32Array(Position.x.length), hasMoved = new Uint8Array(Position.x.length), worked = new Uint8Array(Position.x.length);
  const looked = new Int32Array(Position.x.length).fill(-LOOK_EVERY * 3);
  const expected = new Set<string>();
  const turrets = new Map<number, { y: number; isTurning: boolean }>();
  let radar: boolean | null = null, power: boolean | null = null, storm = false, money = -1, lastTick = 0, looks = 0, whirring: string[] = [];

  audio.listenWith(earAt(ctx.scene.camera, (x, z) => ctx.terrain.getHeightAt(x, z)));
  EventBus.on('game:paused', () => audio.getMixer().stopLoops());

  EventBus.on('game:tick', ({ tick, steps }) => {
    audio.follow();
    const world = game.getWorld();
    for (const eid of unitQuery(world)) {
      if ((eid + tick) % LOOK_EVERY >= steps) continue;
      const x = Position.x[eid], z = Position.z[eid];
      const harvest = hasComponent(world, Harvester, eid) ? Harvester.state[eid] : 0;
      const before = worked[eid], moving = Math.hypot(x - wasX[eid], z - wasZ[eid]) > 0.05, isNew = tick - looked[eid] > LOOK_EVERY * 2, hadMoved = hasMoved[eid] === 1;
      wasX[eid] = x; wasZ[eid] = z; hasMoved[eid] = moving && !isNew ? 1 : 0; worked[eid] = harvest; looked[eid] = tick;
      if (isNew) {
        const name = nameOf(eid);
        if (Owner.playerId[eid] === ME && !expected.has(name)) { expected.add(name); audio.expectAnswers(name); }
        continue;
      }
      if (moving && !hadMoved && isHeard(eid)) {
        const name = nameOf(eid).toLowerCase();
        const engine = [name + 'movefxstart', ownSide(ctx).prefix.toLowerCase() + name + 'movefxstart', TAKE_OFF[name]].find(n => n && has(n));
        if (engine) audio.playSoundAt(engine, x, z);
      }
      if (!isHeard(eid)) { /* out of sight, out of hearing */ }
      else if (harvest === HarvesterState.Unloading && before !== HarvesterState.Unloading) audio.playSoundAt('harvesterdeposit', x, z);
      else if (before === HarvesterState.Unloading && harvest !== HarvesterState.Unloading) audio.playSoundAt('harvesterundeposit', x, z);
      else if (harvest === HarvesterState.Harvesting && (before !== HarvesterState.Harvesting || Math.floor(tick / LOOK_EVERY) % 15 === 0)) audio.playSoundAt('harvesterharvest', x, z);
    }
    if (Math.floor(tick / LOOK_EVERY) === Math.floor((tick - steps) / LOOK_EVERY)) return;
    looks++;

    const turning = new Map<string, number>();
    for (const eid of buildingQuery(world)) {
      const gun = gameRules.buildings.get(nameOf(eid))?.turretAttach.split(',')[0].trim().toLowerCase();
      const sound = `${gun}movefx`;
      if (!gun || !has(sound) || !hasComponent(world, TurretRotation, eid)) continue;
      const y = TurretRotation.y[eid], old = turrets.get(eid) ?? { y, isTurning: false };
      const isTurning = Math.abs(Math.sin((y - old.y) / 2)) > 0.02 && Health.current[eid] > 0 && isHeard(eid);
      if (isTurning && !old.isTurning) audio.playSoundAt(`${sound}start`, Position.x[eid], Position.z[eid]);
      if (isTurning && !turning.has(sound)) turning.set(sound, eid);
      turrets.set(eid, { y, isTurning });
    }
    for (const [sound, eid] of turning) audio.loopAt(sound, Position.x[eid], Position.z[eid]);
    for (const sound of whirring) if (!turning.has(sound)) audio.getMixer().endLoop(sound, 0.05);
    whirring = [...turning.keys()];

    const now = performance.now();
    const cash = Math.floor(ctx.harvestSystem.getSolaris(ME));
    if (money >= 0 && cash !== money && now - lastTick > 140) { audio.playSfx(cash > money ? 'creditUp' : 'creditDown'); lastTick = now; }
    money = cash;

    const { produced, consumed } = ctx.productionSystem.getPowerInfo(ME);
    const enough = produced >= consumed;
    if (power !== null && enough !== power) audio.playSfx(enough ? 'powerup' : 'powerlow');
    if (!enough && power) say('lowPower');
    power = enough;

    const on = ctx.minimapRenderer.isRadarActive();
    if (radar !== null && on !== radar) audio.playSfx(on ? 'radarOn' : 'radarOff');
    radar = on;

    const whirlwind = ctx.sandstorm.at;
    if (whirlwind && looks % 3 === 0) audio.loopAt('stormunitmovefx', whirlwind.x, whirlwind.z);
    if (!whirlwind && storm) audio.getMixer().endLoop('stormunitmovefx', 2);
    storm = whirlwind !== null;
  });
}

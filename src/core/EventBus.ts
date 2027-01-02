import type { CrateContent } from '../simulation/Crates';

type EventCallback<T = unknown> = (data: T) => void;

/**
 * Death animation type for units. Determines which visual effect plays on death.
 * - 'normal':    Standard tilt-and-fade (default for infantry shot deaths)
 * - 'explode':   Body flies apart with small explosion (BlowUp bullets, light vehicles)
 * - 'dissolve':  Unit melts/dissolves with green particles (Gassed/Tleilaxu contaminator)
 * - 'electrify': Electric sparks and blue-white flash (Ix/electric weapons)
 * - 'crush':     Flattened by vehicle (vehicle runs over infantry)
 * - 'burn':      Fire particles, charred remains (flame weapons)
 * - 'bigExplosion': Large multi-stage explosion (heavy vehicles, buildings)
 * - 'wreck':     Burning husk that lingers and fades (medium vehicles)
 * - 'swallowed': Gone down the throat of a sandworm
 * - 'storm':     Carried off by a whirlwind
 */
export type DeathType = 'normal' | 'explode' | 'dissolve' | 'electrify' | 'crush' | 'burn' | 'bigExplosion' | 'wreck' | 'swallowed' | 'storm' | 'leeched';

/** What special units did, for the picture, the sound and the message list. */
export type SpecialEvent =
  | 'overload' | 'reactor' | 'saboteur' | 'infiltrator' | 'captured' | 'mended' | 'taught' | 'larvaOn' | 'larvaOff' | 'leechBorn' | 'contaminated'
  | 'deviated' | 'deviationOver' | 'setUp' | 'packUp' | 'foldFrom' | 'foldTo' | 'projected' | 'replicaGone' | 'boarded' | 'unloaded'
  | 'hidden' | 'shown' | 'thumper' | 'thumping' | 'bombs' | 'mineBurst' | 'fled' | 'noRoom' | 'settling';

interface EventMap {
  /** `quiet`: nobody has clicked, a unit dropped out or changed its shape. */
  'unit:selected': { entityIds: number[]; quiet?: boolean };
  'unit:deselected': {};
  'unit:move': { entityIds: number[]; x: number; z: number };
  'unit:stop': { entityIds: number[] };
  'unit:attack': { attackerIds: number[]; targetId: number };
  /** The computer sends men against the base of its enemy, `at` the target there. `isGreat`: with so many that the enemy is told in any battle */
  'computer:attack': { side: number; men: number[]; at: { x: number; z: number }; isGreat: boolean };
  /** It gives up following somebody who is too fast, and goes back. */
  'unit:gaveUp': { eid: number; target: number };
  'unit:attacked': { attackerEid: number; targetEid: number };
  /** A campaign battle has ended and its last fires have burnt down */
  'campaign:battle-over': import('../campaign/Battle').BattleResult;
  /** A unit left the factory of its side */
  'unit:built': { entityId: number; owner: number; typeName: string };
  'unit:spawned': { entityId: number; unitType: string; owner: number };
  // `silent`: entity is being consumed/converted, not killed (e.g. AI MCV ->
  // ConYard). Cleanup + removal still run, but no death stats, VFX, or pings.
  // `isEnd`: a whole side falls at once, and nobody comes out of its buildings.
  'unit:died': { entityId: number; killerEntity: number; deathType?: DeathType; silent?: boolean; consumed?: boolean; isEnd?: boolean };
  'unit:promoted': { entityId: number; rank: number };
  'building:placed': { entityId: number; buildingType: string; owner: number; ticks: number };
  'building:repair': { entityId: number; owner: number; what: 'started' | 'stopped' | 'done' | 'poor' };
  'building:packed': { entityId: number; unit: number; owner: number };
  'building:sold': { entityId: number; owner: number; refund: number; ticks: number };
  /** A computer player gives up: what he still has blows up piece by piece. */
  'player:surrendered': { owner: number };
  /** `taken`: nobody destroyed it, its owner sold it or folded it up. */
  'building:destroyed': { entityId: number; owner: number; x: number; z: number; taken?: boolean };
  'building:started': { buildingType: string; owner: number };
  'building:completed': { entityId: number; playerId: number; typeName?: string };
  /** `starport`: it comes with a Guild frigate and not out of a factory. */
  'production:complete': { unitType: string; owner: number; buildingId: number; isBuilding: boolean; starport?: boolean };
  'production:started': { unitType: string; owner: number; isBuilding: boolean };
  /** The last building is gone that worked off this line: its orders are struck off and paid back. */
  'production:stopped': { owner: number; line: 'building' | 'infantry' | 'vehicle'; orders: string[]; refund: number };
  'starport:ordered': { owner: number; unit: string; price: number };
  /** A ship of the Guild stands on the pad with these aboard; then it lets them out one after the other. */
  'starport:landed': { owner: number; units: string[] };
  'starport:letOut': { owner: number; unit: string };
  /** A ship found no starport to land at and took the goods back. */
  'starport:turnedBack': { owner: number; refund: number };
  'harvest:delivered': { amount: number; owner: number };
  'harvester:replaced': { owner: number };
  'economy:update': { owner: number; solaris: number };
  'power:update': { owner: number; generated: number; used: number };
  'camera:moved': { x: number; z: number };
  /** The rules have run `steps` steps up to `tick`; only the picture and other onlookers hear it. */
  'game:tick': { tick: number; steps: number };
  /** One side, or one team, is left, or the only person gives up (`isForced`). `winners`: all sides of that team, also one that fell before. */
  'game:decided': { winners: readonly number[]; isForced: boolean };
  /** Where several people play: this side is out, and the battle goes on without it. */
  'side:beaten': { side: number; gaveUp: boolean };
  /** A person leaves his side to the computer, or has it back. */
  'side:led': { side: number; byPerson: boolean };
  'side:gift': { from: number; to: number; money: number };
  /** Somebody has seen enough of the scene that a mission shows. */
  'scene:hurried': {};
  'game:started': {};
  'game:paused': {};
  /** A finished building waits for its place: new, refused where it was put, or loaded. */
  'building:waits': { owner: number; typeName: string };
  'money:short': { owner: number };
  /** A transport set its load down. */
  'delivery:landed': { side: number; entityIds: number[] };
  'combat:fire': { attackerX: number; attackerZ: number; targetX: number; targetZ: number; weaponType?: string; attackerEntity?: number; targetEntity?: number; impactType?: number; impactDamage?: number; instant?: boolean };
  // A shell or rocket comes down. The same object is used again for every impact, hit and shot: copy what you keep.
  'combat:impact': { x: number; y: number; z: number; owner: number; impactType: number; damage: number; weaponType: string };
  // `consumed` in 'unit:died': it used itself up (a saboteur, an air mine). The loss counts, but it does not die like one that is shot.
  'special': { what: SpecialEvent; eid: number; owner: number; victim: number; x: number; z: number };
  'unit:repaired': { entityId: number; by: number; x: number; z: number };
  'worm:sign': { x: number; z: number; great: boolean };
  'worm:stir': { x: number; z: number };
  /** Idle people run from it by themselves. */
  /** His units wait before a whirlwind that stands in their only way. */
  'storm:holds': { owner: number; x: number; z: number };
  'worm:flight': { owner: number; count: number };
  'worm:mounted': { worm: number; rider: number; owner: number };
  'worm:dismounted': { worm: number; rider: number; owner: number };
  'worm:emerge': { x: number; z: number };
  'worm:submerge': { x: number; z: number };
  'worm:eat': { entityId: number; x: number; z: number; ownerId: number };
  /** `attackerEntity` is -1 when he is dead or nobody. */
  'unit:damaged': { entityId: number; attackerEntity: number; attackerOwner: number; x: number; z: number; isBuilding: boolean };
  'combat:hit': { entityId: number; attackerEntity: number; x: number; z: number; damage: number; targetOwner: number; attackerOwner: number };
  'unit:delivered': { entityId: number; owner: number };
  /** The goods of a ship stand before the starport `port`. */
  'aircraft:returning': { entityId: number; owner: number };
  'aircraft:rearmed': { entityId: number; owner: number };
  'ground:poisoned': { x: number; z: number; type: 'inkvine' | 'fallout'; radius: number };
  'ground:burns': { x: number; z: number };
  'ground:clean': { x: number; z: number };
  'crate:dropped': { id: number; x: number; z: number; type: CrateContent['kind'] };
  /** `finder`: the unit that drove over it; `amount`: money that was in it */
  'crate:collected': { id: number; x: number; z: number; type: CrateContent['kind']; owner: number; finder: number; amount: number };
  'storm:began': { x: number; z: number };
  'storm:ended': {};
  'bloom:warning': { x: number; z: number };
  'bloom:tremor': { x: number; z: number; intensity: number };
  'bloom:eruption': { x: number; z: number; radius?: number };
  'spice:cashFallback': { amount: number; sides: number[] };
  'combat:blast': { x: number; z: number; radius: number };
  'superweapon:ready': { owner: number; type: string };
  'superweapon:fired': { owner: number; type: string; x: number; z: number; fromX: number; fromZ: number; ticks: number };
  /** `victims`: whom it hurt, drove off or made mad */
  'superweapon:struck': { owner: number; type: string; x: number; z: number; radius: number; victims: number[] };
  'building:survivors': { x: number; z: number; count: number; owner: number };
  'shield:hit': { eid: number; absorbed: number };
  'thumper:deployed': { x: number; z: number };
  'thumper:rhythm': { x: number; z: number };
  // Presses in the interface that want a sound
  'sound:muted': { isMuted: boolean };
  'music:changed': Record<string, never>;
  'ui:sound': { cue: 'click' | 'menuClick' | 'hover' | 'slider' | 'tab' | 'denied' | 'place' | 'cannotPlace' | 'buildingReady' };
}

type EventName = keyof EventMap;

class EventBusImpl {
  /** The lists are never changed, only replaced: whoever is being told goes on with the old one. */
  private listeners = new Map<string, readonly EventCallback<any>[]>();
  /** Hears everything, after all who asked for it: so the rules in their worker tell the page (src/twin). */
  onlooker: ((event: EventName, data: unknown) => void) | null = null;

  /** What somebody has asked for */
  get asked(): ReadonlyMap<string, unknown> { return this.listeners; }

  on<K extends EventName>(event: K, callback: EventCallback<EventMap[K]>): void {
    const list = this.listeners.get(event) ?? [];
    if (!list.includes(callback)) this.listeners.set(event, [...list, callback]);
  }

  off<K extends EventName>(event: K, callback: EventCallback<EventMap[K]>): void {
    this.listeners.set(event, (this.listeners.get(event) ?? []).filter(other => other !== callback));
  }

  emit<K extends EventName>(event: K, data: EventMap[K]): void {
    const list = this.listeners.get(event);
    for (let i = 0; list && i < list.length; i++) {
      try { list[i](data); } catch (e) { console.error(`EventBus error in '${event}':`, e); }
    }
    this.onlooker?.(event, data);
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const EventBus = new EventBusImpl();
export type { EventMap, EventName };

import {
  Combat, AttackTarget, Harvester, Health, MoveTarget, Owner, Position, Selectable, UnitType,
  hasComponent, unitQuery, type World,
} from '../core/ECS';
import { EventBus } from '../core/EventBus';
import type { SceneManager } from '../rendering/SceneManager';
import type { Boxed, Picker } from './Picker';
import { PLAYER } from '../core/Me';

/** Pressing the number of a group twice within this time goes there. */
const TWICE = 400;
/** World units within which units are seen in one view */
const TOGETHER = 20;

/** When the hand pressed what is being answered now. A slow page hears of two presses late, and of the second still later: by its own clock they were never one after the other. */
export const pressedAt = (): number => (globalThis as { event?: Event }).event?.timeStamp ?? performance.now();

/** Which units and buildings the player has in hand, and the numbered groups. */
export class SelectionManager {
  static readonly state = ['enabled', 'selected', 'groups'];

  private enabled = true;
  private selected: number[] = [];
  private groups = new Map<number, number[]>();
  private lastGroup = { key: -1, time: 0 };
  /** The selection that Tab goes through, kind by kind */
  private mixed: number[] = [];
  private mixedKind = -1;

  constructor(private scene: SceneManager, private picker: Picker, private goesWithArmy: (eid: number) => boolean, private holdsPosition: (eid: number) => boolean, private getWorld: () => World) {}

  setEnabled(enabled: boolean): void { this.enabled = enabled; }
  isEnabled(): boolean { return this.enabled; }

  getSelectedEntities(): number[] {
    if (this.selected.some(eid => !this.isMine(eid))) {
      for (const eid of this.selected) if (!this.isMine(eid)) Selectable.selected[eid] = 0;
      this.selected = this.selected.filter(eid => this.isMine(eid));
      this.announce();
    }
    return this.selected;
  }

  /** Tells everybody who is selected, without a click of the player. */
  announce(): void { this.tell(true); }

  canSelect(eid: number | null): eid is number {
    return this.enabled && eid !== null && this.isMine(eid);
  }

  select(eids: number[]): void {
    this.mixed = [];
    this.show(eids);
  }

  clear(): void { this.select([]); }
  /** Another side sits here now: also the groups are gone. */
  forgetAll(): void { this.groups.clear(); this.clear(); }

  /** Told of the units in a box that it did not take, or of all whom `selectArmy` leaves out */
  onLeftOut: (eids: number[], isWholeArmy?: boolean) => void = () => {};

  /** Two people may lead one army: does the other have him in hand now? */
  isInOtherHand: (eid: number) => boolean = () => false;
  /** Who means many gets those whom the other leaves him; all of them when there is no other. One alone can always be taken. */
  private free(eids: number[]): number[] {
    const free = eids.filter(eid => !this.isInOtherHand(eid));
    return free.length > 0 ? free : eids;
  }

  /** The army in the box; if there is none, the others. With Shift those who are not chosen yet, first of the army; if all are, they go out. */
  selectBox(box: Boxed, add = false): void {
    const army = this.free(box.army), others = this.free(box.others);
    const now = add ? this.getSelectedEntities() : [], chosen = new Set(now), isNew = (eid: number) => !chosen.has(eid);
    const newArmy = army.filter(isNew), newOthers = others.filter(isNew);
    if (newArmy.length > 0) this.select([...now, ...newArmy]);
    else if (newOthers.length > 0) this.select([...now, ...newOthers]);
    else {
      const inBox = new Set([...army, ...others]);
      this.select(now.filter(eid => !inBox.has(eid)));
    }
    const held = box.army.filter(eid => !army.includes(eid));
    if (newArmy.length > 0 && newOthers.length + held.length > 0) this.onLeftOut([...newOthers, ...held]);
  }

  /** Shift: put them to the others, or take them out if all are in already. */
  toggle(eids: number[]): void {
    const now = new Set(this.getSelectedEntities()), these = new Set(eids);
    const isIn = eids.length > 0 && eids.every(eid => now.has(eid));
    this.select(isIn ? [...now].filter(eid => !these.has(eid)) : [...new Set([...now, ...eids])]);
  }

  /** All of the kinds that are selected, on the screen or on the whole map; `adds`: to those who are chosen already. */
  selectKind(like: number[], everywhere: boolean, adds = false): void {
    const kinds = new Set(like.filter(eid => hasComponent(this.getWorld(), UnitType, eid)).map(eid => UnitType.id[eid]));
    const same = this.free(this.units().filter(eid => kinds.has(UnitType.id[eid]) && (everywhere || this.picker.isOnScreen(eid))));
    if (same.length > 0) this.select(adds ? [...new Set([...this.getSelectedEntities(), ...same])] : same);
  }

  hasArmy(): boolean { return this.units().some(eid => this.goesWithArmy(eid)); }

  /** The whole army but for those on Hold Position; when it is chosen already, the camera goes there. */
  selectArmy(): void {
    if (!this.hasArmy()) return;
    const army = this.free(this.units().filter(eid => this.goesWithArmy(eid) && !this.holdsPosition(eid))), now = new Set(this.getSelectedEntities());
    if (army.length > 0 && army.length === now.size && army.every(eid => now.has(eid))) { this.lookAt(army); return; }
    const taken = new Set(army);
    if (army.length > 0) this.select(army);
    this.onLeftOut(this.units().filter(eid => !taken.has(eid)), true);
  }

  /** Tab: only the next kind of a mixed selection, after the last one all of them again. */
  nextKind(): void {
    if (this.mixed.length === 0) {
      this.mixed = [...this.getSelectedEntities()];
      this.mixedKind = -1;
    }
    this.mixed = this.mixed.filter(eid => this.isMine(eid));
    const kindOf = (eid: number) => hasComponent(this.getWorld(), UnitType, eid) ? UnitType.id[eid] : -1;
    const kinds = [...new Set(this.mixed.map(kindOf))];
    if (kinds.length < 2) return;
    const next = kinds[kinds.indexOf(this.mixedKind) + 1];
    this.mixedKind = next ?? -1;
    this.show(next === undefined ? this.mixed : this.mixed.filter(eid => kindOf(eid) === next));
  }

  /** The next unit that has nothing to do; the camera goes there. */
  nextIdle(wanted: 'harvester' | 'fighter'): boolean {
    const world = this.getWorld();
    const idle = this.units().filter(eid => {
      if (MoveTarget.active[eid] === 1) return false;
      if (wanted === 'harvester') return hasComponent(world, Harvester, eid) && Harvester.state[eid] === 0;
      return this.goesWithArmy(eid) && hasComponent(world, Combat, eid) && AttackTarget.active[eid] === 0;
    });
    if (idle.length === 0) return false;
    const eid = idle.find(e => e > (this.selected[0] ?? -1)) ?? idle[0];
    this.select([eid]);
    this.lookAt([eid]);
    return true;
  }

  setGroup(key: number): void {
    if (this.getSelectedEntities().length > 0) this.groups.set(key, [...this.selected]);
  }

  addToGroup(key: number): void {
    this.groups.set(key, [...new Set([...this.membersOf(key), ...this.getSelectedEntities()])]);
  }

  recallGroup(key: number): void {
    const members = this.membersOf(key);
    if (members.length === 0) return;
    const now = pressedAt();
    const twice = this.lastGroup.key === key && now - this.lastGroup.time < TWICE;
    this.lastGroup = { key, time: now };
    if (twice) this.lookAt(members);
    else this.select(members);
  }

  getControlGroups(): Map<number, number[]> { return this.groups; }

  membersOf(key: number): number[] {
    return (this.groups.get(key) ?? []).filter(eid => this.isMine(eid));
  }

  /** Where most of them are together: the middle of all may be empty ground. */
  private lookAt(eids: number[]): void {
    // Of a thousand it is enough to ask some
    const some = eids.filter((_eid, i) => i % Math.ceil(eids.length / 100) === 0);
    const beside = some.map(eid => eids.filter(other => Math.hypot(Position.x[other] - Position.x[eid], Position.z[other] - Position.z[eid]) < TOGETHER));
    const crowd = beside.reduce((most, some) => some.length > most.length ? some : most), middle = (at: Float32Array): number => crowd.reduce((sum, eid) => sum + at[eid], 0) / crowd.length;
    this.scene.panTo(middle(Position.x), middle(Position.z));
  }

  private show(eids: number[]): void {
    for (const eid of this.selected) Selectable.selected[eid] = 0;
    this.selected = eids.filter(eid => this.isMine(eid));
    for (const eid of this.selected) Selectable.selected[eid] = 1;
    this.tell();
  }

  private tell(quiet = false): void {
    if (this.selected.length > 0) EventBus.emit('unit:selected', { entityIds: [...this.selected], quiet });
    else EventBus.emit('unit:deselected', {});
  }

  private units(): number[] {
    return unitQuery(this.getWorld()).filter(eid => this.isMine(eid));
  }

  /** Alive, still the player's, and not inside a transport */
  private isMine(eid: number): boolean {
    return hasComponent(this.getWorld(), Selectable, eid) && Health.current[eid] > 0
      && Owner.playerId[eid] === PLAYER && Position.x[eid] > -900;
  }
}

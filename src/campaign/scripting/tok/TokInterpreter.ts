/**
 * Runs a mission script (.tok) of the original game.
 *
 * The whole script is read once per tick, from top to bottom, before anything
 * moves; it starts with tick 0. It has no memory but its variables. What the
 * simulation did since the last pass comes as events that one pass sees.
 */
import type { TokBlock, TokExpr, TokFuncCallExpr, TokPos, TokProgram, TokStatement } from './TokTypes';
import { FUNC, FUNC_NAMES, VarType } from './TokTypes';
import type { GameContext } from '../../../core/GameContext';
import { EventBus } from '../../../core/EventBus';
import { getObjectTip } from '../../CampaignData';
import { parseTokFile } from './TokParser';
import { repaired } from './Repairs';
import { ScriptObjects, NO_OBJECT } from './ScriptObjects';
import { ScriptEvents } from './ScriptEvents';
import { SCRIPT_FUNCTIONS, clock, clockShare, type ScriptValue } from './ScriptFunctions';
import { ScriptState } from './ScriptState';
import { ARMY, ARMY_TOLD, foretell, raiders, thinArmy, thinRaids, type Coming } from '../Raids';
import { clockMeaning, isKept } from '../../MissionHelp';
import { causesOf, failuresOf, fatalCounters, marchesOf, shownCounters, vitalObjects, type Failure, type March } from './Outlook';
import { TOK_TYPE_NAMES } from './TokNames';
import { NO_BASE_LEFT } from '../../BattleEnd';
import { getDisplayName } from '../../../config/DisplayNames';
import { BuildingType, UnitType, hasComponent, unitQuery, Health, Owner, Position } from '../../../core/ECS';
import { PLAYER } from '../../../simulation/Diplomacy';

/** Ticks before a failure from which on its clock is shown, and the shortest time that is worth a clock */
const CLOCK_FROM = 10 * 1500, CLOCK_LEAST = 1500;
/** Seconds: with less there is no time to read a line too */
const SOON = 30;
/** Shares of its health at which the player is told that something must not fall */
const ALARMS = [0.5, 0.25, 0.1];

export class TokInterpreter {
  static readonly transient = ['program', 'types', 'listeners', 'nameless', 'failures', 'marches', 'fatal', 'clocks', 'vital', 'reasons'];

  private program: TokProgram = [];
  private scriptId = '';
  private vars: ScriptValue[] = [];
  /** Variables that a line of the script has written to */
  private written = new Set<number>();
  private types = new Map<number, VarType>();
  private listeners: (() => void)[] = [];
  /** What the script will call a failure, and the variables that count down to a defeat */
  private failures: Failure[] = [];
  private fatal = new Set<number>();
  /** When it sends somebody against the player, and which of these he has been told of, by their place in the list */
  private marches: March[] = [];
  private foretold = new Set<number>();
  /** The variables that it shows as a clock */
  private clocks = new Set<number>();
  /** Variables with an object with whose fall the battle is lost */
  private vital = new Set<number>();
  /** Conditions of the lines that are being read, the outermost first */
  private reasons: TokExpr[] = [];
  /** The clock at the top is ours and not the script's */
  private ownClock = false;
  /** What the script's clock showed last: the variable, and its seconds */
  private shown: { slot: number; seconds: number } | null = null;
  /** Who was pointed at because he must not get away, by side */
  private fleeing = new Set<number>();
  /** How much of such an object there was when the script gave it its health, and at which share the player was last told of it, by handle */
  private watched = new Map<number, { most: number; told: number }>();
  /** What the objects were that the script knew and that have fallen: the name in the rules, or the number of the script's own name for it */
  private fallen = new Map<number, string | number>();
  /** Objects that this pass has made and keeps no hold of */
  private nameless: number[] = [];

  readonly objects = new ScriptObjects();
  readonly events = new ScriptEvents();
  readonly state = new ScriptState();

  init(ctx: GameContext, file: ArrayBuffer, scriptId: string): void {
    this.dispose();
    const { program: original, varDecls } = parseTokFile(file), program = repaired(original, scriptId);
    this.program = program;
    this.scriptId = scriptId;
    this.types = varDecls;
    this.failures = failuresOf(program);
    this.marches = marchesOf(program);
    this.fatal = fatalCounters(program);
    this.clocks = shownCounters(program);
    this.vital = vitalObjects(program);
    for (const [slot, type] of varDecls) {
      this.vars[slot] = type === VarType.Pos ? { x: 0, z: 0 } : type === VarType.Obj ? NO_OBJECT : 0;
    }
    this.listen(ctx);
  }

  isActive(): boolean {
    return this.scriptId !== '';
  }

  getScriptId(): string | null {
    return this.scriptId || null;
  }

  /** The name the script gave an object ("Smuggler", "Prisoner"), if any. */
  getTooltipForEntity(eid: number): string | undefined {
    const tip = this.state.tips.get(this.objects.handleOf(eid));
    return tip === undefined ? undefined : getObjectTip(tip);
  }

  /** What stands in a variable of the script: a number, a side, a flag or a place. */
  variable(slot: number): ScriptValue {
    return this.vars[slot] ?? 0;
  }

  /** The living object in a variable of the script, or -1. */
  objectIn(ctx: GameContext, slot: number): number {
    const handle = this.vars[slot];
    return typeof handle === 'number' ? this.objects.entity(ctx.game.getWorld(), handle) : -1;
  }

  dispose(): void {
    for (const stop of this.listeners) stop();
    this.listeners = [];
    this.program = [];
    this.scriptId = '';
  }

  // --- one pass ---

  tick(ctx: GameContext, tick: number): void {
    this.state.beforePass(ctx, this, tick);
    for (const block of this.program) this.block(block, ctx, tick);
    if (tick > 0) thinRaids(ctx, this.nameless.map(handle => this.objects.entity(ctx.game.getWorld(), handle)));
    else if (this.marches.length > 0) thinArmy(ctx, this.coming(this.marches[0], ctx, tick).flatMap(({ eid }) => eid ?? []));
    this.nameless = [];
    if (tick % 25 === 0) this.lookAhead(ctx, tick);
    this.events.clear();
  }

  /** The time that is left, and who must not get away, as far as the script has come to it. */
  private lookAhead(ctx: GameContext, tick: number): void {
    const near = this.failures.filter(failure => failure.guards.every(guard => truthy(this.value(guard, ctx, tick))));
    const times = near.flatMap(failure => (failure.kind === 'time' ? [{ left: Number(this.value(failure.at, ctx, tick)) - tick, defeat: failure.defeat }] : []))
      .filter(({ left }) => left > 0 && left <= CLOCK_FROM && (this.ownClock || left >= CLOCK_LEAST)).sort((a, b) => a.left - b.left);
    const army = this.lookOut(ctx, tick);
    if (times.length > 0) ctx.report.setClock(`${times[0].defeat ? 'Defeat' : 'Goal lost'} in ${clock(times[0].left / 25)}`);
    else if (army && !this.shown) ctx.report.setClock(`Attack from the ${army.from} in ${clock(army.left / 25)}`);
    else if (this.ownClock) ctx.report.setClock(null);
    this.ownClock = times.length > 0 || (army !== null && !this.shown);

    for (const slot of this.vital) this.watchOver(ctx, Number(this.vars[slot]), tick, isKept(this.scriptId, slot, tick));
    for (const failure of near) if (failure.kind === 'flight' && !truthy(this.value(failure.who, ctx, tick))) this.pointAtFugitive(ctx, failure.who, tick);
  }

  /** Tells of whoever is about to march on the player. Returns the army that comes next, while it has not set out. */
  private lookOut(ctx: GameContext, tick: number): { from: string; left: number } | null {
    let next: { from: string; left: number } | null = null;
    for (const [i, march] of this.marches.entries()) {
      const left = march.at - tick;
      if (left <= 0 || left > ARMY_TOLD || !march.guards.every(guard => truthy(this.value(guard, ctx, tick)))) continue;
      const men = this.coming(march, ctx, tick), from = foretell(ctx, men, left, this.foretold.has(i));
      if (from === null) continue;
      this.foretold.add(i);
      if (men.length >= ARMY) next ??= { from, left };
    }
    return next;
  }

  /** Who would march now: those who stand there, and those who are made only then. */
  private coming({ sides, made, foes }: March, ctx: GameContext, tick: number): Coming[] {
    const number = (e: TokExpr) => Number(this.value(e, ctx, tick)), isThere = (side: number) => side >= ctx.totalPlayers;
    // A side that the script makes in the same moment has no number yet, and is known by its variable
    const name = (e: TokExpr) => (e.kind === 'var' ? e.slot : -1), become = new Set(foes.map(name));
    const hunters = sides.filter(({ side, towards }) => (!towards || number(towards) === PLAYER) && (become.has(name(side)) || (isThere(number(side)) && ctx.diplomacy.isEnemy(PLAYER, number(side))))).map(({ side }) => side);
    const names = new Set(hunters.map(name)), numbers = new Set(hunters.map(number).filter(isThere));
    const there = [...unitQuery(ctx.game.getWorld())].filter(eid => numbers.has(Owner.playerId[eid]) && Health.current[eid] > 0 && Position.x[eid] >= 0);
    const fresh = made.filter(({ side }) => names.has(name(side))), nameless = raiders(ctx, fresh.filter(one => one.nameless));
    return [
      ...there.map(eid => ({ eid, type: String(this.kindOf(ctx, eid)), x: Position.x[eid], z: Position.z[eid] })),
      ...[...fresh.filter(one => !one.nameless), ...nameless].flatMap(({ type, spot }) => { const at = this.value(spot, ctx, tick); return typeof at === 'object' ? [{ type: TOK_TYPE_NAMES[number(type)] ?? '', ...at }] : []; }),
    ];
  }

  /** Says while there is still time that what everything depends on is being destroyed: the Great Hall of the Ordos fell to a single leech that nobody saw. */
  private watchOver(ctx: GameContext, handle: number, tick: number, kept: boolean): void {
    const eid = this.objects.entity(ctx.game.getWorld(), handle);
    if (eid < 0 || Health.current[eid] <= 0) return;
    // The plant that the engineers have to take: idle men shot it to pieces
    if (ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid])) { ctx.combatSystem.spared.add(eid); return; }
    ctx.combatSystem.spared.delete(eid);
    const known = this.watched.get(handle) ?? { most: 0, told: 1 };
    this.watched.set(handle, known);
    known.most = Math.max(known.most, Health.current[eid]);
    if (kept) { Health.current[eid] = Math.max(Health.current[eid], known.most / 2); return; }
    const share = Health.current[eid] / known.most, next = ALARMS.find(alarm => alarm < known.told && share <= alarm);
    if (share > known.told + 0.2) known.told = 1;
    if (next === undefined) return;
    known.told = Math.min(...ALARMS.filter(alarm => share <= alarm));
    ctx.report.pointAt({ x: Position.x[eid], z: Position.z[eid], side: Owner.playerId[eid], until: tick + 250 });
    ctx.report.say({ key: 'Vital', silent: true, text: `Mentat : ${this.nameOf(ctx, eid)} is under attack, ${Math.max(1, Math.round(share * 100))}% is left. That loss would be our defeat.` });
  }

  private pointAtFugitive(ctx: GameContext, { funcId, args }: TokFuncCallExpr, tick: number): void {
    const world = ctx.game.getWorld(), named = Number(this.value(args[0], ctx, tick));
    const object = funcId === FUNC.ObjectNearToSideBase ? this.objects.entity(world, named) : -1;
    const side = funcId === FUNC.ObjectNearToSideBase ? (object < 0 ? -1 : Owner.playerId[object]) : named;
    const who = object >= 0 ? object : [...unitQuery(world)].find(eid => Owner.playerId[eid] === side && Health.current[eid] > 0 && Position.x[eid] >= 0);
    if (who === undefined || side <= PLAYER) return;
    ctx.report.pointAt({ x: Position.x[who], z: Position.z[who], side, until: tick + 50 });
    if (this.fleeing.has(side)) return;
    this.fleeing.add(side);
    ctx.report.say({ key: 'GetsAway', text: `Mentat : ${this.nameOf(ctx, who)} sighted. The arrow shows where. Let nobody through, or the objective is missed.` });
  }

  private kindOf(ctx: GameContext, eid: number): string | number {
    const world = ctx.game.getWorld(), { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
    return this.state.tips.get(this.objects.handleOf(eid)) ?? (hasComponent(world, UnitType, eid) ? unitTypeNames[UnitType.id[eid]]
      : hasComponent(world, BuildingType, eid) ? buildingTypeNames[BuildingType.id[eid]] : undefined) ?? '';
  }

  private nameOf(ctx: GameContext, eid: number): string {
    return inWords(this.kindOf(ctx, eid));
  }

  /** Why the script ends the battle at this line, in words; null when its conditions do not tell. */
  private whyItEnds(ctx: GameContext, tick: number): string | null {
    const causes = this.reasons.flatMap(condition => causesOf(condition, e => truthy(this.value(e, ctx, tick))));
    for (const cause of causes) {
      const compared = cause.kind === 'binary' ? cause : null, asked = compared ? compared.left : cause;
      if (asked.kind === 'var' && this.fatal.has(asked.slot)) {
        const what = clockMeaning(this.scriptId, asked.slot)?.counts;
        return what ? `${what}: time has run out.` : 'Time has run out.';
      }
      if (asked.kind !== 'callExpr') continue;
      const first = asked.args[0] ? Number(this.value(asked.args[0], ctx, tick)) : NO_OBJECT, fell = this.fallen.get(first);
      switch (asked.funcId) {
        case FUNC.EventObjectDestroyed: case FUNC.ObjectDestroyed: case FUNC.ObjectValid:
          if (fell) return `${inWords(fell)}: lost. Everything depended on that.`;
          break;
        case FUNC.GetObjectSide: {
          const eid = this.objects.entity(ctx.game.getWorld(), first);
          if (eid >= 0) return `${this.nameOf(ctx, eid)}: in the hands of the enemy. Everything depended on that.`;
          break;
        }
        case FUNC.NormalConditionLose: return NO_BASE_LEFT;
        case FUNC.SideUnitCount:
          if (first === PLAYER) return 'Your last unit has fallen.';
          if (!ctx.diplomacy.isEnemy(PLAYER, first)) return 'Those whom you had to protect have all fallen.';
          break;
        case FUNC.SideObjectCount:
          if (first === PLAYER) return `${getDisplayName(TOK_TYPE_NAMES[Number(this.value(asked.args[1], ctx, tick))] ?? '')}: none left. Everything depended on that.`;
          break;
        case FUNC.EventSideAttacksSide: return 'Your troops have attacked those whom you had to protect.';
        case FUNC.ModelTick: if (compared?.op === '==') return 'Time has run out.';
      }
    }
    return null;
  }

  private block(block: TokBlock, ctx: GameContext, tick: number): void {
    const holds = truthy(this.value(block.condition, ctx, tick));
    if (holds) this.reasons.push(block.condition);
    for (const statement of holds ? block.body : block.elseBody) this.statement(statement, ctx, tick);
    if (holds) this.reasons.pop();
  }

  private statement(statement: TokStatement, ctx: GameContext, tick: number): void {
    switch (statement.kind) {
      case 'block': this.block(statement, ctx, tick); break;
      case 'assign': {
        const value = this.value(statement.value, ctx, tick);
        // `v68 = 900` sets a clock, `v68 = v68 - 1` lets it run
        const sets = statement.value.kind === 'literal' && this.clocks.has(statement.varSlot);
        this.assign(statement.varSlot, sets ? Math.round(Number(value) * clockShare(ctx)) : value);
        break;
      }
      case 'call': {
        if (statement.funcId === FUNC.TimerMessage) { this.showClock(statement.args[0], ctx, tick); break; }
        if (statement.funcId === FUNC.TimerMessageRemove) this.endClock(ctx);
        const result = this.call(statement.funcId, statement.args, ctx, tick);
        if (statement.funcId === FUNC.NewObject) this.nameless.push(Number(result));
        break;
      }
    }
  }

  /** The clock says what it counts down to, and a line says it too when it begins or is set anew. */
  private showClock(counter: TokExpr, ctx: GameContext, tick: number): void {
    this.ownClock = false;
    const seconds = Number(this.value(counter, ctx, tick)), slot = counter.kind === 'var' ? counter.slot : -1, isFatal = this.fatal.has(slot);
    const what = clockMeaning(this.scriptId, slot)?.counts ?? (isFatal ? 'Defeat' : undefined), last = this.shown;
    ctx.report.setClock(what ? `${what} in ${clock(seconds)}` : clock(seconds));
    this.shown = { slot, seconds };
    if (!what || seconds < SOON || (last?.slot === slot && seconds <= last.seconds && seconds >= last.seconds - 2)) return;
    // Eighteen minutes were gone at a blow, and nobody said why
    const why = last?.slot === slot && seconds < last.seconds ? clockMeaning(this.scriptId, slot)?.sooner : undefined;
    // The first number that is shown is one second less than what was meant
    ctx.report.say({ key: '', silent: true, text: `Mentat : ${why ? `${why}. ` : ''}${what} in ${clock(Math.ceil(seconds / 10) * 10)}.${isFatal && what !== 'Defeat' ? ' Then the battle is lost.' : ''}` });
  }

  private endClock(ctx: GameContext): void {
    const { shown } = this, after = shown && shown.seconds <= 1 ? clockMeaning(this.scriptId, shown.slot)?.after : undefined;
    this.shown = null;
    if (after) ctx.report.say({ key: '', silent: true, text: `Mentat : ${after}` });
  }

  private value(e: TokExpr, ctx: GameContext, tick: number): ScriptValue {
    switch (e.kind) {
      case 'literal': return e.value;
      case 'bool': return e.value ? 1 : 0;
      case 'string': return e.index;
      case 'var': return this.vars[e.slot] ?? 0;
      case 'callExpr': return this.call(e.funcId, e.args, ctx, tick);
      case 'binary': {
        const left = this.value(e.left, ctx, tick);
        // The right side of `&&` runs only when it matters, except in the very first pass
        if (e.op === '&&' && !truthy(left) && tick > 0) return 0;
        const right = this.value(e.right, ctx, tick);
        if (e.op === '==' && (this.isIdleClock(e.left, e.right) || this.isIdleClock(e.right, e.left))) return 0;
        switch (e.op) {
          case '&&': return truthy(left) && truthy(right) ? 1 : 0;
          case '||': return truthy(left) || truthy(right) ? 1 : 0;
          case '==': return same(left, right) ? 1 : 0;
          case '!=': return same(left, right) ? 0 : 1;
          case '<': return Number(left) < Number(right) ? 1 : 0;
          case '>': return Number(left) > Number(right) ? 1 : 0;
          case '<=': return Number(left) <= Number(right) ? 1 : 0;
          case '>=': return Number(left) >= Number(right) ? 1 : 0;
          case '+': return Number(left) + Number(right);
          case '-': return Number(left) - Number(right);
        }
      }
    }
  }

  /**
   * `ModelTick() == v + 2000` waits for something that sets v. Where nothing has
   * happened yet v is 0, and in the original three scripts so set off at tick 2000
   * what belongs to an event to come: one brought three raids of 22 at once.
   */
  private isIdleClock(now: TokExpr, e: TokExpr): boolean {
    return now.kind === 'callExpr' && now.funcId === FUNC.ModelTick
      && e.kind === 'binary' && e.op === '+' && e.left.kind === 'var' && !this.written.has(e.left.slot);
  }

  private call(id: number, args: TokExpr[], ctx: GameContext, tick: number): ScriptValue {
    const run = SCRIPT_FUNCTIONS[id];
    if (!run) throw new Error(`Mission script ${this.scriptId}: ${FUNC_NAMES[id] ?? id} is not there`);
    return run({
      ctx, script: this, tick,
      why: () => this.whyItEnds(ctx, tick),
      args: args.map(arg => this.value(arg, ctx, tick)),
      give: (index, value) => {
        const target = args[index];
        if (target?.kind === 'var') this.assign(target.slot, value);
      },
    }) ?? 0;
  }

  private assign(slot: number, value: ScriptValue): void {
    const type = this.types.get(slot) ?? VarType.Int;
    if ((type === VarType.Pos) !== (typeof value === 'object')) return;
    this.vars[slot] = typeof value === 'object' ? { ...value } : value;
    this.written.add(slot);
  }

  // --- what the simulation did ---

  private listen(ctx: GameContext): void {
    const on: typeof EventBus.on = (event, handler) => {
      EventBus.on(event, handler);
      this.listeners.push(() => EventBus.off(event, handler));
    };

    on('combat:hit', ({ attackerEntity, attackerOwner, targetOwner }) => {
      this.events.post({ kind: 'attack', attacker: this.objects.handleOf(attackerEntity), bySide: attackerOwner, onSide: targetOwner });
    });
    on('unit:died', ({ entityId, silent }) => {
      // Who left the map or turned into something else was not destroyed
      if (!silent) {
        this.events.post({ kind: 'destroyed', object: this.objects.handleOf(entityId) });
        if (this.vars.includes(this.objects.handleOf(entityId))) this.fallen.set(this.objects.handleOf(entityId), this.kindOf(ctx, entityId));
      }
      this.state.forget(this.objects.handleOf(entityId));
      this.objects.release(entityId, silent === true);
    });
    on('building:completed', ({ entityId, playerId, typeName }) => {
      this.events.post({ kind: 'constructed', side: playerId, typeName: typeName ?? '', object: this.objects.handleOf(entityId) });
    });
    on('unit:delivered', ({ entityId, owner }) => {
      this.events.post({ kind: 'delivered', side: owner, object: this.objects.handleOf(entityId) });
    });
    on('unit:built', ({ entityId, owner, typeName }) => {
      this.events.post({ kind: 'constructed', side: owner, typeName, object: this.objects.handleOf(entityId) });
    });
  }
}

function truthy(value: ScriptValue): boolean {
  return typeof value === 'object' || value !== 0;
}

function same(a: ScriptValue, b: ScriptValue): boolean {
  if (typeof a === 'object' && typeof b === 'object') return a.x === b.x && a.z === b.z;
  return a === b;
}

export type { TokPos };

const inWords = (kind: string | number): string => (typeof kind === 'number' ? getObjectTip(kind) : undefined) ?? getDisplayName(String(kind));

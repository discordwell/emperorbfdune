/**
 * Runs a mission script (.tok) of the original game.
 *
 * The whole script is read once per tick, from top to bottom, before anything
 * moves; it starts with tick 0. It has no memory but its variables. What the
 * simulation did since the last pass comes as events that one pass sees.
 */
import type { TokBlock, TokExpr, TokPos, TokProgram, TokStatement } from './TokTypes';
import { FUNC, FUNC_NAMES, VarType } from './TokTypes';
import type { GameContext } from '../../../core/GameContext';
import { EventBus } from '../../../core/EventBus';
import { getObjectTip } from '../../CampaignData';
import { parseTokFile } from './TokParser';
import { ScriptObjects, NO_OBJECT } from './ScriptObjects';
import { ScriptEvents } from './ScriptEvents';
import { SCRIPT_FUNCTIONS, type ScriptValue } from './ScriptFunctions';
import { ScriptState } from './ScriptState';
import { thinRaids } from '../Raids';

export class TokInterpreter {
  static readonly transient = ['program', 'types', 'listeners', 'nameless'];

  private program: TokProgram = [];
  private scriptId = '';
  private vars: ScriptValue[] = [];
  /** Variables that a line of the script has written to */
  private written = new Set<number>();
  private types = new Map<number, VarType>();
  private listeners: (() => void)[] = [];
  /** Objects that this pass has made and keeps no hold of */
  private nameless: number[] = [];

  readonly objects = new ScriptObjects();
  readonly events = new ScriptEvents();
  readonly state = new ScriptState();

  init(ctx: GameContext, file: ArrayBuffer, scriptId: string): void {
    this.dispose();
    const { program, varDecls } = parseTokFile(file);
    this.program = program;
    this.scriptId = scriptId;
    this.types = varDecls;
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
    this.nameless = [];
    this.events.clear();
  }

  private block(block: TokBlock, ctx: GameContext, tick: number): void {
    const branch = truthy(this.value(block.condition, ctx, tick)) ? block.body : block.elseBody;
    for (const statement of branch) this.statement(statement, ctx, tick);
  }

  private statement(statement: TokStatement, ctx: GameContext, tick: number): void {
    switch (statement.kind) {
      case 'block': this.block(statement, ctx, tick); break;
      case 'assign': this.assign(statement.varSlot, this.value(statement.value, ctx, tick)); break;
      case 'call': {
        const result = this.call(statement.funcId, statement.args, ctx, tick);
        if (statement.funcId === FUNC.NewObject) this.nameless.push(Number(result));
        break;
      }
    }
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
      if (!silent) this.events.post({ kind: 'destroyed', object: this.objects.handleOf(entityId) });
      this.state.forget(this.objects.handleOf(entityId));
      this.objects.release(entityId);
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

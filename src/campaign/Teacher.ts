/** Leads the pupil through the steps of the lesson: a scene, a task that stays until it is done, and on to the next. */
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { BuildingType, Health, Owner, Position, buildingQuery } from '../core/ECS';
import { place } from '../core/CampaignSpawn';
import { NEUTRAL, PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';
import { messageOf } from './CampaignData';
import { Classroom, LESSON_STEPS, furnish, type Now, type Spot, type Step } from './LessonSteps';
import { ScriptCamera } from './scripting/ScriptCamera';
import { vanish } from './scripting/SideOrders';

/** Ticks the view travels from one place to the next */
const TRAVEL = 50;
/** Ticks a place is shown when nobody speaks */
const SHOWN = 60;
/** Ticks "done" can be read before the next task comes */
const PRAISE = 35;
/** Longer than any shot */
const LONG = 1500;
/** How often the task is looked at, in ticks */
const LOOK = 5;
/** What burns at a beacon, and how far its light reaches, in tiles */
const BEACON = 'BeaconFlare', LIGHT = 8;
/** The purse never holds less, in Solaris */
const PURSE = 200;

/** Of the enemy's buildings the original says something when they fall */
const FALLEN: Record<string, string> = {
  HKConYard: 'ATtutorial63', HKBarracks: 'ATtutorial60', HKRefinery: 'ATtutorial61', HKSmWindtrap: 'ATtutorial62',
};

export class Teacher {
  private step = -1;
  private phase: 'film' | 'back' | 'task' | 'praise' = 'praise';
  private shot = 0;
  private isSkipped = false;
  /** Tick at which the shot, the way back or the praise is over */
  private until = 0;
  private room: Classroom | null = null;
  private camera = new ScriptCamera();
  /** Whom the view goes with, or -1 */
  private followed = -1;
  /** The beacon that burns, or -1, and where */
  private flare = -1;
  private flareAt: Spot | null = null;
  /** What is to be done now; the picture shows it */
  now: Now | null = null;
  /** Buildings of the enemy that stood at the last look */
  private standing: [eid: number, name: string][] = [];

  constructor() {
    EventBus.on('unit:move', ({ entityIds, x, z }) => { if (this.room && this.isOrdered(this.room.ctx, entityIds[0])) this.room.order = { eids: entityIds, x, z }; });
  }

  /** Did the pupil send him just now? A recruit who walks out of his barracks goes by himself. */
  private isOrdered(ctx: GameContext, eid: number): boolean {
    const last = ctx.orders.record.at(-1);
    return last !== undefined && last.player === PLAYER && ctx.game.getTickCount() - last.tick <= 1 && 'eids' in last.order && last.order.eids.includes(eid);
  }

  get id(): string {
    return LESSON_STEPS[this.step]?.id ?? '';
  }

  /** The pupil has seen enough: the view goes where the task is. */
  skip(): void {
    if (this.phase === 'film') this.isSkipped = true;
  }

  /** The pupil has the controls and a task */
  get asks(): boolean {
    return this.phase === 'task';
  }

  update(ctx: GameContext, tick: number): void {
    this.room ??= this.open(ctx);
    const { room } = this;
    this.camera.update(ctx, ctx.scene);
    if (this.followed >= 0) ctx.scene.snapTo(Position.x[this.followed], Position.z[this.followed]);
    const step = LESSON_STEPS[this.step];
    if (this.phase === 'task') {
      if (tick % LOOK === 0) this.look(ctx, room, step, tick);
    } else if (tick >= this.until || this.isSkipped) {
      if (this.phase === 'film') this.film(ctx, room, step, tick);
      else if (this.phase === 'back') { this.ask(ctx, room); const view = step.view?.(room); if (view && this.step > 0) ctx.scene.glideTo(view.x, view.z); }
      else this.next(ctx, room, tick);
    }
    if (tick % 25 === 0) {
      room.purse(PURSE);
      this.watchBase(ctx, room);
    }
  }

  private open(ctx: GameContext): Classroom {
    const room = new Classroom(ctx);
    furnish(room);
    return room;
  }

  /** What is done already is not asked for. */
  private next(ctx: GameContext, room: Classroom, tick: number): void {
    for (;;) {
      const step = LESSON_STEPS[++this.step];
      if (!step) return this.end(ctx);
      room.order = null;
      step.begin?.(room);
      if (this.step > 0 && step.done(room)) continue;
      this.tell(ctx, step.now(room), false);
      const shots = step.film?.(room);
      if (shots?.length) {
        this.shot = -1;
        this.camera.store(ctx.scene);
        ctx.report.setFilm(true);
        this.film(ctx, room, step, tick);
      } else {
        const view = step.view?.(room);
        if (view) ctx.scene.glideTo(view.x, view.z);
        this.ask(ctx, room, view);
      }
      return;
    }
  }

  private film(ctx: GameContext, room: Classroom, step: Step, tick: number): void {
    const shot = this.isSkipped ? undefined : step.film!(room)[++this.shot], travel = this.isSkipped ? 1 : TRAVEL;
    this.isSkipped = false;
    this.point(ctx, shot?.at.light ? shot.at : undefined, tick + LONG);
    this.followed = shot?.follow ?? -1;
    if (shot) {
      this.phase = 'film';
      this.camera.panTo(ctx.scene, shot.at.x, shot.at.z, TRAVEL);
      reveal(ctx, shot.at, 20);
      const line = shot.say ? messageOf(shot.say) : undefined;
      if (line) ctx.report.say(line);
      this.until = tick + TRAVEL + (line ? Math.round(ticksToSay(line.text)) : SHOWN);
      return;
    }
    const view = step.view?.(room);
    if (view) this.camera.panTo(ctx.scene, view.x, view.z, travel);
    else this.camera.restore(ctx.scene, travel);
    this.phase = 'back';
    this.until = tick + travel + 1;
  }

  private ask(ctx: GameContext, room: Classroom, view: Spot = ctx.scene.getCameraTarget()): void {
    ctx.report.setFilm(false);
    this.phase = 'task';
    room.view = { x: view.x, z: view.z };
  }

  private look(ctx: GameContext, room: Classroom, step: Step, tick: number): void {
    if (room.order?.eids.some(eid => ctx.combatSystem.isAttackMove(eid))) room.order.fights = true;
    const done = step.done(room);
    const now = done && this.now ? this.now : step.now(room);
    if (now.lead && now.mark && now.text !== this.now?.text) ctx.scene.glideTo(now.mark.x, now.mark.z);
    this.tell(ctx, now, done);
    this.point(ctx, done ? undefined : now.mark, tick + 10 * LOOK);
    if (!done) return;
    this.say(ctx, step.praise);
    EventBus.emit('ui:sound', { cue: 'place' });
    this.phase = 'praise';
    this.until = tick + PRAISE;
  }

  /** An arrow over the place, or the way there. A beacon burns too, and it lights the ground around it. */
  private point(ctx: GameContext, at: (Spot & { light?: boolean }) | undefined, until: number): void {
    ctx.report.places = at ? [{ x: at.x, z: at.z, side: null, until }] : [];
    const light = at?.light ? at : null;
    if (light?.x === this.flareAt?.x && light?.z === this.flareAt?.z) return;
    if (this.flare >= 0) vanish(this.flare);
    this.flare = light ? place(ctx, NEUTRAL, BEACON, light) : -1;
    // On a slope it was moved to the next level ground, and who stood beside it did not count
    if (light && this.flare >= 0) { Position.x[this.flare] = light.x; Position.z[this.flare] = light.z; Position.y[this.flare] = ctx.terrain.getHeightAt(light.x, light.z); }
    this.flareAt = light && { x: light.x, z: light.z };
    if (light) reveal(ctx, light, LIGHT);
  }

  private say(ctx: GameContext, key: string | undefined): void {
    const line = key === undefined ? undefined : messageOf(key);
    if (line) ctx.report.say(line);
  }

  private tell(ctx: GameContext, now: Now, done: boolean): void {
    this.now = now;
    ctx.report.setTask({ step: this.step + 1, of: LESSON_STEPS.length, text: now.text, count: now.count ?? null, done });
  }

  private end(ctx: GameContext): void {
    this.point(ctx, undefined, 0);
    ctx.report.setTask(null);
    ctx.mission?.end.win(ctx);
  }

  private watchBase(ctx: GameContext, room: Classroom): void {
    const world = ctx.game.getWorld();
    for (const [eid, name] of this.standing) if (!buildingQuery(world).includes(eid) || Health.current[eid] <= 0) this.say(ctx, FALLEN[name]);
    this.standing = room.buildings(room.base)
      .map((eid): [number, string] => [eid, ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '']).filter(([, name]) => name in FALLEN);
  }
}

/** The rules remember what the player has explored, and the picture shows it. */
function reveal(ctx: GameContext, { x, z }: Spot, tiles: number): void {
  ctx.combatSystem.sight.explore(PLAYER, x, z, tiles * TILE_SIZE);
  ctx.fogOfWar.revealWorldArea(x, z, tiles * TILE_SIZE);
}

/** As long as it takes to read a line, and so about as long as it takes to speak it */
const ticksToSay = (text: string) => (1.5 + text.length * 0.06) * 25;

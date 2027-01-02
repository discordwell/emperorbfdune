/** "Look here": one points at a place, and his allies see a ring there in his colour, on the radar too, and an arrow that leads to it. */
import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { RenderSystem } from '../core/Game';
import type { Battle } from '../net/Battle';
import type { PersonId } from '../net/RoomState';
import { GroundRing } from '../rendering/GroundRing';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Mate } from './MatesWho';
import { called, watchPlaces, type Mark } from './PlaceMarks';
import { placesOf } from './Places';

/** ms that a place is shown, and in which its ring draws together once */
const SHOWN = 15_000, BEAT = 1100;
/** World units: the ring at its widest and at its smallest */
const WIDE = 9, SMALL = 3;
/** A middle button that only clicks: pixels and ms. Held and moved it drags the map (input/MouseControls.ts) */
const STEADY = 6, CLICK = 350;
const LABEL = 'Show your allies: choose the place';

interface Shown { mark: Mark; until: number; began: number }

export class MatesPointing implements RenderSystem {
  private readonly shown = new Map<PersonId, Shown>();
  private readonly rings = new Map<PersonId, GroundRing>();

  constructor(private readonly ctx: GameContext, private readonly battle: Battle, private readonly me: Mate) {
    // A mission has its arrows already
    if (!ctx.mission) watchPlaces(ctx);
    ctx.game.addRenderSystem(this);
    this.listen();
  }

  /** The next click or tap says where, on the ground or on the radar. */
  aim(): void {
    const { commandManager } = this.ctx, mode = commandManager.getMode();
    if (mode?.kind === 'aim' && mode.label === LABEL) commandManager.setMode(null);
    else commandManager.aim({ label: LABEL, cursor: 'aim', act: at => this.point(at) });
  }

  private listen(): void {
    const { picker, minimapRenderer } = this.ctx, field = document.getElementById('game-canvas')!, radar = document.getElementById('minimap-canvas')!;
    let down: PointerEvent | null = null;
    field.addEventListener('pointerdown', e => { down = e.button === 1 && e.pointerType === 'mouse' ? e : null; });
    window.addEventListener('pointerup', e => {
      const from = down;
      if (e.button === 1) down = null;
      if (!from || e.button !== 1 || Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) > STEADY || e.timeStamp - from.timeStamp > CLICK) return;
      const at = picker.placeAt(e.clientX, e.clientY);
      if (at) this.point(at);
    });
    radar.addEventListener('pointerdown', e => {
      if (e.button !== 1 || !minimapRenderer.isRadarActive()) return;
      e.preventDefault();
      this.point(minimapRenderer.worldAt(e.clientX, e.clientY));
    });
  }

  private point({ x, z }: { x: number; z: number }): void {
    if (!this.isOnMap(x, z)) return;
    this.battle.tell({ kind: 'place', x, z });
    this.show(this.me, x, z);
  }

  hear(mate: Mate, x: number, z: number): void {
    if (!this.isOnMap(x, z)) return;
    this.show(mate, x, z);
    const { selectionPanel, scene, pushGameEvent } = this.ctx;
    selectionPanel.feed.tell({
      text: `${mate.name}: look here, ${placesOf(this.ctx).where({ x, z })}`, weight: 'news', color: mate.colour, sign: 'point', key: `look ${mate.id}`, isSame: true, go: () => scene.panTo(x, z),
    });
    pushGameEvent(x, z, 'shown');
  }

  private isOnMap(x: number, z: number): boolean {
    const { terrain } = this.ctx;
    return x >= 0 && z >= 0 && x <= terrain.getMapWidth() * TILE_SIZE && z <= terrain.getMapHeight() * TILE_SIZE;
  }

  private show({ id, name, colour, relation }: Mate, x: number, z: number): void {
    const now = performance.now(), mark: Mark = { x, z, name: relation === 'me' ? '' : name, colour, rough: false, rests: false, arrow: relation === 'me' ? null : 'leads', calls: { x, z, side: null, until: Infinity } };
    this.shown.set(id, { mark, began: now, until: now + SHOWN });
    this.ctx.audioManager.playSfx('shown');
    this.tellMarks();
  }

  private tellMarks(): void { called.splice(0, called.length, ...[...this.shown.values()].map(({ mark }) => mark)); }

  render(): void {
    if (this.shown.size === 0) return;
    const now = performance.now(), { scene, terrain } = this.ctx;
    for (const [id, { mark: { x, z, colour }, until, began }] of this.shown) {
      let ring = this.rings.get(id);
      if (now > until) {
        ring?.hide();
        this.shown.delete(id);
        this.tellMarks();
        continue;
      }
      if (!ring) this.rings.set(id, ring = new GroundRing(scene.scene, (px, pz) => terrain.getHeightAt(px, pz), new THREE.Color(colour).getHex()));
      const drawn = Math.min(1, ((now - began) % BEAT) / BEAT * 1.6);
      ring.show(x, z, WIDE - (WIDE - SMALL) * (1 - (1 - drawn) ** 3), 4);
    }
  }
}

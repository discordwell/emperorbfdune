import * as THREE from 'three';
import type { CrateContent } from '../../simulation/Crates';
import type { Effects, Playing } from '../Effects';
import type { Emitter } from '../original/FxData';
import { loadModel, type OriginalModel } from '../original/OriginalModel';
import type { SceneManager } from '../SceneManager';
import { Figure } from '../Stage';
import type { Dust } from './Dust';
import { Stain, type Marks } from './Marks';
import { aimed, own } from './Shapes';

/** What lies in the desert: crates, spice blooms that swell and burst, and stains that burn whoever walks into them. */
type CrateKind = CrateContent['kind'];
interface Crate { figure: Figure | null; x: number; z: number; age: number; type: CrateKind }
/** What is seen when somebody opens it, by its name in ArtIni.txt */
const CRATE_ART: Partial<Record<CrateKind, string>> = { cash: 'CashCrate', gift: 'CashCrate', veterancy: 'VetLevelFX', stealth: 'StealthCrate', map: 'ShroudCrate', bomb: 'Explosion' };
type StainKind = 'inkvine' | 'burning' | 'fallout';
interface Spill { /** That a cloud rises from it in a step */ odds: number; away: () => void; fire: Playing | null; type: StainKind; x: number; z: number; radius: number }
interface Bloom { figure: Figure | null; x: number; z: number; age: number; swell: number; shakes: number }

const PUFF: Emitter = own({ mode: 'cone', cone: 40, count: 1, life: 30, lifeMore: 16, speed: 3, speedMore: 3, gravity: 0.07, size: 22, color: [225, 150, 90], texture: '!sp', pictures: 11, colorStep: [-6, -5, -4, 0], colorAfter: 0, grow: 1.05, growAfter: 0 });
const BURST: Emitter = own({ ...PUFF, count: 2, life: 40, lifeMore: 30, speed: 9, speedMore: 9, gravity: 0.26, size: 38, color: [190, 118, 66], colorStep: [-4, -3, -2, 0] });
/** Low clouds that the wind drives over ground that is poisoned. They shine a little, so that one sees them at night. */
const FALLOUT: Emitter = own({ mode: 'node', count: 1, life: 90, lifeMore: 50, rise: 24, shines: true, speed: 0.5, speedMore: 0.5, size: 92, color: [215, 420, 130], alpha: 390, texture: '!@sm', pictures: 11, colorStep: [0, 0, 0, -6], colorAfter: 40, grow: 1.004, growAfter: 0 });
const FUMES: Emitter = own({ ...FALLOUT, life: 50, lifeMore: 30, rise: 14, size: 46, color: [290, 420, 80], alpha: 420, colorAfter: 14 });
/** Of a world unit squared, in each tick */
const CLOUDS = 0.00042, MANY_FUMES = 0.006;
/** That burning ink vine lights up in a step */
const GLARES = 0.1;
const FOLD: Emitter = own({ mode: 'up', count: 1, life: 14, lifeMore: 10, size: 62, texture: '!pl', pictures: 10, colorStep: [-6, -12, -8, 0], colorAfter: 0, grow: 0.97, growAfter: 0 });
const SPARKS: Emitter = own({ mode: 'cone', cone: 55, count: 2, life: 12, lifeMore: 8, speed: 2.4, speedMore: 2, gravity: 0.25, size: 3.5, color: [255, 235, 190], texture: '!%FFlash', pictures: 1 });
const FALLS = 26;
const GROWS = 1000;
const matrix = new THREE.Matrix4(), at = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), WIND = new THREE.Vector3(0.8, 0, 0.6);
const placeOf = (x: number, z: number): string => `${x.toFixed(1)},${z.toFixed(1)}`;

export class Finds {
  private readonly crates = new Map<number, Crate>();
  private readonly blooms = new Map<string, Bloom>();
  private readonly stains = new Map<string, Spill>();
  private models: Promise<(OriginalModel | null)[]> | null = null;

  constructor(
    private readonly scene: SceneManager, private readonly effects: Effects, private readonly marks: Marks, private readonly dust: Dust,
    private readonly ground: (x: number, z: number) => number,
  ) {}

  load(): Promise<(OriginalModel | null)[]> { return this.models ??= Promise.all(['G_Crates_H0.xbf', 'Spicemound.xbf'].map(file => loadModel(file))); }

  private stand(which: 0 | 1, x: number, z: number, isWanted: () => boolean, put: (figure: Figure) => void): void {
    void this.load().then(models => {
      const model = models[which];
      if (!model || !isWanted()) return;
      const figure = new Figure(model);
      figure.place.setPosition(x, this.ground(x, z), z);
      this.scene.stage.add(figure);
      put(figure);
    });
  }

  // --- Crates ----------------------------------------------------------------

  /** A crate comes down from the sky; one that a saved game brings lies there already. */
  addCrate(id: number, x: number, z: number, type: CrateKind, isLying = false): void {
    this.removeCrate(id, false);
    const crate: Crate = { figure: null, x, z, age: isLying ? FALLS : 0, type };
    this.crates.set(id, crate);
    this.stand(0, x, z, () => this.crates.get(id) === crate, figure => { crate.figure = figure; });
  }

  removeCrate(id: number, isTaken = true): void {
    const crate = this.crates.get(id);
    if (!crate) return;
    if (crate.figure) this.scene.stage.remove(crate.figure);
    this.crates.delete(id);
    if (!isTaken) return;
    const y = this.ground(crate.x, crate.z);
    const art = CRATE_ART[crate.type];
    if (art) this.effects.playArt(art, crate.x, y + 0.2, crate.z, { rotation: this.scene.getCameraRotation() });
    this.dust.round(crate.x, crate.z, 1.5, 1.5, 5, 0.7);
    this.effects.flash(crate.x, y + 1, crate.z, '#ffe080', 6, 14);
  }

  // --- Spice -----------------------------------------------------------------

  private bloom(x: number, z: number): Bloom {
    const key = `${Math.floor(x)},${Math.floor(z)}`;
    let bloom = this.blooms.get(key);
    if (!bloom) {
      const made: Bloom = { figure: null, x, z, age: 0, swell: 0, shakes: 0 };
      this.blooms.set(key, bloom = made);
      this.stand(1, x, z, () => this.blooms.get(key) === made, figure => { made.figure = figure; });
    }
    return bloom;
  }

  swell(x: number, z: number): void { this.bloom(x, z); }

  /** Another state comes: what lies there is shown anew. */
  clear(): void {
    for (const id of [...this.crates.keys()]) this.removeCrate(id, false);
    for (const { x, z } of [...this.stains.values()]) this.removeStain(x, z);
  }

  tremble(x: number, z: number, intensity: number): void {
    const bloom = this.bloom(x, z);
    bloom.swell = Math.max(bloom.swell, intensity);
    bloom.shakes = 18;
    this.dust.round(x, z, 3.5, 3.5, 5);
  }

  burst(x: number, z: number): void {
    const key = `${Math.floor(x)},${Math.floor(z)}`, bloom = this.blooms.get(key), y = this.ground(x, z);
    if (bloom?.figure) this.scene.stage.remove(bloom.figure);
    this.blooms.delete(key);
    this.effects.playArt('SpiceBurst', x, y + 0.5, z);
    for (let i = 0; i < 16; i++) this.effects.particles.burst(BURST, matrix.makeRotationX(Math.PI / 2).setPosition(x + (Math.random() - 0.5) * 3, y + 0.5, z + (Math.random() - 0.5) * 3));
    let left = 45;
    this.effects.play('spicepuff', x, y + 0.5, z, { loop: true, move: () => {
      if (left % 2 === 0) this.effects.particles.burst({ ...BURST, count: 2 }, matrix.makeRotationX(Math.PI / 2).setPosition(x + (Math.random() - 0.5) * 2, y + 0.5, z + (Math.random() - 0.5) * 2));
      return --left > 0;
    } });
    this.dust.round(x, z, 7, 7, 22, 1.6);
    this.effects.flash(x, y + 3, z, '#ff9030', 22, 30);
    this.marks.lay(Stain.Burnt, x, z, 5, { seconds: 90, alpha: 0.55 });
  }

  // --- Stains ----------------------------------------------------------------

  /** Ink vine that lies on the ground, the same on fire, or fallout. `left`: seconds until it is gone. */
  addStain(x: number, z: number, type: StainKind, radius: number, left: number): void {
    this.removeStain(x, z);
    const isFallout = type === 'fallout', width = radius * 2.1;
    const away = this.marks.lay(isFallout ? Stain.Fallout : Stain.Inkvine, x, z, width, { turn: Math.random() * Math.PI * 2, seconds: left + 2, fadesFrom: 0.12, alpha: isFallout ? 0.9 : 0.85 });
    this.stains.set(placeOf(x, z), { odds: radius * radius * Math.PI * (isFallout ? CLOUDS : MANY_FUMES), away, fire: isFallout ? null : this.vine(x, z, type === 'burning'), type, x, z, radius });
  }

  /** The makers' patch of vine. The only clip that it has is its fire. */
  private vine(x: number, z: number, isAlight: boolean): Playing {
    return this.effects.play('inkvinehit', x, this.ground(x, z) + 0.2, z, { loop: true, clip: 'Explode', isQuiet: !isAlight, stays: Infinity });
  }

  /** Something has set the ink vine alight. */
  ignite(x: number, z: number): void {
    const stain = this.stains.get(placeOf(x, z));
    if (!stain) return;
    stain.type = 'burning';
    stain.fire?.stop();
    stain.fire = this.vine(x, z, true);
    this.effects.flash(x, this.ground(x, z) + 1, z, '#ff8030', 10, 16);
  }

  removeStain(x: number, z: number): void {
    const key = placeOf(x, z), stain = this.stains.get(key);
    stain?.away();
    stain?.fire?.stop();
    this.stains.delete(key);
  }

  /** The violet ball in which the Guild travels. */
  fold(x: number, z: number): void {
    const y = this.ground(x, z) + 1;
    for (let i = 0; i < 5; i++) this.effects.particles.burst({ ...FOLD, size: FOLD.size * (0.5 + i * 0.25) }, matrix.makeTranslation(x, y, z));
    // The flash of its gun, pointed at the sky
    this.effects.playAt('GUPlasmaFlash', aimed(at.set(x, y, z), up, matrix));
    this.effects.flash(x, y + 1, z, '#b070ff', 12, 20);
  }

  // --- Repairs ---------------------------------------------------------------

  sparks(x: number, y: number, z: number): void {
    const at = Math.max(y, this.ground(x, z) + 0.4);
    this.effects.particles.burst(SPARKS, matrix.makeRotationX(Math.PI / 2).setPosition(x, at, z));
    this.effects.flash(x, at, z, '#a8c8ff', 3, 5);
  }

  tick(): void {
    for (const crate of this.crates.values()) {
      crate.age++;
      if (!crate.figure || crate.age > FALLS) continue;
      const share = crate.age / FALLS;
      crate.figure.place.setPosition(crate.x, this.ground(crate.x, crate.z) + (1 - share * share) * 22, crate.z);
      if (crate.age === FALLS) this.dust.round(crate.x, crate.z, 2, 2, 10);
    }
    for (const bloom of this.blooms.values()) {
      bloom.age++;
      const grown = Math.min(1, 0.2 + 0.8 * Math.max(bloom.swell, bloom.age / GROWS));
      if (bloom.figure) {
        const { figure } = bloom, time = grown * (figure.model.frameCount - 1);
        figure.frame = Math.floor(time);
        figure.nextFrame = Math.min(figure.frame + 1, figure.model.frameCount - 1);
        figure.blend = time - figure.frame;
        const shake = bloom.shakes-- > 0 ? Math.sin(bloom.age * 2.1) * 0.05 : 0, size = 1.7;
        figure.place.makeScale(size * (1 + shake), size * (1 - shake), size * (1 + shake)).setPosition(bloom.x, this.ground(bloom.x, bloom.z), bloom.z);
      }
      if (Math.random() < 0.05 + grown * grown * 0.3) this.effects.particles.burst({ ...PUFF, size: 12 + grown * 14, speed: 1.5 + grown * 2.5 }, matrix.makeRotationX(Math.PI / 2).setPosition(bloom.x, this.ground(bloom.x, bloom.z) + 0.6 + grown, bloom.z));
    }
    for (const stain of this.stains.values()) {
      if (Math.random() > (stain.type === 'burning' ? GLARES : stain.odds)) continue;
      const { type, x, z, radius } = stain;
      // The makers' fire in the middle is all that burns of ink vine; it has no light of its own
      if (type === 'burning') { this.effects.flash(x, this.ground(x, z) + 1, z, '#ff7028', 12, 9); continue; }
      const angle = Math.random() * Math.PI * 2, out = Math.sqrt(Math.random()) * radius * 0.88, px = x + Math.cos(angle) * out, pz = z + Math.sin(angle) * out;
      this.effects.particles.burst(type === 'fallout' ? FALLOUT : FUMES, aimed(at.set(px, this.ground(px, pz) + (type === 'fallout' ? 1.1 : 0.7), pz), WIND, matrix));
    }
  }
}

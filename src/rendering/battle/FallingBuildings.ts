import type { Ground, Rules } from '../../core/GameContext';
import { Body, Owner, Position } from '../../core/ECS';
import { ruinSize, type RuinSize } from '../../simulation/Ruins';
import type { EffectsManager } from '../EffectsManager';
import type { UnitRenderer } from '../UnitRenderer';

/** Ticks: first it shudders and small charges go off, then it falls. When the rules clear the place the fire and smoke burn on by themselves. */
const FALLS: Record<RuinSize, number> = { small: 1, medium: 16, large: 21 };
const GOES_ON = 20;
const SHAKES: Record<RuinSize, number> = { small: 0.12, medium: 0.35, large: 0.7 };

interface Ruin { eid: number; name: string; owner: number; size: RuinSize; x: number; y: number; z: number; width: number; depth: number; age: number; nextCharge: number }

/** Destroyed buildings fall in stages: walls and turrets at once, a barracks after a moment, a yard or a palace slowly. */
export class FallingBuildings {
  private ruins: Ruin[] = [];

  constructor(
    private readonly ctx: Rules & Ground, private readonly units: UnitRenderer, private readonly effects: EffectsManager,
    private readonly shake: (x: number, z: number, strength: number) => void,
  ) {}

  add(eid: number): void {
    const name = this.units.nameOf(eid);
    this.ruins.push({
      eid, name, owner: Owner.playerId[eid], size: ruinSize(name, this.ctx.gameRules.buildings.get(name) ?? null),
      x: Position.x[eid], y: Position.y[eid], z: Position.z[eid], width: Body.halfX[eid] * 2, depth: Body.halfZ[eid] * 2, age: 0, nextCharge: 0,
    });
  }

  tick(): void {
    for (const ruin of this.ruins) {
      const { eid, name, owner, size, x, y, z, width, depth } = ruin, falls = FALLS[size], age = ++ruin.age;
      if (age === 1 || (age === falls && falls > 1)) this.ctx.audioManager.playAbilitySfxAt('deathBuilding', x, z);
      if (age < falls && age >= ruin.nextCharge) this.goOff(ruin, 0.7);
      if (age === falls) {
        this.units.collapse(eid);
        this.effects.buildingFalls(name, x, y, z, width, depth, owner);
        this.shake(x, z, SHAKES[size]);
      }
      if (age > falls && size === 'large' && age >= ruin.nextCharge) this.goOff(ruin, 0.8);
    }
    this.ruins = this.ruins.filter(({ age, size }) => age < FALLS[size] + GOES_ON);
  }

  /** A charge somewhere in the building. */
  private goOff(ruin: Ruin, spread: number): void {
    const x = ruin.x + (Math.random() - 0.5) * ruin.width * spread, z = ruin.z + (Math.random() - 0.5) * ruin.depth * spread;
    this.effects.spawnExplosion(x, ruin.y + 1 + Math.random() * 2.5, z, 'small');
    ruin.nextCharge = ruin.age + 3 + Math.floor(Math.random() * 3);
    if (Math.random() < 0.7) this.ctx.audioManager.playAbilitySfxAt('explosion', x, z);
  }
}

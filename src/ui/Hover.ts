import type { GameContext } from '../core/GameContext';
import { Health, Owner, Veterancy, hasComponent } from '../core/ECS';
import { getShortName } from '../config/DisplayNames';
import type { InHand } from '../input/BuildingPlacement';
import type { Intent } from '../input/Intent';
import type { Cursor } from '../input/Cursors';
import { TerrainType } from '../rendering/TerrainRenderer';
import type { SeenBuilding } from '../rendering/Remembered';
import { sideColor } from '../rendering/SideColors';
import { SCENERY } from '../simulation/CombatSystem';
import { sellPrice } from '../simulation/Deaths';
import { PLAYER } from '../core/Me';
import { NEUTRAL } from '../simulation/Diplomacy';
import { poolRadius } from '../simulation/Hazards';
import { tileToWorld, worldToTile } from '../utils/MathUtils';
import { actsOf, statusOf } from './acts';
import { relationOf, sideLabel, sideName } from './Sides';
import { tooltip } from './Tooltip';

/** ms that the pointer rests on something before its name appears, so that no names flash up in a battle */
const PATIENCE = 350;
/** The same for the ground, which is everywhere */
const GROUND_PATIENCE = 900;

const GROUND: Partial<Record<TerrainType, string>> = {
  [TerrainType.Rock]: 'Rock, you can build here',
  [TerrainType.ConcreteSlab]: 'Concrete, you can build here',
  [TerrainType.NBRock]: 'Rock, no building',
  [TerrainType.InfantryRock]: 'Infantry only',
  [TerrainType.Dunes]: 'Dust bowl',
  [TerrainType.Ramp]: 'Ramp',
};
const POISON = { inkvine: 'Ink vine: poisons men', burning: 'Burning ink vine: burns men', fallout: 'Fallout: poisons all who stand in it' };
const BUILDING_GROUND = [TerrainType.Rock, TerrainType.ConcreteSlab, TerrainType.NBRock];
/** World units round a crate in which the pointer finds it */
const CRATE = 2.5;
/** What a click does here, where the pointer alone may not say it */
const CLICKS: Partial<Record<Cursor, string>> = { enter: 'go in', capture: 'take it over', repair: 'repair it', harvest: 'harvest here', guard: 'follow and guard it' };
const RANKS = ['', 'Veteran', 'Elite', 'Heroic'];

/** One tip beside the pointer: what it rests on, how that stands, and what a click would do. */
export class Hover {
  private what: number | string | null = null;
  private since = 0;
  /** So many clicks with a building in the hand have been in vain */
  private refused = 0;

  constructor(private ctx: GameContext) {}

  over(eid: number | null, x: number, y: number, intent: Intent): void {
    const memory = eid === null || !this.ctx.unitRenderer.isShown(eid) ? this.ctx.unitRenderer.memoryAt(x, y)?.seen : null;
    const { tx, tz } = worldToTile(...this.groundAt(x, y));
    const what = memory ? `memory ${memory.x},${memory.z}` : eid ?? `ground ${tx},${tz}`;
    if (what !== this.what) {
      this.hide();
      this.what = what;
      this.since = performance.now();
    }
    const isGround = !memory && eid === null;
    if (performance.now() - this.since < (isGround ? GROUND_PATIENCE : PATIENCE)) return;
    const text = memory ? this.ofMemory(memory) : eid !== null ? this.ofEntity(eid, intent) : this.ofGround(tx, tz);
    if (text) tooltip.get().show(text, x, y);
    else tooltip.get().hide();
  }

  /** What is to be said of the building in the hand, where one looks: why it does not stand under the pointer. */
  ofHand({ problem, note, line, refused }: InHand, x: number, y: number): void {
    const text = line === null ? problem || note : '';
    if (!text) { this.hide(); return; }
    this.what = 'hand';
    tooltip.get().show(`<div class="${problem ? 'no' : 'maybe'}">${text[0].toUpperCase()}${text.slice(1)}</div>`, x, y);
    if (refused !== this.refused) tooltip.get().shake();
    this.refused = refused;
  }

  hide(): void {
    if (this.what === null) return;
    this.what = null;
    tooltip.get().hide();
  }

  private groundAt(x: number, y: number): [number, number] {
    const at = this.ctx.scene.screenToWorld(x, y);
    return at ? [at.x, at.z] : [-1, -1];
  }

  private ofEntity(eid: number, intent: Intent): string {
    const { commands, game, gameRules } = this.ctx, unit = commands.unitDef(eid), building = commands.buildingDef(eid), def = unit ?? building;
    if (!def) return '';
    const owner = Owner.playerId[eid], share = Health.max[eid] > 0 ? Health.current[eid] / Health.max[eid] : 1;
    const rank = hasComponent(game.getWorld(), Veterancy, eid) ? RANKS[Veterancy.rank[eid]] ?? '' : '';
    return line(getShortName(def.name), [
      // A wreck is nobody's, whichever side the mission gave it to
      owner === PLAYER || SCENERY.test(def.name) ? '' : this.side(owner), share < 0.995 ? `${percent(share)} health` : '', rank,
      owner === PLAYER && unit ? inside(statusOf(this.ctx, eid)) : '', /^INBarrel/.test(def.name) ? 'blows up when it is shot' : '', this.missionNote(eid), this.click(eid, intent), this.attacksAnyway(eid),
    ]);
  }

  /** A mission may want somebody punished who is nobody's enemy yet */
  private attacksAnyway(eid: number): string {
    const { commands, selectionManager, diplomacy } = this.ctx, owner = Owner.playerId[eid];
    return owner !== PLAYER && owner !== NEUTRAL && diplomacy.get(PLAYER, owner) === 'neutral' && relationOf(this.ctx, owner) === 'neutral' && selectionManager.getSelectedEntities().some(one => commands.isArmed(one)) ? `Ctrl and ${this.ctx.commandManager.leftOrders ? 'click' : 'right click'}: attack` : '';
  }

  private click(eid: number, { cursor }: Intent): string {
    const press = this.ctx.commandManager.leftOrders ? 'click' : 'right click';
    const mode = this.ctx.commandManager.getMode();
    if (mode) return mode.kind === 'tool' && mode.cursor === 'sell' && mode.can(eid) ? `sell for $${sellPrice(this.ctx, eid)}` : '';
    if (cursor === 'deploy') {
      const [act] = actsOf(this.ctx, [eid]);
      return act ? `${press}: ${(act.isOn && act.back || act.label).toLowerCase()}` : '';
    }
    return CLICKS[cursor] ? `${press}: ${CLICKS[cursor]}` : '';
  }

  /** A building out of sight: only what was seen of it. */
  private ofMemory({ type, owner, health }: SeenBuilding): string { return line(getShortName(type), [this.side(owner), `seen before, ${percent(health)} health`]); }

  private side(owner: number): string {
    const relation = relationOf(this.ctx, owner);
    if (owner === NEUTRAL && relation === 'neutral') return '';
    const name = this.ctx.sides[owner] ? sideName(this.ctx, owner) : sideLabel(this.ctx, owner);
    // As on the field and on the radar, only lighter: dark red is hard to read
    return `<span style="color: color-mix(in srgb, ${sideColor(owner)} 70%, white)">${name}</span>`;
  }

  /** Missions can hang a text of their own on a unit. */
  private missionNote(eid: number): string {
    return this.ctx.missionScriptRunner?.getTooltipForEntity(eid) ?? '';
  }

  private ofGround(tx: number, tz: number): string {
    const { terrain, fogOfWar, crates, finishedBuildings } = this.ctx;
    if (tx < 0 || tz < 0 || tx >= terrain.getMapWidth() || tz >= terrain.getMapHeight()) return '';
    if (fogOfWar.isEnabled() && !fogOfWar.isTileVisible(tx, tz)) return '';
    const { x, z } = tileToWorld(tx, tz), type = terrain.getTerrainType(tx, tz);
    if ([...crates.lying()].some(crate => Math.hypot(crate.x - x, crate.z - z) < CRATE)) return line('Crate', ['send a unit there to open it']);
    const pool = this.ctx.groundSplats.find(one => Math.hypot(one.x - x, one.z - z) < poolRadius(this.ctx, one.type));
    if (pool) return line(POISON[pool.type], []);
    if (terrain.getSpice(tx, tz) > 0) return line('Spice', []);
    // Where one can build matters while a building waits for its place
    return BUILDING_GROUND.includes(type) && !finishedBuildings[PLAYER]?.length || !GROUND[type] ? '' : line(GROUND[type], []);
  }
}

/** All in one small line: whoever looks at a fight wants to see it. */
const line = (name: string, parts: string[]): string => `<div class="line"><b>${name}</b>${parts.filter(Boolean).join(', ')}</div>`;
const inside = (text: string): string => text && text[0].toLowerCase() + text.slice(1);
/** Never 0% for what still stands. */
const percent = (share: number): string => `${Math.max(1, Math.round(share * 100))}%`;

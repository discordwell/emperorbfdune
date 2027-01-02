/**
 * Where the goals of a mission lie, and what its script points at: an arrow over the place with its name, or at the edge of
 * the view towards it. A click on the arrow goes there, and at the pointer it says with which words the mission pointed. The
 * radar shows it too.
 */
import * as THREE from 'three';
import { getShortName } from '../config/DisplayNames';
import { placesNow, type Place } from '../campaign/PointedPlaces';
import { BuildingType, Health, Position, buildingQuery } from '../core/ECS';
import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';
import { button, el, setText } from './dom';
import { boxAt, firstWithRoom, isFree, middleOfFree, panelsNow, spotsAtEdge, type Box, type Spot } from './FreePicture';
import { placeOf } from '../campaign/goals/Look';
import { DEED_COLOURS, nearest } from './GoalList';
import { byFinger } from './hand';
import { isCompact } from './layout';
import { splitSpeaker } from './MissionReport';
import { sideLabel } from './Sides';
import { explain } from './Tooltip';

/** Pixels from the middle of an arrow to the next panel or the edge of the picture, how high a name is, and how near to each other two arrows lead the same way */
const ROOM = 26, LINE = 20, ONE_WAY = 90;
/** Half the width of an arrow */
const TIP = 19;
/** An arrow that moves so many pixels at once has jumped, and for so many ms its old place still means it */
const JUMPS = 14, STILL_MEANT = 700;
/** Arrows for each goal, to the nearest of its targets; with many goals or on a small screen one each, or the edge of the picture is full of them */
const ARROWS = 2, FEW_GOALS = 2;
/** What a script points at has this colour */
const POINTED = '#ffd040';
/** World units within which both mean the same place, within which a building is the one that is meant, and how broad the rim of the map is */
const SAME = 8 * TILE_SIZE, AT_IT = 4 * TILE_SIZE, RIM = 5 * TILE_SIZE;
/** World units from the middle of the picture to the yard of a base that one sees already */
const IN_SIGHT = 22 * TILE_SIZE;
/** A line that came within so many steps of the arrow is about it, and more than is said while an arrow stands */
const TOGETHER = 8 * 25, HEARD = 12;
const ARROW = '<svg viewBox="-22 -22 44 44" aria-hidden="true"><path d="M17 0L-5 -12L0 0L-5 12Z"/></svg>';

export interface Mark {
  x: number;
  z: number;
  name: string;
  colour: string;
  /** Only the area is known */
  rough: boolean;
  /** An arrow leads there, or stands over it once it is in the picture, or it only shows on the radar */
  arrow: 'leads' | 'stands' | null;
  /** The arrow rests while one looks at the base there: on the radar it stays */
  rests: boolean;
  /** What the script points at now; null for a goal that it only wants */
  calls: Place | null;
}

function marksOf(ctx: GameContext, places: readonly Place[]): Mark[] {
  const goals = ctx.mission?.goals.marks ?? [], marks: Mark[] = [], ids = new Set(goals.map(({ goal }) => goal));
  const isBusy = isCompact() || new Set(goals.filter(({ aside }) => !aside).map(({ goal }) => goal)).size > FEW_GOALS;
  for (const id of ids) {
    let rest = goals.filter(({ goal }) => goal === id);
    for (let arrows = isBusy ? 1 : ARROWS; rest.length > 0;) {
      const next = nearest(ctx, rest)!, [x, z] = placeOf(ctx, next);
      rest = rest.filter(mark => mark !== next);
      // Two in the same area are one until they are found
      if (next.rough && marks.some(mark => mark.rough && mark.x === x && mark.z === z)) continue;
      marks.push({ x, z, name: next.rough ? `${next.label}: near here` : next.label, colour: DEED_COLOURS[next.deed], rough: next.rough, arrow: next.aside ? 'stands' : arrows-- > 0 ? 'leads' : null, rests: next.rests, calls: null });
    }
  }
  for (const place of places) {
    const { x, z } = place, known = marks.find(mark => !mark.rough && Math.hypot(mark.x - x, mark.z - z) < SAME);
    if (known) Object.assign(known, { arrow: 'leads', rests: false, calls: place });
    else {
      const name = ctx.mission?.teacher ? '' : nameOfPlace(ctx, place);
      // Nobody follows an arrow that does not say where it leads: such a place is on the radar, and has its arrow once it is in the picture
      marks.push({ x, z, name, colour: POINTED, rough: false, arrow: name || ctx.mission?.teacher ? 'leads' : 'stands', rests: false, calls: place });
    }
  }
  return marks;
}

/** Whom or what a script points at */
export const nameOfPlace = (ctx: GameContext, { x, z, side, who }: Place): string =>
  side === null ? buildingAt(ctx, x, z) || who || (isAtRim(ctx, x, z) ? 'Arrivals' : '') : sideLabel(ctx, side);

/** Where help and enemies come onto the map: a nameless arrow led there for a minute and a half, and nobody knew why */
const isAtRim = ({ terrain }: GameContext, x: number, z: number): boolean =>
  Math.min(x, z, terrain.getMapWidth() * TILE_SIZE - x, terrain.getMapHeight() * TILE_SIZE - z) < RIM;

function buildingAt({ game, gameRules, typeRegistry }: GameContext, x: number, z: number): string {
  let name = '', best = AT_IT;
  for (const eid of buildingQuery(game.getWorld())) {
    const away = Math.hypot(Position.x[eid] - x, Position.z[eid] - z), type = typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '', def = gameRules.buildings.get(type);
    if (Health.current[eid] <= 0 || away >= best || !def || def.wall || def.house === 'Incidental') continue;
    best = away;
    name = getShortName(type);
  }
  return name;
}

/** What allies point at just now, see MatesPointing.ts: shown as what a script points at. */
export const called: Mark[] = [];

export function watchPlaces(ctx: GameContext): void {
  const layer = document.getElementById('ui-overlay')!, arrows: { arrow: HTMLButtonElement; name: HTMLElement; to: Mark; at?: Spot; was?: Spot & { until: number } }[] = [], words = wordsOf(ctx);
  const add = (to: Mark): void => {
    const name = el('div', 'place-name'), arrow = button('place-mark', ARROW, () => ctx.scene.panTo(entry.to.x, entry.to.z)), entry: (typeof arrows)[number] = { arrow, name, to };
    arrow.setAttribute('aria-label', 'Look there');
    explain(arrow, () => words.about(entry.to), 'left');
    arrows.push(entry);
    layer.append(arrow, name);
  };
  // An arrow makes room when a message comes or goes. A finger that was on its way to it meant the arrow, and not an attack on the ground there.
  // While an order or a building waits for its place a click is for the ground, also where an arrow stands (hud.css) or stood.
  // But an attack on an arrow at the edge is meant for the place it leads to: it went to that spot in the own base
  window.addEventListener('pointerdown', e => {
    if ((e.target as HTMLElement).id !== 'game-canvas' || ctx.buildingPlacement.isActive()) return;
    const { commandManager: command } = ctx, mode = command.getMode();
    if (mode) {
      const led = mode.kind === 'attackMove' && e.button === 0 && arrows.find(({ at, arrow }) => at && !arrow.hidden && !arrow.classList.contains('here') && Math.hypot(at.x - e.clientX, at.y - e.clientY) < ROOM);
      if (!led) return;
      e.stopPropagation();
      if (command.carryOut(command.intentOnMap(led.to))) ctx.minimapRenderer.flashPing(led.to.x, led.to.z, '#b4e494');
      return;
    }
    const meant = arrows.find(({ was }) => was && was.until > e.timeStamp && Math.hypot(was.x - e.clientX, was.y - e.clientY) < ROOM);
    if (!meant) return;
    e.stopPropagation();
    ctx.scene.panTo(meant.to.x, meant.to.z);
  }, true);
  /** On a phone those at the edge lie on the fighters, and a tap on an enemy flew the view away from the fight. While a finger aims they took nobody anywhere, and looked as if they did */
  const atEdgeRest = (): boolean => { const { classList } = document.body; return classList.contains('fight') || (byFinger() && classList.contains('aiming')); };
  const stillMeant = (at: Spot): Spot & { until: number } => ({ ...at, until: performance.now() + STILL_MEANT });
  const draw = (): void => {
    requestAnimationFrame(draw);
    words.listen();
    if (ctx.report.places.length === 0 && !ctx.mission?.goals.marks.length && arrows.length === 0 && called.length === 0) return;
    const eye = ctx.scene.cameraTarget, marks = [...marksOf(ctx, ctx.report.places = placesNow(ctx, ctx.report.places)), ...called];
    const pointed = marks.filter(({ arrow, rests, x, z }) => arrow !== null && !(rests && Math.hypot(x - eye.x, z - eye.z) < IN_SIGHT));
    ctx.minimapRenderer.places = marks.map(mark => ({ ...mark, calls: mark.calls !== null }));
    while (arrows.length > pointed.length) { const { arrow, name } = arrows.pop()!; arrow.remove(); name.remove(); }
    while (arrows.length < pointed.length) add(pointed[arrows.length]);
    const panels = panelsNow(), areResting = atEdgeRest(), taken: Box[] = [], ways: { x: number; y: number; colour: string }[] = [];
    const spots = pointed.map(mark => onScreen(ctx, mark, panels));
    // What points down at a place cannot go aside, so the others make room for it
    for (const i of [...pointed.keys()].sort((a, b) => Number(spots[b].isHere) - Number(spots[a].isHere))) {
      const mark = pointed[i], { x, y, angle, isHere, atEdge } = spots[i], { arrow, name } = arrows[i];
      arrows[i].to = mark;
      const isDouble = !isHere && !mark.calls && ways.some(way => way.colour === mark.colour && Math.hypot(way.x - x, way.y - y) < ONE_WAY), isShown = isHere || (mark.arrow === 'leads' && !isDouble && !areResting);
      if (isShown && !isHere) ways.push({ x, y, colour: mark.colour });
      arrow.hidden = !isShown;
      arrow.classList.toggle('here', isHere);
      arrow.classList.toggle('calls', mark.calls !== null);
      arrow.style.color = name.style.color = mark.colour;
      setText(name, mark.name);
      name.hidden = mark.name === '' || !isShown;
      const { at } = arrows[i];
      if (!isShown) {
        if (at && areResting) arrows[i].was = stillMeant(at);
        arrows[i].at = undefined;
        continue;
      }
      const half = name.hidden ? 0 : name.offsetWidth / 2, within = (at: number): number => Math.max(half + 4, Math.min(innerWidth - half - 4, at));
      const put = (arrow: Spot, label: Spot) => ({ arrow, label, boxes: [...isHere ? [] : [boxAt(arrow, TIP, TIP)], ...name.hidden ? [] : [boxAt(label, half, LINE / 2)]] });
      // The name stands behind the arrow, and never out of the picture
      const choices = function* () {
        if (isHere) for (let line = 0; line < 6; line++) yield put({ x, y }, { x: within(x), y: y - Math.sin(angle) * (24 + line * LINE) });
        else for (const at of atEdge()) {
          const back = 20 + Math.abs(Math.cos(angle + at.turn)) * half, down = -Math.sin(angle + at.turn);
          for (const further of [0, LINE, 2 * LINE]) yield put(at, { x: within(at.x - Math.cos(angle + at.turn) * back), y: at.y + down * 26 + Math.sign(down) * further });
        }
      };
      const best = firstWithRoom(choices(), taken, panels)!;
      taken.push(...best.boxes, ...isHere ? [boxAt(best.arrow, TIP, TIP)] : []);
      if (at && !isHere && Math.hypot(at.x - best.arrow.x, at.y - best.arrow.y) > JUMPS) arrows[i].was = stillMeant(at);
      arrows[i].at = { x: best.arrow.x, y: best.arrow.y };
      arrow.style.transform = `translate(${best.arrow.x.toFixed(0)}px, ${best.arrow.y.toFixed(0)}px) rotate(${angle.toFixed(2)}rad)`;
      name.style.transform = `translate(${best.label.x.toFixed(0)}px, ${best.label.y.toFixed(0)}px) translate(-50%, -50%)`;
    }
  };
  draw();
}

/** What was said, and when, and since when the script points at each place. A loaded game has forgotten it. */
function wordsOf(ctx: GameContext): { listen(): void; about(mark: Mark): string } {
  const heard: { text: string; tick: number }[] = [], since = new Map(ctx.report.places.map(({ until }) => [until, -Infinity]));
  let last = ctx.report.said.at(-1);
  return {
    listen: () => {
      const line = ctx.report.said.at(-1), tick = ctx.game.getTickCount();
      for (const { until } of ctx.report.places) if (!since.has(until)) since.set(until, tick);
      if (!line || line === last) return;
      last = line;
      heard.push({ text: splitSpeaker(line.text).text, tick });
      if (heard.length > HEARD) heard.shift();
    },
    // Who is there stands beside the arrow already
    about: ({ name, calls }) => {
      const began = calls && since.get(calls.until) || -Infinity, far = ({ tick }: { tick: number }): number => Math.abs(tick - began);
      const [said] = calls ? heard.filter(one => far(one) < TOGETHER).sort((a, b) => far(a) - far(b)) : [];
      const text = said?.text ?? (name ? '' : 'The mission points here');
      return `${text && `<div class="use">${text}</div>`}<div class="row"><span>${byFinger() ? 'Tap' : 'Click'}: look there</span></div>`;
    },
  };
}

const point = new THREE.Vector3();

interface OnScreen extends Spot {
  angle: number;
  isHere: boolean;
  /** Where at the edge there may be room, the best place first */
  atEdge(): Iterable<Spot & { turn: number }>;
}

/** In view: an arrow at the place that points at it. Else one at the edge of the free picture that points to where it lies. */
function onScreen({ scene, terrain }: GameContext, place: { x: number; z: number }, panels: Box[]): OnScreen {
  const picture = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const project = (x: number, z: number, above = 0) => {
    point.set(x, terrain.getHeightAt(x, z) + above, z).project(scene.camera);
    return { x: (point.x + 1) / 2 * innerWidth, y: (1 - point.y) / 2 * innerHeight, isAhead: point.z < 1 };
  };
  const at = project(place.x, place.z, 3);
  // Over the place, or under it. In the gap between a panel and the edge there is room for neither
  const above = at.isAhead && isFree(at, picture, panels) ? [1, -1].find(side => isFree({ x: at.x, y: at.y - 2 * ROOM * side }, picture, panels)) : undefined;
  if (above !== undefined) {
    const spot = { x: at.x, y: at.y - ROOM * above };
    return { ...spot, angle: Math.PI / 2 * above, isHere: true, atEdge: () => [] };
  }
  const eye = scene.cameraTarget, away = Math.hypot(place.x - eye.x, place.z - eye.z) || 1, from = project(eye.x, eye.z);
  const middle = middleOfFree(from.x, picture, panels, ROOM);
  // Behind the camera nothing can be projected: a short step that way says where it is. What lies under a panel, or beside the
  // picture, is pointed at: the short step led far astray for what lies at the side, since lines run together towards the top
  const to = at.isAhead ? at : project(eye.x + (place.x - eye.x) / away * 2, eye.z + (place.z - eye.z) / away * 2), start = to === at ? middle : from;
  const angle = Math.atan2(to.y - start.y, to.x - start.x);
  const atEdge = () => spotsAtEdge(middle, angle, ROOM, picture, panels), [{ x, y }] = atEdge();
  return { x, y, angle, isHere: false, atEdge };
}

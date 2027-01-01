/**
 * Where the goals of a mission lie, and what its script points at: an arrow over the place with its name, or at the edge of
 * the view towards it. A click on the arrow goes there. The radar shows it too.
 */
import * as THREE from 'three';
import { getShortName } from '../config/DisplayNames';
import { placesNow, type Place } from '../campaign/PointedPlaces';
import { BuildingType, Health, Position, buildingQuery } from '../core/ECS';
import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';
import { button, el, setText } from './dom';
import { edgeOfFree, isFree, middleOfFree, panelsNow, type Box } from './FreePicture';
import { DEED_COLOURS, nearest, placeOf } from './GoalList';
import { isCompact } from './layout';
import { sideLabel } from './Sides';

/** Pixels from the middle of an arrow to the next panel or the edge of the picture, how high a name is, and how near to each other two arrows lead the same way */
const ROOM = 26, LINE = 20, ONE_WAY = 90;
/** Arrows for each goal, to the nearest of its targets; with many goals or on a small screen one each, or the edge of the picture is full of them */
const ARROWS = 2, FEW_GOALS = 2;
/** What a script points at has this colour */
const POINTED = '#ffd040';
/** World units within which both mean the same place, and within which a building is the one that is meant */
const SAME = 8 * TILE_SIZE, AT_IT = 4 * TILE_SIZE;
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
  /** The script points at it now */
  calls: boolean;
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
      marks.push({ x, z, name: next.rough ? `${next.label}: near here` : next.label, colour: DEED_COLOURS[next.deed], rough: next.rough, arrow: next.aside ? 'stands' : arrows-- > 0 ? 'leads' : null, calls: false });
    }
  }
  for (const { x, z, side } of places) {
    const known = marks.find(mark => !mark.rough && Math.hypot(mark.x - x, mark.z - z) < SAME);
    if (known) Object.assign(known, { arrow: 'leads', calls: true });
    else marks.push({ x, z, name: ctx.mission?.teacher ? '' : side === null ? buildingAt(ctx, x, z) : sideLabel(ctx, side), colour: POINTED, rough: false, arrow: 'leads', calls: true });
  }
  return marks;
}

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

export function watchPlaces(ctx: GameContext): void {
  const layer = document.getElementById('ui-overlay')!, arrows: { arrow: HTMLButtonElement; name: HTMLElement; to: Mark }[] = [];
  const add = (to: Mark): void => {
    const name = el('div', 'place-name'), arrow = button('place-mark', ARROW, () => ctx.scene.panTo(entry.to.x, entry.to.z)), entry = { arrow, name, to };
    arrow.title = 'Go there';
    arrows.push(entry);
    layer.append(arrow, name);
  };
  const draw = (): void => {
    requestAnimationFrame(draw);
    if (ctx.report.places.length === 0 && !ctx.mission?.goals.marks.length && arrows.length === 0) return;
    const marks = marksOf(ctx, ctx.report.places = placesNow(ctx, ctx.report.places)), pointed = marks.filter(({ arrow }) => arrow !== null);
    ctx.minimapRenderer.places = marks;
    while (arrows.length > pointed.length) { const { arrow, name } = arrows.pop()!; arrow.remove(); name.remove(); }
    while (arrows.length < pointed.length) add(pointed[arrows.length]);
    const panels = panelsNow(), written: { x: number; y: number; half: number }[] = [], ways: { x: number; y: number; colour: string }[] = [];
    pointed.forEach((mark, i) => {
      const { x, y, angle, isHere } = onScreen(ctx, mark, panels), { arrow, name } = arrows[i];
      arrows[i].to = mark;
      const isDouble = !isHere && !mark.calls && ways.some(way => way.colour === mark.colour && Math.hypot(way.x - x, way.y - y) < ONE_WAY), isShown = isHere || (mark.arrow === 'leads' && !isDouble);
      if (isShown && !isHere) ways.push({ x, y, colour: mark.colour });
      arrow.hidden = !isShown;
      arrow.classList.toggle('here', isHere);
      arrow.classList.toggle('calls', mark.calls);
      arrow.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) rotate(${angle.toFixed(2)}rad)`;
      arrow.style.color = name.style.color = mark.colour;
      setText(name, mark.name);
      name.hidden = mark.name === '' || !isShown;
      if (name.hidden) return;
      // Behind the arrow, and never out of the picture
      const half = name.offsetWidth / 2, back = isHere ? 24 : 20 + Math.abs(Math.cos(angle)) * half;
      const at = { x: Math.max(half + 4, Math.min(innerWidth - half - 4, x - Math.cos(angle) * back)), y: y - Math.sin(angle) * (isHere ? back : 26), half };
      while (written.some(other => Math.abs(other.x - at.x) < other.half + half && Math.abs(other.y - at.y) < LINE)) at.y -= LINE;
      written.push(at);
      name.style.transform = `translate(${at.x.toFixed(0)}px, ${at.y.toFixed(0)}px) translate(-50%, -50%)`;
    });
  };
  draw();
}

const point = new THREE.Vector3();

/** In view: an arrow at the place that points at it. Else one at the edge of the free picture that points to where it lies. */
function onScreen({ scene, terrain }: GameContext, place: { x: number; z: number }, panels: Box[]): { x: number; y: number; angle: number; isHere: boolean } {
  const picture = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const project = (x: number, z: number, above = 0) => {
    point.set(x, terrain.getHeightAt(x, z) + above, z).project(scene.camera);
    return { x: (point.x + 1) / 2 * innerWidth, y: (1 - point.y) / 2 * innerHeight, isAhead: point.z < 1 };
  };
  const at = project(place.x, place.z, 3);
  if (at.isAhead && isFree(at, picture, panels)) {
    const above = isFree({ x: at.x, y: at.y - 2 * ROOM }, picture, panels) ? 1 : -1;
    return { x: at.x, y: at.y - ROOM * above, angle: Math.PI / 2 * above, isHere: true };
  }
  const eye = scene.cameraTarget, away = Math.hypot(place.x - eye.x, place.z - eye.z) || 1, from = project(eye.x, eye.z);
  const middle = middleOfFree(from.x, picture, panels);
  // Behind the camera nothing can be projected: a short step that way says where it is. What lies under a panel is pointed at
  const to = at.isAhead && isFree(at, picture, []) ? at : project(eye.x + (place.x - eye.x) / away * 2, eye.z + (place.z - eye.z) / away * 2), start = to === at ? middle : from;
  const angle = Math.atan2(to.y - start.y, to.x - start.x);
  return { ...edgeOfFree(middle, angle, ROOM, picture, panels), angle, isHere: false };
}

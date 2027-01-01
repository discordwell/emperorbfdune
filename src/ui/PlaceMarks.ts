/** Where a mission points at: an arrow over the place, or at the edge of the view towards it. A click on the arrow goes there. The radar shows it too. */
import * as THREE from 'three';
import { placesNow, type Place } from '../campaign/PointedPlaces';
import type { GameContext } from '../core/GameContext';
import { button } from './dom';
import { edgeOfFree, isFree, middleOfFree, panelsNow, type Box } from './FreePicture';

/** Pixels from the middle of an arrow to the next panel or the edge of the picture */
const ROOM = 26;
const ARROW = '<svg viewBox="-22 -22 44 44" aria-hidden="true"><path d="M17 0L-5 -12L0 0L-5 12Z"/></svg>';

export function watchPlaces(ctx: GameContext): void {
  const layer = document.getElementById('ui-overlay')!, marks: HTMLButtonElement[] = [];
  const draw = (): void => {
    requestAnimationFrame(draw);
    if (ctx.report.places.length === 0 && marks.length === 0) return;
    const places = ctx.report.places = placesNow(ctx, ctx.report.places);
    ctx.minimapRenderer.places = places;
    while (marks.length > places.length) marks.pop()!.remove();
    while (marks.length < places.length) {
      const mark = button('place-mark', ARROW, () => {
        const place = ctx.report.places[marks.indexOf(mark)];
        if (place) ctx.scene.panTo(place.x, place.z);
      });
      mark.title = 'Go there';
      marks.push(mark);
      layer.append(mark);
    }
    const panels = panelsNow();
    places.forEach((place, i) => {
      const { x, y, angle, isHere } = onScreen(ctx, place, panels);
      marks[i].classList.toggle('here', isHere);
      marks[i].style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) rotate(${angle.toFixed(2)}rad)`;
    });
  };
  draw();
}

const point = new THREE.Vector3();

/** In view: an arrow at the place that points at it. Else one at the edge of the free picture that points to where it lies. */
function onScreen({ scene, terrain }: GameContext, place: Place, panels: Box[]): { x: number; y: number; angle: number; isHere: boolean } {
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

/** Where a mission points at: an arrow over the place, or at the edge of the view towards it. A click on the arrow goes there. The radar shows it too. */
import * as THREE from 'three';
import { placesNow, type Place } from '../campaign/PointedPlaces';
import type { GameContext } from '../core/GameContext';
import { button } from './dom';

/** From the edge of what can be seen, in pixels */
const MARGIN = 34;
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
    places.forEach((place, i) => {
      const { x, y, angle, isHere } = onScreen(ctx, place);
      marks[i].classList.toggle('here', isHere);
      marks[i].style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) rotate(${angle.toFixed(2)}rad)`;
    });
  };
  draw();
}

const point = new THREE.Vector3();

/** In view: an arrow over the place that points down at it. Else one at the edge of the view that points to where it lies. */
function onScreen(ctx: GameContext, place: Place): { x: number; y: number; angle: number; isHere: boolean } {
  const view = openView();
  const project = (x: number, z: number, above = 0) => {
    point.set(x, ctx.terrain.getHeightAt(x, z) + above, z).project(ctx.scene.camera);
    return { x: (point.x + 1) / 2 * innerWidth, y: (1 - point.y) / 2 * innerHeight, isAhead: point.z < 1 };
  };
  const at = project(place.x, place.z, 3);
  if (at.isAhead && at.x > view.left && at.x < view.right && at.y > view.top + 30 && at.y < view.bottom) {
    return { x: at.x, y: at.y - 24, angle: Math.PI / 2, isHere: true };
  }
  // Behind the camera nothing can be projected: a short step that way says where it is
  const eye = ctx.scene.cameraTarget, away = Math.hypot(place.x - eye.x, place.z - eye.z) || 1;
  const from = project(eye.x, eye.z), to = project(eye.x + (place.x - eye.x) / away * 2, eye.z + (place.z - eye.z) / away * 2);
  const angle = Math.atan2(to.y - from.y, to.x - from.x), halfWide = (view.right - view.left) / 2, halfHigh = (view.bottom - view.top) / 2;
  const reach = Math.min(halfWide / Math.max(1e-6, Math.abs(Math.cos(angle))), halfHigh / Math.max(1e-6, Math.abs(Math.sin(angle))));
  return { x: view.left + halfWide + Math.cos(angle) * reach, y: view.top + halfHigh + Math.sin(angle) * reach, angle, isHere: false };
}

/** What the side bar leaves of the battlefield. */
function openView(): { left: number; top: number; right: number; bottom: number } {
  const side = document.getElementById('sidebar')?.getBoundingClientRect();
  const right = side && side.width > 0 && side.height > innerHeight / 2 ? side.left : innerWidth;
  return { left: MARGIN, top: MARGIN, right: right - MARGIN, bottom: innerHeight - MARGIN };
}

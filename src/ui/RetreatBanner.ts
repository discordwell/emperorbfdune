/** A running retreat of the player: how long it lasts, how many are away, and where they have to go. */
import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { Health, Owner, UnitType, unitQuery } from '../core/ECS';
import { RETREAT_UNITS } from '../campaign/Retreat';
import { PLAYER } from '../simulation/Diplomacy';
import { button, el } from './dom';

export function watchRetreat(ctx: GameContext): void {
  const time = el('b'), away = el('span');
  const place = () => ctx.mission!.retreat.state(PLAYER)!.at;
  const banner = el('div', 'retreat-banner', [el('span', '', ['Retreat']), time, away,
    button('btn', 'Show place', () => ctx.scene.panTo(place().x, place().z)),
    button('btn', 'Send all units', () => sendAll(ctx, place()))]);
  let flare: THREE.Object3D | null = null;

  EventBus.on('game:tick', () => {
    const retreat = ctx.mission?.retreat.state(PLAYER);
    if (!retreat) {
      if (flare) {
        ctx.scene.scene.remove(flare);
        flare = null;
        banner.remove();
      }
      return;
    }
    if (!flare) {
      flare = light(retreat.at.x, ctx.terrain.getHeightAt(retreat.at.x, retreat.at.z), retreat.at.z);
      ctx.scene.scene.add(flare);
      document.getElementById('ui-overlay')!.append(banner);
    }
    const seconds = Math.ceil(retreat.ticksLeft / 25);
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    away.textContent = `${retreat.away} of ${RETREAT_UNITS} units away`;
    if (retreat.ticksLeft % 50 === 0) ctx.minimapRenderer.flashPing(retreat.at.x, retreat.at.z, '#ffc050');
  });
}

function sendAll(ctx: GameContext, { x, z }: { x: number; z: number }): void {
  const units = [...unitQuery(ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0
    && !/Harvester|Carryall/.test(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] ?? ''));
  // One by one: in formation the last ones would stop outside the place
  for (const unit of units) ctx.orders.give({ type: 'move', eids: [unit], x, z });
}

/** A ring of light around the place, and a beam that is seen from far away. */
function light(x: number, y: number, z: number): THREE.Object3D {
  const glow = (geometry: THREE.BufferGeometry, opacity: number) => new THREE.Mesh(geometry,
    new THREE.MeshBasicMaterial({ color: 0xff7a10, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
  const ring = glow(new THREE.RingGeometry(5.6, 6.3, 48), 0.9), field = glow(new THREE.CircleGeometry(5.6, 48), 0.16), beam = glow(new THREE.CylinderGeometry(0.25, 0.5, 16, 12, 1, true), 0.55);
  for (const flat of [ring, field]) {
    flat.rotation.x = -Math.PI / 2;
    flat.renderOrder = 11; // Over the fog
  }
  beam.position.y = 8;
  beam.renderOrder = 11;
  const place = new THREE.Group().add(ring, field, beam);
  place.position.set(x, y + 0.6, z);
  return place;
}

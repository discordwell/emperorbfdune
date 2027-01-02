import * as THREE from 'three';
import { later } from '../../utils/Later';
import { askFiner } from '../finerAsked';
import { GRAIN_SIZE, LAYERS } from './paintGrain';

export { Grain, GRAIN_SPAN } from './paintGrain';

/** For the shaders; null until it is painted. */
export const grain = { value: null as THREE.DataArrayTexture | null };

let painting: Promise<void> | null = null;

/** Once for all battles, only if somebody wants a better look, and not before the first picture. */
export const loadGrain = (): Promise<void> => painting ??= new Promise(done => later(() => void paint().then(done)));

async function paint(): Promise<void> {
  const data = await askFiner('grain', null);
  if (!data) return;
  const texture = new THREE.DataArrayTexture(data, GRAIN_SIZE, GRAIN_SIZE, LAYERS);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 2;
  texture.needsUpdate = true;
  grain.value = texture;
}

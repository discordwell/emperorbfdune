import * as THREE from 'three';
import { Marks } from './battle/Marks';
import { Ribbons } from './battle/Ribbons';
import { Ground } from './Ground';
import { Sprites } from './Sprites';
import { Stage } from './Stage';

let samples: THREE.Scene | null = null;

/**
 * Has the graphics card translate the shaders of a battle before there is one. It needs long for that, on some machines a second the
 * first time. three.js keeps a program as long as somebody uses it, so what is made here stays, and nobody ever draws it.
 */
export function translateAhead(renderer: THREE.WebGLRenderer): void {
  if (samples) return;
  samples = new THREE.Scene();
  const stage = new Stage(), eye = new THREE.PerspectiveCamera();
  stage.addSamples();
  new Ground(samples);
  samples.add(stage.root, new Sprites(stage.time).mesh, new Ribbons(stage.time).mesh, new Marks(() => 0, 1).mesh);
  // A program for the screen is another one than for a texture
  renderer.setRenderTarget(new THREE.WebGLRenderTarget<THREE.Texture>(1, 1));
  for (const scene of [stage.shadows, stage.posing]) renderer.compile(scene, eye);
  renderer.setRenderTarget(null);
  renderer.compile(samples, eye);
}

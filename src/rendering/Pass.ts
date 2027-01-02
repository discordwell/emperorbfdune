import * as THREE from 'three';

/** A shader that fills a picture or a part of it: `at` goes from 0 to 1 over the whole. */
export const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string, more: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms, depthTest: false, depthWrite: false, fragmentShader, ...more,
  vertexShader: 'varying vec2 at; void main() { at = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
});

const camera = new THREE.OrthographicCamera(), corner = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
let elsewhere: THREE.WebGLRenderTarget | null = null;

/** Has the graphics card translate these beside everything else, and tells when it is done. For the screen it is another program than for a picture in memory. */
export async function translatePasses(renderer: THREE.WebGLRenderer, materials: readonly THREE.Material[], isForScreen = false): Promise<void> {
  const before = renderer.getRenderTarget(), group = new THREE.Group().add(...materials.map(material => new THREE.Mesh(corner, material)));
  renderer.setRenderTarget(isForScreen ? null : elsewhere ??= new THREE.WebGLRenderTarget(1, 1));
  const done = renderer.compileAsync(group, camera);
  renderer.setRenderTarget(before);
  await done;
}

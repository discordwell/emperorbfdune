import * as THREE from 'three';
import {
  DATA_WIDTH, FLAG_COVERS, FLAG_HOUSE, FLAG_LARVA, FLAG_PAD, FLAG_PAD_2, FLAG_SELF_LIT, MODEL_SCALE, PADS_IN, PADS_OUT, Turn, type OriginalModel,
} from './original/OriginalModel';
import { SURROUNDINGS_GLSL, surroundings } from './Surroundings';

/**
 * Draws every model on the battlefield. All figures of one model are one draw call for the solid parts, one for the
 * see-through and one for the glowing parts, and one for the shadow, however many figures there are.
 */

/** One model standing somewhere. */
export class Figure {
  visible = true;
  /** World place without the model's own scale. */
  readonly place = new THREE.Matrix4();
  frame = 0;
  nextFrame = 0;
  /** Between the two frames, 0 to 1. */
  blend = 0;
  /** Turn of the turret and of a second one against the hull, radians, as seen in the world. */
  turret = 0;
  turret2 = 0;
  /** How far the two small pads of a refinery are out, 0 to 1. */
  readonly pads: [number, number] = [0, 0];
  hasLarva = false;
  readonly house = new THREE.Color(1, 1, 1);
  /** Below 1 the figure is cloaked or a hologram: see-through, without a shadow. */
  opacity = 1;
  /** Below 1 it is see-through and nothing else: the plan of a building, without the glitter of a cloak. */
  isPlan = false;
  readonly glow = new THREE.Color(0, 0, 0);
  /** 1 as painted, 0 charred. */
  paint = 1;
  /** Drawn though it is not on the ground, so nothing of the shroud falls on it. */
  aboveShroud = false;
  /** How much the edges shine in the colour of the side by day from afar: for units on rock, which is dark on most maps. At night they do anyhow. */
  edge = 0;

  constructor(public model: OriginalModel) {}
}

/** World units to the eye between which the edges of units on rock begin to shine by day. */
const AFAR = [60, 120] as const;
/** Of the light's tint the paint of a house loses so much, and the edges are so much in its colour. */
const TRUE_PAINT = '0.8', RIM_PAINT = '0.5';

const FLOATS = 28;
const PLACES = ['place0', 'place1', 'place2', 'time', 'house', 'paint', 'extra'];

const attributes = /* glsl */ `
  attribute vec4 part;
  attribute vec4 place0, place1, place2;
  attribute vec4 time;
  attribute vec4 house;
  attribute vec4 paint;
  attribute vec4 extra; // second turret, larva, edge
  uniform sampler2D movement;
  uniform int partCount, texels;
  #ifdef SHAPES
  uniform highp isampler2D shapes;
  #endif

  ivec2 spot(int index) { return ivec2(index % ${DATA_WIDTH}, index / ${DATA_WIDTH}); }

  #ifdef SHAPES
  vec3 unpack(int bits) {
    ivec3 five = (ivec3(bits) >> ivec3(0, 5, 10)) & 31;
    return vec3(five & 15) * (1.0 - 2.0 * vec3(greaterThan(five, ivec3(15))));
  }
  #endif

  void turned(float angle, vec3 pivot, inout vec3 p, inout vec3 n) {
    float c = cos(angle), s = -sin(angle);
    mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
    p = pivot + turn * (p - pivot);
    n = turn * n;
  }

  void pose(int frame, out vec3 p, out vec3 n, out vec4 picture, out float shown) {
    int base = (frame * partCount + int(part.x)) * texels;
    vec4 row0 = texelFetch(movement, spot(base), 0), row1 = texelFetch(movement, spot(base + 1), 0), row2 = texelFetch(movement, spot(base + 2), 0);
    vec4 form = texelFetch(movement, spot(base + 3), 0);
    picture = texelFetch(movement, spot(base + 4), 0);
    vec3 q = position, m = normal;
    #ifdef SHAPES
    if (form.x >= 0.0 && form.w > 0.0) {
      ivec4 a = texelFetch(shapes, spot(int(form.x) + int(part.z)), 0), b = texelFetch(shapes, spot(int(form.y) + int(part.z)), 0);
      q = mix(vec3(a.xyz), vec3(b.xyz), form.z) * (form.w - 1.0);
      m = mix(unpack(a.w), unpack(b.w), form.z);
    }
    #endif
    shown = form.w;
    p = vec3(dot(row0, vec4(q, 1.0)), dot(row1, vec4(q, 1.0)), dot(row2, vec4(q, 1.0)));
    n = vec3(dot(row0.xyz, m), dot(row1.xyz, m), dot(row2.xyz, m));
    int turn = int(picture.w);
    if (turn == ${Turn.None}) return;
    vec3 pivot = texelFetch(movement, spot(base + 5), 0).xyz;
    if (turn == ${Turn.First}) turned(time.w, pivot, p, n);
    else if (turn == ${Turn.Second}) turned(extra.x, pivot, p, n);
    else {
      turned(extra.x - time.w, pivot, p, n);
      turned(time.w, texelFetch(movement, spot(base + 6), 0).xyz, p, n);
    }
  }

  bool stand(out vec3 world, out vec3 worldNormal, out vec4 picture) {
    int flags = int(part.w);
    if ((flags & ${FLAG_LARVA}) != 0 && extra.y < 0.5) return false;
    vec3 when = time.xyz;
    if ((flags & ${FLAG_PAD | FLAG_PAD_2}) != 0) {
      float at = (flags & ${FLAG_PAD}) != 0 ? time.w : extra.x;
      when = vec3(floor(at), min(floor(at) + 1.0, ${PADS_OUT}.0), fract(at));
    }
    vec3 p, n; float shown;
    pose(int(when.x), p, n, picture, shown);
    if (shown <= 0.0) return false;
    if (when.z > 0.0) {
      vec3 p2, n2; vec4 later; float shown2;
      pose(int(when.y), p2, n2, later, shown2);
      if (shown2 > 0.0) { p = mix(p, p2, when.z); n = mix(n, n2, when.z); }
    }
    world = vec3(dot(place0, vec4(p, 1.0)), dot(place1, vec4(p, 1.0)), dot(place2, vec4(p, 1.0)));
    worldNormal = vec3(dot(place0.xyz, n), dot(place1.xyz, n), dot(place2.xyz, n));
    return true;
  }
`;

const vertexShader = /* glsl */ `
  ${attributes}
  uniform float paintGlow;
  varying vec3 vWorld, vNormal, vPicture;
  varying vec4 vHouse, vPaint;
  varying float vEdge;
  flat varying int vFlags;

  void main() {
    vec4 picture;
    if (!stand(vWorld, vNormal, picture)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vPicture = vec3(uv + picture.yz, picture.x >= 0.0 ? picture.x : part.y);
    vHouse = house;
    vPaint = paint;
    vEdge = max(paintGlow, extra.z * smoothstep(${AFAR[0]}.0, ${AFAR[1]}.0, distance(cameraPosition, vWorld)));
    vFlags = int(part.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  #ifdef GHOST
  uniform sampler2DArray cloak;
  uniform float shimmer;
  #endif
  varying vec3 vWorld, vNormal, vPicture;
  varying vec4 vHouse, vPaint;
  varying float vEdge;
  flat varying int vFlags;
  uniform float outline, paintGlow;

  void main() {
    vec4 color = texture(pictures, vPicture);
    vec3 housePaint = vec3(0.0);
    if ((vFlags & ${FLAG_HOUSE}) != 0) { housePaint = vHouse.rgb * max(color.a * 2.0 - 1.004, 0.0); color.a = min(color.a * 2.0, 1.0); }
    #if BLEND == 0
      if (color.a < 0.5) discard;
    #endif
    float visible = vPaint.w < 0.0 ? 1.0 : seen(vWorld);
    vec3 normal = normalize(vNormal);
    if ((vFlags & ${FLAG_SELF_LIT}) == 0) {
      float angle = max(dot(normal, sunDirection), 0.0);
      float lit = angle > 0.0 ? angle * sunlit(vWorld, normal) : 0.0;
      // The original has ambient and sun only. Two quiet additions give the flat walls some shape: what the sunny
      // ground throws back from below, and a dull shine of the sun.
      vec3 shade = ambient * (0.87 + 0.3 * normal.y) + groundSun * vec3(0.17, 0.12, 0.09) * clamp(0.5 - 0.6 * normal.y, 0.0, 1.0);
      vec3 toViewer = normalize(cameraPosition - vWorld);
      vec3 halfway = normalize(sunDirection + toViewer);
      float gloss = lit > 0.0 ? 0.4 * pow(max(dot(normal, halfway), 0.0), 24.0) * lit / max(angle, 0.05) : 0.0;
      // No card of 2001 lit a picture brighter than it was painted, in any of the three colours. On moonlit maps shade and sun
      // together hold 1.4 times the full blue: without this limit grey steel and the mint of the Ordos turn blue.
      vec3 day = min(shade + sun * lit, vec3(1.0)) + sun * gloss;
      vec3 light = lightUp(abs(vPaint.w) * day, vWorld, normal);
      // Whose it is must be seen under a blue moon and a red sun too: the paint of the house takes the strength of the light and
      // hardly its tint, and on dark maps it shines a little by itself.
      float even = dot(light, vec3(1.0 / 3.0));
      color.rgb = color.rgb * light + housePaint * mix(light, vec3(even + (1.0 - even) * paintGlow), ${TRUE_PAINT});
      float turned = 1.0 - abs(dot(normal, toViewer)), rim = turned * turned;
      color.rgb += (outline * (0.06 + 0.5 * rim) + vEdge * (0.1 + 0.6 * rim)) * mix(vec3(1.0), vHouse.rgb, min(${RIM_PAINT} + paintGlow, 1.0));
    } else color.rgb += housePaint;
    #if BLEND == 0
      color.rgb += vPaint.rgb;
    #endif
    #ifdef GHOST
      // The original lays wandering bright cells over what is cloaked
      vec3 facing = normalize((viewMatrix * vec4(normal, 0.0)).xyz);
      vec3 cells = texture(cloak, vec3(facing.xy * 0.8 + vWorld.xz * 0.11 + shimmer * 0.13, mod(floor(shimmer * 9.0), 8.0))).rgb;
      float rim = 1.0 - abs(facing.z);
      bool isPlan = vHouse.a > 1.0;
      float solid = isPlan ? vHouse.a - 1.0 : vHouse.a;
      // What fades away takes its glitter with it
      float glitter = min(solid * 4.0, 1.0);
      gl_FragColor = vec4((color.rgb * solid + ((isPlan ? vec3(0.1) : cells * 0.4) + sun * rim * 0.2) * glitter) * visible, solid * 0.8);
    #elif BLEND == 2
      gl_FragColor = vec4(color.rgb, (vFlags & ${FLAG_COVERS}) != 0 ? color.a : 0.0) * vHouse.a * visible;
    #elif BLEND == 1
      gl_FragColor = vec4(color.rgb * visible, color.a * vHouse.a);
    #else
      gl_FragColor = vec4(color.rgb * visible, 1.0);
    #endif
  }
`;

const shadowVertexShader = /* glsl */ `
  ${attributes}
  varying vec3 vPicture;
  flat varying int vFlags;
  void main() {
    vec3 world, n; vec4 picture;
    if (!stand(world, n, picture)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vPicture = vec3(uv, picture.x >= 0.0 ? picture.x : part.y);
    vFlags = int(part.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const shadowFragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  uniform sampler2DArray pictures;
  varying vec3 vPicture;
  flat varying int vFlags;
  void main() {
    if (texture(pictures, vPicture).a < ((vFlags & ${FLAG_HOUSE}) != 0 ? 0.25 : 0.5)) discard;
    gl_FragColor = vec4(1.0);
  }
`;

const noShapes = new THREE.DataTexture(new Int16Array(4), 1, 1, THREE.RGBAIntegerFormat, THREE.ShortType);
noShapes.internalFormat = 'RGBA16I';
noShapes.needsUpdate = true;

/** The pictures of the cloak, for all models. */
const cloak = { cloak: { value: null as THREE.Texture | null }, shimmer: { value: 0 } };
export function setCloak(pictures: THREE.Texture): void { cloak.cloak.value = pictures; }

const padFrame = (out: number): number => PADS_IN + (PADS_OUT - PADS_IN) * out;

/** The numbers of the figures that are drawn together, on their way to the graphics card. */
class Roll {
  readonly geometries: THREE.InstancedBufferGeometry[];
  count = 0;
  private buffer!: THREE.InstancedInterleavedBuffer;
  private capacity = 0;

  constructor(model: OriginalModel, geometries: number) {
    const from = model.geometry;
    this.geometries = Array.from({ length: geometries }, () => {
      const geometry = new THREE.InstancedBufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'part']) geometry.setAttribute(name, from.getAttribute(name));
      geometry.setIndex(from.getIndex());
      return geometry;
    });
    this.reserve(8);
  }

  reserve(count: number): void {
    if (count <= this.capacity) return;
    this.capacity = Math.ceil(count * 1.5);
    this.buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(this.capacity * FLOATS), FLOATS);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (const geometry of this.geometries) {
      // A new buffer needs new vertex array objects.
      geometry.dispose();
      PLACES.forEach((name, index) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, index * 4)));
    }
  }

  add(figure: Figure, e: number[]): void {
    const out = this.buffer.array as Float32Array;
    const at = this.count++ * FLOATS;
    for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) out[at + row * 4 + column] = e[column * 4 + row];
    out[at + 12] = figure.frame;
    out[at + 13] = figure.nextFrame;
    out[at + 14] = figure.blend;
    const { hasPads } = figure.model;
    out[at + 15] = hasPads ? padFrame(figure.pads[0]) : figure.turret;
    out[at + 24] = hasPads ? padFrame(figure.pads[1]) : figure.turret2;
    out[at + 25] = figure.hasLarva ? 1 : 0;
    out[at + 26] = figure.edge;
    out[at + 16] = figure.house.r;
    out[at + 17] = figure.house.g;
    out[at + 18] = figure.house.b;
    out[at + 19] = figure.isPlan ? figure.opacity + 1 : figure.opacity;
    out[at + 20] = figure.glow.r;
    out[at + 21] = figure.glow.g;
    out[at + 22] = figure.glow.b;
    out[at + 23] = figure.aboveShroud ? -figure.paint : figure.paint;
  }

  send(): void {
    for (const geometry of this.geometries) geometry.instanceCount = this.count;
    if (!this.count) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * FLOATS);
    this.buffer.needsUpdate = true;
  }
}

/** How a model is drawn: its solid, see-through and glowing parts, the whole when it is cloaked, and its shadow. */
function materialsOf(own: Record<string, THREE.IUniform>, hasShapes: boolean): { shown: THREE.ShaderMaterial[]; ghost: THREE.ShaderMaterial; shadow: THREE.ShaderMaterial } {
  const defines: Record<string, unknown> = hasShapes ? { SHAPES: 1 } : {};
  return {
    shown: [0, 1, 2].map(blend => new THREE.ShaderMaterial({
      uniforms: { ...surroundings, ...own }, vertexShader, fragmentShader, defines: { ...defines, BLEND: blend },
      transparent: blend > 0, depthWrite: blend === 0,
      ...(blend === 2 ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } : {}),
    })),
    ghost: new THREE.ShaderMaterial({
      uniforms: { ...surroundings, ...own, ...cloak }, vertexShader, fragmentShader, defines: { ...defines, BLEND: 0, GHOST: 1 },
      transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
    shadow: new THREE.ShaderMaterial({ uniforms: own, vertexShader: shadowVertexShader, fragmentShader: shadowFragmentShader, defines, side: THREE.DoubleSide, colorWrite: false }),
  };
}

class Troupe {
  readonly figures: Figure[] = [];
  readonly meshes: THREE.Mesh[] = [];
  readonly shadow: THREE.Mesh;
  private readonly roll: Roll;
  private readonly ghosts: Roll;

  constructor(readonly model: OriginalModel) {
    const own = {
      movement: { value: model.movement }, shapes: { value: model.shapes ?? noShapes }, pictures: model.pictures, partCount: { value: model.partCount }, texels: { value: model.texels },
    };
    const { shown, ghost: ghostMaterial, shadow: shadowMaterial } = materialsOf(own, !!model.shapes);
    this.roll = new Roll(model, 2);
    this.ghosts = new Roll(model, 1);
    const [geometry, shadowGeometry] = this.roll.geometries, [ghostGeometry] = this.ghosts.geometries;
    shadowGeometry.setDrawRange(0, model.shadowCount);
    ghostGeometry.setDrawRange(0, model.ranges.solid.count);

    const materials: THREE.ShaderMaterial[] = [];
    (['solid', 'clear', 'glow'] as const).forEach((kind, blend) => {
      const { start, count } = model.ranges[kind];
      if (!count) return;
      geometry.addGroup(start, count, materials.length);
      materials.push(shown[blend]);
    });
    const mesh = new THREE.Mesh(geometry, materials);
    const ghost = new THREE.Mesh(ghostGeometry, ghostMaterial);
    this.shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    for (const each of [mesh, ghost, this.shadow]) {
      each.frustumCulled = false;
      each.matrixAutoUpdate = false;
      each.raycast = () => {};
    }
    mesh.renderOrder = 2;
    ghost.renderOrder = 3;
    this.meshes.push(mesh, ghost);
  }

  write(frustum: THREE.Frustum | null): void {
    const { box, shadowCount } = this.model;
    const { roll, ghosts } = this;
    roll.reserve(this.figures.length);
    roll.count = ghosts.count = 0;
    for (const figure of this.figures) {
      if (!figure.visible || figure.opacity <= 0) continue;
      const e = matrix.copy(figure.place).elements;
      for (let i = 0; i < 11; i++) e[i] *= i < 8 ? MODEL_SCALE : -MODEL_SCALE;
      if (frustum) {
        box.getCenter(sphere.center).applyMatrix4(matrix);
        // Long shadows reach into the picture from outside.
        sphere.radius = (box.min.distanceTo(box.max) * 0.5 * MODEL_SCALE + 1) * 2;
        if (!frustum.intersectsSphere(sphere)) continue;
      }
      if (figure.opacity < 1) {
        ghosts.reserve(this.figures.length);
        ghosts.add(figure, matrix.elements);
      } else roll.add(figure, matrix.elements);
    }
    roll.send();
    ghosts.send();
    this.meshes[0].visible = roll.count > 0;
    this.meshes[1].visible = ghosts.count > 0;
    this.shadow.visible = roll.count > 0 && shadowCount > 0;
  }
}

const matrix = new THREE.Matrix4();
const sphere = new THREE.Sphere();

export class Stage {
  readonly root = new THREE.Group();
  /** What throws shadows, drawn from the sun. */
  readonly shadows = new THREE.Scene();
  private readonly troupes = new Map<OriginalModel, Troupe>();
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();

  constructor() {
    this.root.name = 'stage';
    this.root.matrixAutoUpdate = false;
    // Every place is in the numbers of the figures; three.js need not look through the meshes for each picture.
    this.root.updateMatrixWorld = () => {};
    this.shadows.matrixWorldAutoUpdate = false;
  }

  add(figure: Figure): void { this.troupeOf(figure.model).figures.push(figure); }

  /** Makes everything ready for a model before its first figure comes, so that the game does not halt then. */
  prepareModel(model: OriginalModel): void { this.troupeOf(model); }

  private troupeOf(model: OriginalModel): Troupe {
    let troupe = this.troupes.get(model);
    if (!troupe) {
      troupe = new Troupe(model);
      this.troupes.set(model, troupe);
      this.root.add(...troupe.meshes);
      this.shadows.add(troupe.shadow);
    }
    return troupe;
  }

  remove(figure: Figure): void {
    const list = this.troupes.get(figure.model)?.figures;
    const at = list?.indexOf(figure) ?? -1;
    if (!list || at < 0) return;
    list[at] = list[list.length - 1];
    list.pop();
  }

  /** The figure becomes another model, e.g. a damaged building. */
  recast(figure: Figure, model: OriginalModel): void {
    if (figure.model === model) return;
    this.remove(figure);
    figure.model = model;
    this.add(figure);
  }

  /** Writes what the cameras see. Without a camera everything is written. */
  prepare(camera: THREE.Camera | null): void {
    cloak.shimmer.value = performance.now() / 1000 % 1000;
    if (camera) this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const troupe of this.troupes.values()) troupe.write(camera ? this.frustum : null);
  }

  /** Something of every kind that a model can be, drawn no times: so that all shaders are ready when such a model comes. */
  addSamples(): { samples: THREE.Group; shadowSamples: THREE.Group } {
    const samples = new THREE.Group(), shadowSamples = new THREE.Group();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    geometry.instanceCount = 0;
    const nothing = { movement: { value: null }, shapes: { value: noShapes }, pictures: { value: null }, partCount: { value: 1 }, texels: { value: 6 } };
    for (const hasShapes of [false, true]) {
      const { shown, ghost, shadow } = materialsOf(nothing, hasShapes);
      for (const material of [...shown, ghost, shadow]) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        (material === shadow ? shadowSamples : samples).add(mesh);
      }
    }
    this.root.add(samples);
    this.shadows.add(shadowSamples);
    return { samples, shadowSamples };
  }
}

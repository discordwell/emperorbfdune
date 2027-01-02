import * as THREE from 'three';
import {
  DATA_WIDTH, FLAG_COVERS, FLAG_GLOWS, FLAG_HOUSE, FLAG_LARVA, FLAG_PAD, FLAG_PAD_2, FLAG_SELF_LIT, MODEL_SCALE, PADS_IN, PADS_OUT, rangeIn, Turn, type Form, type OriginalModel, type Range,
} from './original/OriginalModel';
import { later } from '../utils/Later';
import { isOriginal, lookNow, type Look } from './Look';
import { COARSE, COARSER, coarsen } from './original/Coarse';
import { FLAG_SLANT, type CornerLists } from './original/Finer';
import { LARGER_GLSL, LARGER_VERTEX_GLSL, noLarger } from './original/Larger';
import type { Performer } from './Performer';
import { Seen, Sight } from './Sight';
import { DEEPEST, SURROUNDINGS_GLSL, surroundings, TALLEST } from './Surroundings';

/**
 * Draws every model on the battlefield. All figures of one model are one draw call for the solid parts, one for the
 * see-through and one for the glowing parts, and one for the shadow, however many figures there are.
 *
 * The graphics card moves what moves. After each step of the rules a row is written for each figure in sight (ROW): where it was
 * and is, where its movement is. For each picture the card first works out where every part of every figure is between the two
 * steps (`poseVertexShader`), once for each part and not for each corner, and both the picture and the shadow read that.
 */

/** One model standing somewhere. */
export class Figure {
  visible = true;
  /** What is below is read for each picture. If not, then only after a step of the rules (`Stage.touch`): of thousands of units nothing is done between two steps. */
  isLive = true;
  /** The number of its way in `Stage.ways`, for a figure that goes from one step to the next, or -1: it stands at `place`. */
  way = -1;
  /** Plays its movement, if it is not live. Else `frame`, `nextFrame` and `blend` say what is shown. */
  performer: Performer | null = null;
  /** It falls or flies apart, and is seen farther from its place than while it stood. */
  isFalling = false;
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

  /** Of the stage on which it stands, and the moment for which `place` was found. */
  stage: Stage | null = null;
  /** Its place in the list of its troupe, or -1: it is not drawn. */
  slot = -1;
  private settled = -1;

  constructor(public model: OriginalModel) {}

  /** The card alone knows where a figure is that is not live. This finds its place and its frame for the page too, for the few of whom it is asked: a lamp, smoke, the mouse. */
  settle(): void {
    const { stage } = this;
    if (this.isLive || !stage || this.settled === stage.moment) return;
    this.settled = stage.moment;
    this.performer?.show(stage.alpha);
    if (this.way >= 0) stage.stand(this);
  }
}

/** World units to the eye between which the edges of units on rock begin to shine by day. */
const AFAR = [60, 120] as const;
/** Of the light's tint the paint of a house loses so much, and the edges are so much in its colour. */
const TRUE_PAINT = '0.8', RIM_PAINT = '0.5';

/**
 * A row, what the card is told of a figure. For one on its way: where it was (x, y, z, turn) and is, and which way is up; for one that
 * stands, three rows of its matrix. Then its movement: first frame, length (if it goes round and round -1 minus that), frames since it
 * began, frames in a step; its two turrets, each before and now, or the pads; house and opacity; glow and paint; edge, larva, and
 * whether it is on its way.
 */
const ROW = 32, TEXELS = ROW / 4, ROWS_WIDE = 1024, ROWS_IN_LINE = ROWS_WIDE / TEXELS;
/** Floats of a way: the first eleven of the row, one free, and the turrets. */
export const WAY = 16;
/** Of each part of each figure: three rows of its matrix in the world, and its looks, two by two points of this many. */
const POSES_WIDE = 2048, POSES_IN_LINE = POSES_WIDE / 2;

const reading = /* glsl */ `
  uniform highp sampler2D rows;
  uniform int firstRow, firstPart, partCount;
  vec4 told(int n) {
    int row = firstRow + gl_InstanceID;
    return texelFetch(rows, ivec2((row % ${ROWS_IN_LINE}) * ${TEXELS} + n, row / ${ROWS_IN_LINE}), 0);
  }
`;

/** One point for each part of each figure, two by two texels large. */
const poseVertexShader = /* glsl */ `
  ${reading}
  uniform highp sampler2D movement;
  uniform int texels, frameCount, lines;
  uniform float alpha;
  flat varying uvec4 row0, row1, row2, looks;

  vec4 moved(int index) { return texelFetch(movement, ivec2(index % ${DATA_WIDTH}, index / ${DATA_WIDTH}), 0); }

  void turned(float angle, vec3 pivot, inout mat3 m, inout vec3 at) {
    float c = cos(angle), s = -sin(angle);
    mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
    at = pivot + turn * (at - pivot);
    m = turn * m;
  }

  void pose(int frame, float turret, float turret2, out mat3 m, out vec3 at, out vec4 form, out vec4 picture) {
    int base = (frame * partCount + gl_VertexID) * texels;
    vec4 a = moved(base), b = moved(base + 1), c = moved(base + 2);
    form = moved(base + 3);
    picture = moved(base + 4);
    m = transpose(mat3(a.xyz, b.xyz, c.xyz));
    at = vec3(a.w, b.w, c.w);
    int turn = int(picture.w);
    if (turn == ${Turn.None}) return;
    vec3 pivot = moved(base + 5).xyz;
    if (turn == ${Turn.First}) turned(turret, pivot, m, at);
    else if (turn == ${Turn.Second}) turned(turret2, pivot, m, at);
    else {
      turned(turret2 - turret, pivot, m, at);
      turned(turret, moved(base + 6).xyz, m, at);
    }
  }

  /** From the model's own room into the world. */
  void stand(out mat3 m, out vec3 at) {
    vec4 a = told(0), b = told(1), c = told(2);
    if (told(7).z < 0.5) { m = transpose(mat3(a.xyz, b.xyz, c.xyz)); at = vec3(a.w, b.w, c.w); }
    else {
      at = mix(a.xyz, b.xyz, alpha);
      float turn = mix(a.w, b.w, alpha) * 0.5, sy = sin(turn), cy = cos(turn);
      vec4 lean = normalize(vec4(c.z, 0.0, -c.x, 1.0 + c.y));
      vec4 q = vec4(lean.x * cy - lean.z * sy, lean.w * sy, lean.z * cy + lean.x * sy, lean.w * cy);
      vec3 q2 = q.xyz + q.xyz, xx = q.x * q2, yy = q.y * q2, zz = q.z * q2, ww = q.w * q2;
      m = mat3(1.0 - yy.y - zz.z, xx.y + ww.z, xx.z - ww.y, xx.y - ww.z, 1.0 - xx.x - zz.z, yy.z + ww.x, xx.z + ww.y, yy.z - ww.x, 1.0 - xx.x - yy.y);
    }
    m[0] *= ${MODEL_SCALE}; m[1] *= ${MODEL_SCALE}; m[2] *= -${MODEL_SCALE};
  }

  void main() {
    int part = firstPart + gl_InstanceID * partCount + gl_VertexID;
    gl_Position = vec4(float((part % ${POSES_IN_LINE}) * 2 + 1) / ${POSES_IN_LINE}.0 - 1.0, float((part / ${POSES_IN_LINE}) * 2 + 1) / float(lines) - 1.0, 0.0, 1.0);
    gl_PointSize = 2.0;
    row0 = row1 = row2 = looks = uvec4(0u);

    vec4 clip = told(3), gun = told(4);
    float turret = mix(gun.x, gun.y, alpha), turret2 = mix(gun.z, gun.w, alpha);
    // Which two frames, and how far from the one to the other: as Performer.show has it
    bool isRound = clip.y < 0.0;
    float size = isRound ? -1.0 - clip.y : clip.y, time = clip.z + clip.w * alpha;
    if (time < 0.0 || time >= size) time = isRound ? mod(time, size) : clamp(time, 0.0, size);
    int frame = min(int(clip.x) + int(time), frameCount - 1), next = min(frame + 1, min(frameCount - 1, int(clip.x + size)));
    float share = fract(time);
    int flags = int(moved(gl_VertexID * texels + 5).w);
    if ((flags & ${FLAG_LARVA}) != 0 && told(7).y < 0.5) return;
    if ((flags & ${FLAG_PAD | FLAG_PAD_2}) != 0) {
      float at = (flags & ${FLAG_PAD}) != 0 ? turret : turret2;
      frame = int(at); next = min(frame + 1, ${PADS_OUT}); share = fract(at);
    }

    mat3 m, m2; vec3 at, at2; vec4 form, form2, picture, later;
    pose(frame, turret, turret2, m, at, form, picture);
    if (form.w <= 0.0) return;
    ivec2 shape = ivec2(form.xy);
    float way = form.z;
    if (share > 0.0) {
      pose(next, turret, turret2, m2, at2, form2, later);
      if (form2.w > 0.0) {
        m = m * (1.0 - share) + m2 * share;
        at = mix(at, at2, share);
        // Two frames side by side lie between the same two shapes, or where one such pair ends and the next begins
        ivec2 shape2 = ivec2(form2.xy);
        bool isExact = shape.x == shape.y || way == 0.0, isExact2 = shape2.x == shape2.y || form2.z == 0.0;
        if (shape == shape2) way = mix(way, form2.z, share);
        else if (isExact && shape2.x == shape.x) { shape = shape2; way = form2.z * share; }
        else if (isExact && isExact2) { shape.y = shape2.x; way = share; }
        else if (isExact2 && shape2.x == shape.y) way = mix(way, 1.0, share);
        else if (share >= 0.5) { shape = shape2; way = form2.z; }
      }
    }
    mat3 world; vec3 place;
    stand(world, place);
    at = world * at + place;
    m = world * m;
    row0 = floatBitsToUint(vec4(m[0][0], m[1][0], m[2][0], at.x));
    row1 = floatBitsToUint(vec4(m[0][1], m[1][1], m[2][1], at.y));
    row2 = floatBitsToUint(vec4(m[0][2], m[1][2], m[2][2], at.z));
    uint steps = uint(clamp(way, 0.0, 1.0) * 4095.0 + 0.5);
    looks = uvec4(uint(picture.x + 1.0) | 1u << 12, packSnorm2x16(picture.yz), 0u, 0u);
    if (form.x >= 0.0) {
      // The size of the numbers of a shape is a half, a fourth, an eighth ...: how many halves
      looks.x |= 1u << 13 | uint(round(-log2(form.w - 1.0))) << 14;
      looks.zw = uvec2(shape) | uvec2(steps, 0u) << 20;
    }
  }
`;

const poseFragmentShader = /* glsl */ `
  flat varying uvec4 row0, row1, row2, looks;
  layout(location = 0) out highp uvec4 pose;
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy) & 1;
    pose = at.y == 0 ? (at.x == 0 ? row0 : row1) : (at.x == 0 ? row2 : looks);
  }
`;

const attributes = /* glsl */ `
  attribute vec4 part; // its number, the layer of its picture, the number of the corner in the shapes, flags
  ${reading}
  uniform highp usampler2D poses;
  uniform highp isampler2D shapes;

  ivec4 shaped(int index) { return texelFetch(shapes, ivec2(index % ${DATA_WIDTH}, index / ${DATA_WIDTH}), 0); }

  vec3 unpack(int bits) {
    // The round places have finer directions (packDirection in original/RoundBody.ts)
    if (bits < 0) {
      vec2 fold = vec2(float(bits & 127) / 63.5, float((bits >> 7) & 255) / 127.5) - 1.0;
      vec3 way = vec3(fold, 1.0 - abs(fold.x) - abs(fold.y));
      if (way.z < 0.0) way.xy = (1.0 - abs(way.yx)) * vec2(way.x < 0.0 ? -1.0 : 1.0, way.y < 0.0 ? -1.0 : 1.0);
      return normalize(way);
    }
    ivec3 five = (ivec3(bits) >> ivec3(0, 5, 10)) & 31;
    return vec3(five & 15) * (1.0 - 2.0 * vec3(greaterThan(five, ivec3(15))));
  }

  /** picture: how far it is moved on the corner, and its layer. */
  bool stand(out vec3 world, out vec3 worldNormal, out vec3 picture) {
    int index = firstPart + gl_InstanceID * partCount + int(part.x);
    ivec2 at = ivec2(index % ${POSES_IN_LINE}, index / ${POSES_IN_LINE}) * 2;
    uvec4 looks = texelFetch(poses, at + 1, 0);
    if ((looks.x & 4096u) == 0u) return false;
    vec3 q = position, m = normal;
    if ((looks.x & 8192u) != 0u) {
      ivec4 a = shaped(int(looks.z & 0xfffffu) + int(part.z)), b = shaped(int(looks.w) + int(part.z));
      float way = float(looks.z >> 20) / 4095.0;
      q = mix(vec3(a.xyz), vec3(b.xyz), way) * exp2(-float(looks.x >> 14));
      #ifndef SHADOW
      m = mix(unpack(a.w), unpack(b.w), way);
      #endif
    }
    vec4 row0 = uintBitsToFloat(texelFetch(poses, at, 0)), row1 = uintBitsToFloat(texelFetch(poses, at + ivec2(1, 0), 0)), row2 = uintBitsToFloat(texelFetch(poses, at + ivec2(0, 1), 0));
    world = vec3(dot(row0, vec4(q, 1.0)), dot(row1, vec4(q, 1.0)), dot(row2, vec4(q, 1.0)));
    worldNormal = vec3(dot(row0.xyz, m), dot(row1.xyz, m), dot(row2.xyz, m));
    int layer = int(looks.x & 4095u) - 1;
    picture = vec3(unpackSnorm2x16(looks.y), layer >= 0 ? float(layer) : part.y);
    return true;
  }
`;

const vertexShader = /* glsl */ `
  ${attributes}
  uniform float paintGlow, better, alpha;
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec4 vHouse, vPaint;
  varying float vEdge, vHigh;
  flat varying int vFlags;
  ${LARGER_VERTEX_GLSL}

  void main() {
    vec3 picture;
    if (!stand(vWorld, vNormal, picture)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vPicture = vec3(uv + picture.xy, picture.z);
    findLarger(picture.z);
    vHouse = told(5);
    vPaint = told(6);
    vec4 more = told(7);
    vEdge = max(paintGlow, more.x * smoothstep(${AFAR[0]}.0, ${AFAR[1]}.0, distance(cameraPosition, vWorld)));
    // Over the place where it stands
    vHigh = better < 0.5 ? 0.0 : vWorld.y - (more.z < 0.5 ? told(1).w : mix(told(0).y, told(1).y, alpha));
    vFlags = int(part.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  ${LARGER_GLSL}
  #ifdef GHOST
  uniform sampler2DArray cloak;
  uniform float shimmer;
  #endif
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec4 vHouse, vPaint;
  varying float vEdge, vHigh;
  flat varying int vFlags;
  // Of this model: how much its metal and its paint shine, how much of the shade at the feet of walls falls on it, and the light of its lamps by night
  uniform float outline, paintGlow, polish, nooks, lampWarmth;
  uniform vec3 lampTint;

  /** How much of the point is not a hole: an edge as wide as a point of the screen, for its samples. The small copies of a fence are thinner than the fence. */
  float covered(float solid) {
    vec2 across = dFdx(vPicture.xy), down = dFdy(vPicture.xy);
    float smaller = log2(max(sqrt(min(dot(across, across), dot(down, down))) * float(textureSize(pictures, 0).x), 1.0));
    return clamp((solid * (1.0 + 0.25 * smaller) - 0.5) / max(fwidth(solid), 0.002) + 0.5, 0.0, 1.0);
  }

  /**
   * What a place is made of: how much bare metal (x), and how much paint with a gloss on it (y). No file says so, but its makers painted
   * it: grey and not dark is metal, a colour is paint, and the browns and yellows of stone, cloth and rust are neither. It is asked of
   * the picture eight points wide, so that the strokes of the brush do not count, and never of its brightness alone.
   */
  vec2 stuff() {
    vec4 around = texture(pictures, vPicture, 3.0);
    float house = (vFlags & ${FLAG_HOUSE}) != 0 ? clamp(around.a * 2.0 - 1.004, 0.0, 1.0) : 0.0;
    vec3 tone = around.rgb / max(1.0 - house, 0.1);
    float most = max(tone.r, max(tone.g, tone.b)), strength = (most - min(tone.r, min(tone.g, tone.b))) / max(most, 0.02);
    float warmth = (tone.r - tone.b) / max(most, 0.02);
    float metal = (1.0 - smoothstep(0.15, 0.3, strength)) * (1.0 - smoothstep(0.06, 0.2, warmth)) * smoothstep(0.1, 0.3, most);
    float cool = smoothstep(-0.02, 0.08, (max(tone.g, tone.b) - tone.r) / max(most, 0.02));
    return polish * (vec2(metal, smoothstep(0.15, 0.4, strength) * cool) * (1.0 - house) + vec2(0.0, house));
  }

  /** What a smooth surface shows of the sky: paler above the horizon, and the ground below it. */
  vec3 mirrored(vec3 way) {
    vec3 high = ambient * 1.25, low = ambient * 0.9 + sun * 0.55, ground = groundAmbient * 0.35 + groundSun * vec3(0.3, 0.22, 0.17);
    // A flat wall seen from above shows nothing but ground. In the rich look half of that is the pale sky above the horizon, or steel and the green of the Ordos turn brown
    ground = mix(ground, low * 0.8, 0.55 * lookGlow);
    return mix(ground, mix(low, high, smoothstep(0.1, 0.9, way.y)), smoothstep(-0.15, 0.12, way.y));
  }

  void main() {
    vec4 color = pictureAt(pictures, vPicture);
    vec3 housePaint = vec3(0.0);
    if ((vFlags & ${FLAG_HOUSE}) != 0) { housePaint = vHouse.rgb * max(color.a * 2.0 - 1.004, 0.0); color.a = min(color.a * 2.0, 1.0); }
    float cover = 1.0;
    #ifdef HOLES
      if (better < 0.5) { if (color.a < 0.5) discard; }
      else if ((cover = covered(color.a)) < 0.05) discard;
    #endif
    float visible = vPaint.w < 0.0 ? 1.0 : seen(vWorld);
    vec3 normal = normalize(vNormal);
    #if BLEND == 2
      // All that glows shines by itself
      color.rgb = color.rgb * mix(vec3(1.0), lampTint, lampWarmth) + housePaint;
    #else
    if ((vFlags & ${FLAG_SLANT}) != 0) color.rgb += lookEdge * (color.rgb * 0.45 + 0.13);
    if ((vFlags & ${FLAG_SELF_LIT}) == 0) {
      float angle = max(dot(normal, sunDirection), 0.0);
      float lit = angle > 0.0 ? angle * sunlit(vWorld, normal) : 0.0;
      // The original has ambient and sun only. Two quiet additions give the flat walls some shape: what the sunny
      // ground throws back from below, and a dull shine of the sun.
      vec3 shade = ambient * (0.87 + 0.3 * normal.y) + groundSun * vec3(0.17, 0.12, 0.09) * clamp(0.5 - 0.6 * normal.y, 0.0, 1.0);
      float upright = 1.0 - abs(normal.y), near = exp(-max(vHigh, 0.0) * 0.22);
      // Sunny rock and sand throw their own colour back onto walls, most of it low down; and where a wall meets the ground it is dark
      shade += lookBounce * groundSun * mix(groundTone, vec3(dot(groundTone, vec3(1.0 / 3.0))), 0.4) * (0.55 - 0.45 * normal.y) * near * 0.75;
      shade *= 1.0 - lookNooks * 0.5 * upright * exp(-max(vHigh, 0.0) * 1.1) * nooks;
      vec3 toViewer = normalize(cameraPosition - vWorld);
      vec3 halfway = normalize(sunDirection + toViewer);
      float gloss = lit > 0.0 ? 0.4 * pow(max(dot(normal, halfway), 0.0), 24.0) * lit / max(angle, 0.05) : 0.0;
      // No card of 2001 lit a picture brighter than it was painted, in any of the three colours. On moonlit maps shade and sun
      // together hold 1.4 times the full blue: without this limit grey steel and the mint of the Ordos turn blue.
      vec3 day = min(shade + sun * lit, vec3(1.0 + 0.22 * lookSun)) + sun * gloss, coat = vec3(0.0);
      if (better > 0.5) {
        // Metal throws back the sky in its own colour instead of some of the light, paint a little of it in the sky's, the rest is duller
        vec2 made = stuff();
        vec3 sky = mirrored(reflect(-toViewer, normal));
        float open = lit / max(angle, 0.05), shine = max(dot(normal, halfway), 0.0), grazing = pow(1.0 - max(dot(normal, toViewer), 0.0), 4.0);
        day += made.x * (sky * 0.9 - day * 0.55 + sun * open * pow(shine, 40.0) * 0.85) - sun * gloss * (1.0 - made.x) * (1.0 - made.y) * 0.5;
        coat = made.y * (sky * (0.09 + 0.54 * grazing) + sun * open * pow(shine, 70.0) * 0.7);
      }
      vec3 light = lightUp(abs(vPaint.w) * day, vWorld, normal, nooks);
      coat *= abs(vPaint.w) * min(light.g / max(day.g, 0.01), 1.0);
      // Whose it is must be seen under a blue moon and a red sun too: the paint of the house takes the strength of the light and
      // hardly its tint, and on dark maps it shines a little by itself. The moon of the rich look is bluer, so by night it takes none.
      float even = dot(light, vec3(1.0 / 3.0));
      color.rgb = color.rgb * light + housePaint * mix(light, vec3(even + (1.0 - even) * paintGlow), ${TRUE_PAINT} + 0.2 * lampWarmth);
      color.rgb += coat;
      float turned = 1.0 - abs(dot(normal, toViewer)), rim = turned * turned;
      float small = lookRelief * smoothstep(0.7, 1.0, polish < 0.9 && nooks > 0.9 ? 0.0 : 1.0);
      // Towards the sun an edge catches it, so that one finds a unit on ground of its own brightness
      color.rgb += lookEdge * sun * (lit / max(angle, 0.05)) * smoothstep(0.35, 0.95, turned) * (0.35 + 0.65 * angle) * mix(0.42, 0.75, small);
      // Soldiers and small machines are a little brighter than the day, and the paint of their house is clearer
      // Small machines more than men: pale as sand, and lower than their own long shadow
      color.rgb *= 1.0 + (nooks > 0.9 ? 0.3 : 0.24) * small;
      // Dark coats on dark rock: a fine edge in the colour of their house all around them
      if (nooks < 0.9) color.rgb += small * turned * turned * mix(vec3(0.75), vHouse.rgb, 0.65) * 0.42 * max(even, 0.45);
      color.rgb += housePaint * small * 0.22 * max(even, 0.5);
      color.rgb += (outline * (0.06 + 0.5 * rim) + vEdge * (0.1 + 0.6 * rim)) * mix(vec3(1.0), vHouse.rgb, min(${RIM_PAINT} + paintGlow, 1.0));
    } else color.rgb = color.rgb * mix(vec3(1.0), lampTint, lampWarmth) + housePaint;
    #endif
    #if BLEND == 0
      color.rgb = aired(color.rgb, vWorld, 0.5) + vPaint.rgb;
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
      float solid = color.a * vHouse.a;
      bool glows = (vFlags & ${FLAG_GLOWS}) != 0;
      gl_FragColor = glows ? vec4(color.rgb, (vFlags & ${FLAG_COVERS}) != 0 ? color.a : 0.0) * vHouse.a * visible : vec4(color.rgb * visible * solid, solid);
    #else
      gl_FragColor = vec4(color.rgb * visible, cover);
    #endif
  }
`;

const shadowVertexShader = /* glsl */ `
  ${attributes}
  #ifdef HOLES
  varying vec3 vPicture;
  flat varying int vFlags;
  #endif
  void main() {
    vec3 world, n, picture;
    if (!stand(world, n, picture)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    #ifdef HOLES
    vPicture = vec3(uv, picture.z);
    vFlags = int(part.w);
    #endif
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const shadowFragmentShader = /* glsl */ `
  #ifdef HOLES
  precision highp sampler2DArray;
  uniform sampler2DArray pictures;
  varying vec3 vPicture;
  flat varying int vFlags;
  #endif
  void main() {
    #ifdef HOLES
    if (texture(pictures, vPicture).a < ((vFlags & ${FLAG_HOUSE}) != 0 ? 0.25 : 0.5)) discard;
    #endif
    gl_FragColor = vec4(1.0);
  }
`;

/** The same seen from straight above, for Overhead.ts: the highest and the lowest of each spot, whatever comes first. */
const overheadVertexShader = /* glsl */ `
  ${attributes}
  uniform vec4 overhead;
  varying float vHeight;
  #ifdef HOLES
  varying vec3 vPicture;
  flat varying int vFlags;
  #endif
  void main() {
    vec3 world, n, picture;
    if (!stand(world, n, picture)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    #ifdef HOLES
    vPicture = vec3(uv, picture.z);
    vFlags = int(part.w);
    #endif
    vHeight = world.y - overhead.w;
    gl_Position = vec4((world.xz - overhead.xy) * overhead.z * 2.0 - 1.0, 0.0, 1.0);
  }
`;

const overheadFragmentShader = /* glsl */ `
  varying float vHeight;
  #ifdef HOLES
  precision highp sampler2DArray;
  uniform sampler2DArray pictures;
  varying vec3 vPicture;
  flat varying int vFlags;
  #endif
  void main() {
    #ifdef HOLES
    if (texture(pictures, vPicture).a < ((vFlags & ${FLAG_HOUSE}) != 0 ? 0.25 : 0.5)) discard;
    #endif
    gl_FragColor = vec4(max(vec2(${DEEPEST}.0 + vHeight, ${TALLEST}.0 - vHeight), 0.01), 0.0, 1.0);
  }
`;

const noShapes = new THREE.DataTexture(new Int16Array(4), 1, 1, THREE.RGBAIntegerFormat, THREE.ShortType);
noShapes.internalFormat = 'RGBA16I';
noShapes.needsUpdate = true;

/** The pictures of the cloak, for all models. */
const cloak = { cloak: { value: null as THREE.Texture | null }, shimmer: { value: 0 } };
export function setCloak(pictures: THREE.Texture): void { cloak.cloak.value = pictures; }

const padFrame = (out: number): number => PADS_IN + (PADS_OUT - PADS_IN) * out;

/** Side by side on the graphics card: the corners of all models. To draw the next model then takes three numbers and nothing else. */
class Corners {
  readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly sizes = { position: 3, normal: 3, uv: 2, part: 4 } as const;
  private count = 0;
  private indices = 0;

  constructor() {
    // three.js sets everything up for a draw and then draws nothing; `drawing` does
    this.geometry.instanceCount = 0;
    this.reserve(4096, 12288);
  }

  private reserve(corners: number, indices: number): void {
    const { geometry } = this, { index } = geometry;
    if (index && corners <= geometry.getAttribute('position').count && indices <= index.count) return;
    // A new buffer needs new vertex array objects
    geometry.dispose();
    // Mostly only one of the two has become too small, and the other stays as large as it is
    const roomFor = (needed: number, now = 0): number => needed > now ? Math.ceil(needed * 1.5) : now, room = roomFor(corners, index ? geometry.getAttribute('position').count : 0);
    for (const [name, size] of Object.entries(this.sizes)) {
      const array = new Float32Array(room * size), old = geometry.getAttribute(name);
      if (old) array.set(old.array as Float32Array);
      geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
    }
    const array = new Uint32Array(roomFor(indices, index?.count));
    if (index) array.set(index.array as Uint32Array);
    geometry.setIndex(new THREE.BufferAttribute(array, 1));
  }

  /** More triangles between corners that are here already: `first` is where the first corner of their model lies. Those from number `more` on lie elsewhere, from `beyond` on. */
  addTriangles(corners: ArrayLike<number>, first: number, more = Infinity, beyond = 0): Range {
    this.reserve(this.count, this.indices + corners.length);
    const to = this.geometry.getIndex()!, array = to.array as Uint32Array, start = this.indices;
    for (let i = 0; i < corners.length; i++) { const corner = corners[i]; array[start + i] = corner < more ? corner + first : corner - more + beyond; }
    to.addUpdateRange(start, corners.length);
    to.needsUpdate = true;
    this.indices += corners.length;
    return { start, count: corners.length };
  }

  /** Returns where the first of them lies. */
  private addCorners(lists: CornerLists): number {
    const { geometry } = this, first = this.count, corners = lists.part.length / this.sizes.part;
    this.reserve(first + corners, this.indices);
    for (const [name, size] of Object.entries(this.sizes)) {
      const to = geometry.getAttribute(name) as THREE.BufferAttribute;
      (to.array as Float32Array).set(lists[name as keyof CornerLists], first * size);
      to.addUpdateRange(first * size, corners * size);
      to.needsUpdate = true;
    }
    this.count += corners;
    return first;
  }

  /** Returns its first triangle in the common index and its first corner. */
  add({ geometry: { attributes: { position, normal, uv, part } }, plain }: OriginalModel): { start: number; corner: number } {
    const corner = this.addCorners({ position: position.array as Float32Array, normal: normal.array as Float32Array, uv: uv.array as Float32Array, part: part.array as Float32Array });
    return { start: this.addTriangles(plain.index, corner).start, corner };
  }

  /** The same for its finer forms, behind it. */
  addFiner({ geometry, finer, plain }: OriginalModel, corner: number): { round: number; rich: number } {
    const { corners, round, rich } = finer!, more = geometry.getAttribute('part').count, beyond = this.addCorners(corners);
    const startOf = (form: Form): number => this.addTriangles(form.index, corner, more, beyond).start, first = startOf(round === plain ? plain : round);
    return { round: first, rich: rich === round ? first : startOf(rich) };
  }
}

/**
 * Figures of one model whose rows lie one after the other. First those in the picture: near, a little farther (their shadow has the
 * coarse shape), so far that they have it themselves (and their shadow the coarser one), and so far that they have that. Of whom
 * something flashes stand first of the near and last of the far. Then those who only throw a shadow into the picture, then the cloaked ones.
 */
class Roll {
  /** Its first row, and the first of the parts of its figures. */
  row = 0;
  part = 0;
  flashing = 0;
  farther = 0;
  far = 0;
  /** From here on something flashes again, up to the farthest */
  flashingFar = 0;
  farthest = 0;
  seen = 0;
  shadows = 0;
  ghosts = 0;
  hasLarva = false;
  get count(): number { return this.shadows + this.ghosts; }
}
const enum Class { FlashingNear, Near, Farther, Far, FlashingFar, Farthest, Shadow, Ghost }

/** Shine of machines, of what moves like a body and so wears cloth or has a skin, and of what is so large, in world units, that it was built of stone. */
const POLISH = { machine: 1, body: 0.25, house: 0.25, large: 7 };
/** A soldier is so narrow that he would stand in his own shade. */
const NOOKS = { body: 0.4, other: 1 };

function polishOf({ shapes, box: { min, max } }: OriginalModel): number {
  return shapes ? POLISH.body : Math.max(max.x - min.x, max.z - min.z) * MODEL_SCALE > POLISH.large ? POLISH.house : POLISH.machine;
}

/** By night lamps are warm, but for those of the Ordos, a cold and green house: the owner's wish, 2027-01-02. */
const WARM_LAMPS = [1.34, 1.04, 0.62] as const, COLD_LAMPS = [0.8, 1.14, 0.98] as const;
const lampTintOf = ({ name }: OriginalModel): readonly [number, number, number] => /^or_/i.test(name) ? COLD_LAMPS : WARM_LAMPS;

/** So many points on the screen one is at most from end to end who gets the coarse shape, or the coarser one: for himself the points of the card, for his shadow those of the page. */
const SMALL = 44, SMALLEST = 16, SMALL_FOR_SHADOW = 90;
/** For fewer than this it is not worth the work. */
const MANY_ALIKE = 12;
const NONE: Range = { start: 0, count: 0 };

/** Pieces of the common index for one look. Who throws a shadow has the round form for it also in the rich look. */
type Pieces = Record<'solid' | 'quiet' | 'whole' | 'shadow' | 'holed' | 'holedShadow' | 'all' | 'clear' | 'glow' | 'flash' | 'larva', Range>;

class Troupe {
  /** Read for each picture, and after each step. */
  readonly live: Figure[] = [];
  readonly stepped: Figure[] = [];
  readonly rolls: readonly [stepped: Roll, live: Roll] = [new Roll(), new Roll()];
  /** World units from its place to the middle of a model, and round that. */
  readonly high: number;
  readonly reach: number;
  readonly polish: number;
  readonly nooks: number;
  readonly lampTint: readonly [number, number, number];
  /** In the look that is on */
  ranges: Pieces;
  private readonly plain: Pieces;
  /** Until the finer forms have come all looks have the plain one. */
  private finer: Record<'sharp' | 'rich', Pieces> | null = null;
  /** In the place of the plain `whole` where it is small, in all looks, as soon as they are made */
  coarse: Range;
  coarser: Range;
  isCoarse = false;

  constructor(readonly model: OriginalModel, /** In the common geometry */ start: number, readonly corner: number) {
    const { box } = model, middle = box.getCenter(new THREE.Vector3());
    this.high = middle.y * MODEL_SCALE;
    this.reach = (Math.hypot(middle.x, middle.z) + box.min.distanceTo(box.max) / 2) * MODEL_SCALE;
    this.polish = polishOf(model);
    this.nooks = model.shapes ? NOOKS.body : NOOKS.other;
    this.lampTint = lampTintOf(model);
    this.ranges = this.plain = piecesOf(model.plain, start);
    this.coarse = this.coarser = this.plain.whole;
  }

  get isFine(): boolean { return this.finer !== null; }

  /** The finer forms lie in the common index now, from these places on. */
  takeFiner(round: number, rich: number): void {
    const { finer } = this.model, sharp = piecesOf(finer!.round, round), { shadow, holedShadow } = sharp;
    this.finer = { sharp, rich: { ...piecesOf(finer!.rich, rich), shadow, holedShadow } };
  }

  dress(look: Look): void { this.ranges = look === 'original' ? this.plain : this.finer?.[look] ?? this.plain; }

  listOf(figure: Figure): Figure[] { return figure.isLive ? this.live : this.stepped; }

  get isMixed(): boolean { return this.ranges.clear.count > 0; }
}

function piecesOf(form: Form, start: number): Pieces {
  const range = (from: keyof Form['ranges'], to = from): Range => { const own = rangeIn(form, from, to); return { start: start + own.start, count: own.count }; };
  return {
    solid: range('quiet', 'whole'), quiet: range('quiet'), whole: range('whole'), shadow: range('whole'), holed: range('holed', 'holedQuiet'), holedShadow: range('holed'), all: range('quiet', 'holedQuiet'),
    clear: range('clear'), glow: range('glow'), flash: range('flash'), larva: range('larva'),
  };
}

/** Models whose pictures lie together. */
interface Company { troupes: Troupe[]; /** Of whom somebody is in the picture, or his shadow */ active: Troupe[]; meshes: { mesh: THREE.Object3D; pieces: readonly Piece[] }[] }
/** Which triangles of a model are drawn, and for which figures of a roll: those from the first up to, but without, the last. */
interface Piece { range: (troupe: Troupe, roll: Roll) => Range; from?: (roll: Roll) => number; to: (roll: Roll) => number }

const OWN = ['firstRow', 'firstPart', 'partCount', 'texels', 'frameCount', 'movement', 'shapes', 'polish', 'nooks', 'lampTint'] as const;
type Places = Record<typeof OWN[number], WebGLUniformLocation | null>;
const places = new WeakMap<WebGLProgram, Places>();

/** The unit for the texture that each model has of its own. three.js counts its units from 0. */
const OWN_UNIT = 15;

/**
 * One way to draw, for all models of a company. three.js sets up program, state and the common corners once, and then draws nothing.
 * The draws themselves, one for each model, are told to the card directly: for thirty models that is a tenth of the work.
 */
function drawing(mesh: THREE.Mesh | THREE.Points, company: Company, draw: (gl: WebGL2RenderingContext, troupe: Troupe, roll: Roll, at: Places) => void, hasHoles = false): void {
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.raycast = () => {};
  mesh.onAfterRender = (renderer, _scene, _camera, _geometry, material) => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const { program } = (renderer.properties.get(material) as { currentProgram: { program: WebGLProgram } }).currentProgram;
    let at = places.get(program);
    if (!at) places.set(program, at = Object.fromEntries(OWN.map(name => [name, gl.getUniformLocation(program, name)])) as Places);
    gl.uniform1i(at.movement ?? at.shapes, OWN_UNIT);
    // In the better looks alpha says how many samples of a point are covered. It must not get into the picture, or the page would shine through there.
    // Past three.js, for which a material with another number here would be another program
    const isSoft = hasHoles && !isOriginal();
    if (isSoft) { gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, false); }
    for (const troupe of company.active) {
      const { model, rolls } = troupe;
      gl.uniform1i(at.partCount, model.partCount);
      if (at.movement) { gl.uniform1i(at.texels, model.texels); gl.uniform1i(at.frameCount, model.frameCount); }
      if (at.polish) { gl.uniform1f(at.polish, troupe.polish); gl.uniform1f(at.nooks, troupe.nooks); }
      // What only glows has no use for the two above, but its light has a colour too
      if (at.lampTint) gl.uniform3f(at.lampTint, ...troupe.lampTint);
      bind(renderer, at.movement ? model.movement : model.shapes ?? noShapes);
      for (const roll of rolls) if (roll.count) draw(gl, troupe, roll, at);
    }
    if (isSoft) { gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, true); }
  };
}

const drawPoses = (gl: WebGL2RenderingContext, { model }: Troupe, roll: Roll, at: Places): void => {
  gl.uniform1i(at.firstRow, roll.row);
  gl.uniform1i(at.firstPart, roll.part);
  gl.drawArraysInstanced(gl.POINTS, 0, model.partCount, roll.count);
};

const drawPieces = (pieces: readonly Piece[]) => (gl: WebGL2RenderingContext, troupe: Troupe, roll: Roll, at: Places): void => {
  for (const { range, from, to } of pieces) {
    const first = from?.(roll) ?? 0, figures = to(roll) - first, triangles = range(troupe, roll);
    if (figures <= 0 || !triangles.count) continue;
    gl.uniform1i(at.firstRow, roll.row + first);
    gl.uniform1i(at.firstPart, roll.part + first * troupe.model.partCount);
    gl.drawElementsInstanced(gl.TRIANGLES, triangles.count, gl.UNSIGNED_INT, triangles.start * 4, figures);
  }
};

function isNeeded(pieces: readonly Piece[], active: readonly Troupe[]): boolean {
  for (const troupe of active) for (const roll of troupe.rolls) {
    if (roll.count > 0) for (const { range, from, to } of pieces) if (to(roll) > (from?.(roll) ?? 0) && range(troupe, roll).count > 0) return true;
  }
  return false;
}

const WHOLE_SHADOW: readonly Piece[] = [
  { range: ({ ranges }) => ranges.shadow, to: roll => roll.farther },
  { range: ({ coarse }) => coarse, from: roll => roll.farther, to: roll => roll.far },
  { range: ({ coarser }) => coarser, from: roll => roll.far, to: roll => roll.seen },
  { range: ({ coarse }) => coarse, from: roll => roll.seen, to: roll => roll.shadows },
];
const HOLED_SHADOW: readonly Piece[] = [{ range: ({ ranges }) => ranges.holedShadow, to: roll => roll.shadows }];
/** The same of those alone who are in the picture themselves */
const WHOLE_DEPTH = WHOLE_SHADOW.slice(0, 3), HOLED_DEPTH: readonly Piece[] = [{ range: ({ ranges }) => ranges.holedShadow, to: roll => roll.seen }];
/** From above, for a map that is made soft: the coarsest there is */
const WHOLE_ABOVE: readonly Piece[] = [{ range: ({ coarser }) => coarser, to: roll => roll.shadows }];
const glowing = (isWanted: (troupe: Troupe) => boolean): Piece[] => [
  { range: troupe => isWanted(troupe) ? troupe.ranges.glow : NONE, to: roll => roll.seen },
  { range: troupe => isWanted(troupe) ? troupe.ranges.flash : NONE, to: roll => roll.flashing },
  { range: troupe => isWanted(troupe) ? troupe.ranges.flash : NONE, from: roll => roll.flashingFar, to: roll => roll.farthest },
];
/** Each way in which models are drawn for the picture, and when. */
const WAYS_TO_DRAW = {
  whole: {
    order: 2,
    pieces: [
      { range: ({ ranges }) => ranges.solid, to: roll => roll.far },
      { range: ({ coarse }) => coarse, from: roll => roll.far, to: roll => roll.farthest },
      { range: ({ coarser }) => coarser, from: roll => roll.farthest, to: roll => roll.seen },
      { range: ({ ranges }) => ranges.quiet, from: roll => roll.far, to: roll => roll.seen },
    ],
  },
  holed: { order: 2, pieces: [{ range: ({ ranges }) => ranges.holed, to: roll => roll.seen }] },
  glow: { order: 2, pieces: glowing(troupe => !troupe.isMixed) },
  // What covers and what glows in the same model, as in a blast: the one before the other, and both after what only glows, which may come in any order
  mixed: {
    order: 2,
    pieces: [
      { range: ({ ranges }) => ranges.clear, to: roll => roll.seen },
      ...glowing(troupe => troupe.isMixed),
      { range: ({ ranges }, roll) => roll.hasLarva ? ranges.larva : NONE, to: roll => roll.seen },
    ],
  },
  ghost: { order: 3, pieces: [{ range: ({ ranges }) => ranges.all, from: roll => roll.shadows, to: roll => roll.count }] },
} satisfies Record<string, { order: number; pieces: Piece[] }>;

/** three.js keeps account of what is bound where, so this goes through its books. */
function bind(renderer: THREE.WebGLRenderer, texture: THREE.Texture): void {
  const state = renderer.state as unknown as { bindTexture(type: number, texture: WebGLTexture, unit: number): void };
  const { __webglTexture: card } = renderer.properties.get(texture) as { __webglTexture: WebGLTexture };
  state.bindTexture(WebGL2RenderingContext.TEXTURE_2D, card, WebGL2RenderingContext.TEXTURE0 + OWN_UNIT);
}

/** Before anything is drawn: to hand a texture over takes a unit, and in the middle of a pass that would be one from which others read. */
function handOver(renderer: THREE.WebGLRenderer, texture: THREE.Texture): void {
  const card = renderer.properties.get(texture) as { __webglTexture?: WebGLTexture; __version?: number };
  if (!card.__webglTexture || card.__version !== texture.version) renderer.initTexture(texture);
}

const light = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

/** How models are drawn whose pictures lie together: the solid parts without holes and those with, what glows, what is see-through with what glows in the same model, the whole when it is cloaked, and the shadow of parts with holes, also from above. */
function materialsOf(own: Record<string, THREE.IUniform>): Record<'whole' | 'holed' | 'glow' | 'mixed' | 'ghost' | 'holedShadow' | 'holedAbove', THREE.ShaderMaterial> {
  const shown = (defines: Record<string, unknown>, more: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({ uniforms: { ...surroundings, ...own }, vertexShader, fragmentShader, defines, ...more });
  return {
    whole: shown({ BLEND: 0 }),
    holed: shown({ BLEND: 0, HOLES: 1 }),
    glow: shown({ BLEND: 2 }, { transparent: true, depthWrite: false, ...light }),
    mixed: shown({ BLEND: 1 }, { transparent: true, depthWrite: false, ...light }),
    ghost: shown({ BLEND: 0, HOLES: 1, GHOST: 1 }, { uniforms: { ...surroundings, ...own, ...cloak }, transparent: true, ...light }),
    holedShadow: shadowMaterial(own, { HOLES: 1 }),
    holedAbove: aboveMaterial(own, { HOLES: 1 }),
  };
}
const shadowMaterial = (uniforms: Record<string, THREE.IUniform>, defines: Record<string, unknown> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: shadowVertexShader, fragmentShader: shadowFragmentShader, defines: { SHADOW: 1, ...defines }, side: THREE.DoubleSide, colorWrite: false });

const aboveMaterial = (uniforms: Record<string, THREE.IUniform>, defines: Record<string, unknown> = {}): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { ...uniforms, overhead: surroundings.overhead }, vertexShader: overheadVertexShader, fragmentShader: overheadFragmentShader, defines: { SHADOW: 1, ...defines }, side: THREE.DoubleSide,
  depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
});

/** World units that the view may move between two steps before everything is written anew. */
export const SLACK = 5;

const spot = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), lean = new THREE.Quaternion(), round = new THREE.Quaternion();
const nothing = new THREE.PerspectiveCamera();

export class Stage {
  readonly root = new THREE.Group();
  /** What throws shadows, drawn from the sun. */
  readonly shadows = new THREE.Scene();
  /** What hides flames and smoke, drawn from the eye: how far away it is. */
  readonly depths = new THREE.Scene();
  /** What keeps the sky away from what stands beside it, seen from above: for Overhead.ts. */
  readonly overhead = new THREE.Scene();
  /** Of each figure on its way WAY numbers: where it was one step ago (x, y, z, turn), where it is (the turn without a leap from one side of the circle to the other), which way is up, one free, and its two turrets, each then and now. */
  ways = new Float32Array(WAY * 512);
  private readonly freeWays: number[] = [];
  private wayCount = 0;

  private readonly troupes = new Map<OriginalModel, Troupe>();
  /** By the array in which their pictures lie. */
  private readonly companies = new Map<THREE.IUniform, Company>();
  private readonly everybody: Company = { troupes: [], active: [], meshes: [] };
  private readonly corners = new Corners();
  private look = lookNow();
  /** Their finer forms have come and go to the graphics card, one before each picture. */
  private readonly refined: Troupe[] = [];

  /** How far the time is between the last two steps, for all shaders that ask. A little below 0 where a step was taken over before its time: then everything is so much before the first of them. */
  readonly time = { value: 0 };
  private readonly rows = { value: new THREE.DataTexture(new Float32Array(ROWS_WIDE * 4 * 4), ROWS_WIDE, 4, THREE.RGBAFormat, THREE.FloatType) };
  private poses = { value: null as THREE.Texture | null };
  private poseTarget: THREE.WebGLRenderTarget | null = null;
  private readonly poseUniforms = { rows: this.rows, alpha: this.time, lines: { value: 1 } };
  readonly posing = new THREE.Scene();
  private readonly shared = { rows: this.rows, poses: this.poses, alpha: this.time };

  /** What the camera sees in this picture. */
  private readonly now = new Sight();
  /** What it saw when rows, clouds and bands were written last. */
  readonly sight = new Sight();
  /** A step is over since then. */
  isStale = true;
  /** The rows of the stepped figures are as they are. */
  private isWritten = false;
  /** In this picture everything is written anew that else stands from step to step: a step is over, or the view has moved too far. */
  isFresh = true;
  private steppedRows = 0;
  private steppedParts = 0;
  /** By Class */
  private readonly classes: readonly Figure[][] = Array.from({ length: Class.Ghost + 1 }, () => []);
  /** Where the eye is, and how many points one world unit has one world unit away from it: of the card and of the page. Infinity: all are near. */
  private readonly eye = new THREE.Vector3();
  private points = Infinity;
  private pagePoints = Infinity;

  constructor() {
    this.root.name = 'stage';
    this.root.matrixAutoUpdate = false;
    // Every place is in the numbers of the figures; three.js need not look through the meshes for each picture.
    this.root.updateMatrixWorld = () => {};
    this.shadows.matrixWorldAutoUpdate = this.depths.matrixWorldAutoUpdate = this.overhead.matrixWorldAutoUpdate = this.posing.matrixWorldAutoUpdate = false;
    this.rows.value.needsUpdate = true;

    const points = new THREE.InstancedBufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(3), 3)) as THREE.InstancedBufferGeometry;
    points.instanceCount = 0;
    const pose = new THREE.Points(points, poseMaterial(this.poseUniforms));
    drawing(pose, this.everybody, drawPoses);
    pose.userData.pass = 'poses';
    this.posing.add(pose);

    const shadow = shadowMaterial(this.shared);
    for (const [scene, pieces, material] of [[this.shadows, WHOLE_SHADOW, shadow], [this.depths, WHOLE_DEPTH, shadow], [this.overhead, WHOLE_ABOVE, aboveMaterial(this.shared)]] as const) {
      const mesh = new THREE.Mesh(this.corners.geometry, material);
      drawing(mesh, this.everybody, drawPieces(pieces));
      this.everybody.meshes.push({ mesh, pieces });
      scene.add(mesh);
    }
  }

  add(figure: Figure): void {
    figure.stage = this;
    figure.slot = this.troupeOf(figure.model).listOf(figure).push(figure) - 1;
    if (!figure.isLive) this.isWritten = false;
  }

  /** Something that is not live has changed: a step is over. */
  touch(): void { this.isStale = true; }

  /** How many models are in the picture */
  get inSight(): number {
    let count = 0;
    for (const { rolls } of this.everybody.active) for (const { seen } of rolls) count += seen;
    return count;
  }

  /** How far the time is between the last two steps. */
  get alpha(): number { return this.time.value; }
  /** Changes with the time. */
  moment = 0;
  at(alpha: number): void { this.time.value = alpha; this.moment++; }

  /** A picture begins. Without a camera everybody is in it. */
  begin(camera: THREE.PerspectiveCamera | null, alpha: number): void {
    this.at(alpha);
    this.isFresh = this.isStale || !camera || !this.sight.holds(camera, SLACK);
    this.isStale = false;
    if (this.isFresh) this.sight.look(camera);
  }

  /** Puts a figure on its way where the card has it at this moment: as `stand` and `main` in `poseVertexShader` do. */
  stand(figure: Figure): void {
    const { ways: w, alpha } = this, at = figure.way * WAY, mix = (a: number, b: number): number => a + (b - a) * alpha;
    figure.turret = mix(w[at + 12], w[at + 13]);
    figure.turret2 = mix(w[at + 14], w[at + 15]);
    lean.setFromUnitVectors(UP, spot.set(w[at + 8], w[at + 9], w[at + 10])).multiply(round.setFromAxisAngle(UP, mix(w[at + 3], w[at + 7])));
    figure.place.makeRotationFromQuaternion(lean).setPosition(mix(w[at], w[at + 4]), mix(w[at + 1], w[at + 5]), mix(w[at + 2], w[at + 6]));
  }

  /** A place in `ways` for somebody who goes from step to step. Its number is what his figure has as `way`. */
  takeWay(): number {
    const way = this.freeWays.pop() ?? this.wayCount++;
    if (this.wayCount * WAY > this.ways.length) { const old = this.ways; this.ways = new Float32Array(old.length * 2); this.ways.set(old); }
    return way;
  }
  giveWayBack(way: number): void { this.freeWays.push(way); }

  /** From now on somebody moves it by hand: `place` counts again. */
  release(figure: Figure): void {
    this.remove(figure);
    figure.way = -1;
    figure.isLive = true;
    figure.performer = null;
    this.add(figure);
  }

  /** Makes everything ready for a model before its first figure comes, so that the game does not halt then. */
  prepareModel(model: OriginalModel): void { this.troupeOf(model); }

  private troupeOf(model: OriginalModel): Troupe {
    let troupe = this.troupes.get(model);
    if (!troupe) {
      const { start, corner } = this.corners.add(model);
      troupe = new Troupe(model, start, corner);
      this.troupes.set(model, troupe);
      if (this.look !== 'original') this.refine(troupe);
      this.everybody.troupes.push(troupe);
      (this.companies.get(model.pictures) ?? this.found(model)).troupes.push(troupe);
    }
    return troupe;
  }

  /** It is drawn as it is until its finer forms are there: the first picture does not wait for them. */
  private refine(troupe: Troupe): void {
    if (troupe.isFine) return;
    later(() => void troupe.model.refine().then(() => { if (troupe.model.finer && !troupe.isFine && !this.refined.includes(troupe)) this.refined.push(troupe); }));
  }

  /** Another look is on, or somebody has his finer forms now. */
  private dress(): void {
    const look = lookNow(), next = this.refined.shift();
    if (next) {
      const { round, rich } = this.corners.addFiner(next.model, next.corner);
      next.takeFiner(round, rich);
      next.dress(look);
    }
    if (look === this.look) return;
    this.look = look;
    // The sun stands elsewhere, so others throw their shadow into the picture
    this.isWritten = false;
    for (const troupe of this.everybody.troupes) {
      troupe.dress(look);
      if (look !== 'original') this.refine(troupe);
    }
  }

  /** The meshes that draw all models with pictures in this array. */
  private found({ pictures, larger }: OriginalModel): Company {
    const { holedShadow, holedAbove, ...materials } = materialsOf({ ...this.shared, pictures, ...larger }), company: Company = { troupes: [], active: [], meshes: [] };
    const make = (material: THREE.ShaderMaterial, pieces: readonly Piece[]): THREE.Mesh => {
      const mesh = new THREE.Mesh(this.corners.geometry, material);
      drawing(mesh, company, drawPieces(pieces), material === materials.holed);
      company.meshes.push({ mesh, pieces });
      return mesh;
    };
    for (const [name, { order, pieces }] of Object.entries(WAYS_TO_DRAW)) {
      const mesh = make(materials[name as keyof typeof WAYS_TO_DRAW], pieces);
      mesh.renderOrder = order;
      this.root.add(mesh);
    }
    this.shadows.add(make(holedShadow, HOLED_SHADOW));
    this.depths.add(make(holedShadow, HOLED_DEPTH));
    this.overhead.add(make(holedAbove, HOLED_SHADOW));
    this.companies.set(pictures, company);
    return company;
  }

  remove(figure: Figure): void {
    if (figure.slot < 0) return;
    const list = this.troupes.get(figure.model)!.listOf(figure), last = list.pop()!;
    if (last !== figure) { list[figure.slot] = last; last.slot = figure.slot; }
    figure.slot = -1;
    if (!figure.isLive) this.isWritten = false;
  }

  /** The figure becomes another model, e.g. a damaged building. */
  recast(figure: Figure, model: OriginalModel): void {
    if (figure.model === model) return;
    const isThere = figure.slot >= 0;
    this.remove(figure);
    figure.model = model;
    if (isThere) this.add(figure);
  }

  /** Writes those who stand from step to step, if that has to be done anew. */
  writeStepped(renderer: THREE.WebGLRenderer, camera: THREE.Camera | null): void {
    this.reserve();
    if (camera && this.everybody.troupes.length > 0) {
      const lens = camera.projectionMatrix.elements[5] / 2;
      this.eye.setFromMatrixPosition(camera.matrixWorld);
      this.points = lens * renderer.domElement.height;
      this.pagePoints = lens * window.innerHeight;
    } else this.points = this.pagePoints = Infinity;
    if (this.isFresh || !this.isWritten) {
      const end = this.write(0, { row: 0, part: 0 }, this.sight, SLACK);
      this.send(renderer, 0, end.row);
      this.steppedRows = end.row;
      this.steppedParts = end.part;
      this.isWritten = true;
    }
  }

  /** Writes what the camera sees, and has the card put every part in its place. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera | null): void {
    this.dress();
    cloak.shimmer.value = performance.now() / 1000 % 1000;
    this.writeStepped(renderer, camera);
    this.now.look(camera);
    // Live rows begin a new line, so that only theirs are sent
    const first = Math.ceil(this.steppedRows / ROWS_IN_LINE) * ROWS_IN_LINE;
    const end = this.write(1, { row: first, part: this.steppedParts }, this.now, 0);
    this.send(renderer, first, end.row);
    for (const company of [this.everybody, ...this.companies.values()]) {
      company.active = company.troupes.filter(({ rolls }) => rolls[0].count + rolls[1].count > 0);
      for (const { mesh, pieces } of company.meshes) mesh.visible = isNeeded(pieces, company.active);
    }
    if (this.everybody.active.length > 0) handOver(renderer, noShapes);
    for (const { model: { movement, shapes } } of this.everybody.active) {
      handOver(renderer, movement);
      if (shapes) handOver(renderer, shapes);
    }
    this.pose(renderer, end.part);
  }

  private reserve(): void {
    let count = 0;
    for (const { live, stepped } of this.everybody.troupes) count += live.length + stepped.length;
    const lines = Math.ceil(count / ROWS_IN_LINE) + 2, { value: old } = this.rows;
    if (lines <= old.image.height) return;
    old.dispose();
    const height = Math.ceil(lines * 1.5);
    this.rows.value = new THREE.DataTexture(new Float32Array(ROWS_WIDE * 4 * height), ROWS_WIDE, height, THREE.RGBAFormat, THREE.FloatType);
    this.rows.value.needsUpdate = true;
    this.isWritten = false;
  }

  private write(which: 0 | 1, end: { row: number; part: number }, sight: Sight, slack: number): { row: number; part: number } {
    const out = this.rows.value.image.data as unknown as Float32Array, { ways, classes, eye } = this;
    for (const troupe of this.everybody.troupes) {
      const roll = troupe.rolls[which], figures = which ? troupe.live : troupe.stepped, { model, high, reach } = troupe;
      roll.flashing = roll.farther = roll.far = roll.flashingFar = roll.farthest = roll.seen = roll.shadows = roll.ghosts = 0;
      if (!figures.length) continue;
      for (const list of classes) list.length = 0;
      roll.hasLarva = false;
      // Beyond these distances it is small
      const far = reach * 2 * this.points / SMALL, farthest = reach * 2 * this.points / SMALLEST, farther = reach * 2 * this.pagePoints / SMALL_FOR_SHADOW;
      for (const figure of figures) {
        if (!figure.visible || figure.opacity <= 0) continue;
        let x: number, y: number, z: number, radius: number, size = 1;
        if (figure.way >= 0) {
          const at = figure.way * WAY;
          x = ways[at + 4]; y = ways[at + 5] + high; z = ways[at + 6];
          radius = figure.isFalling ? reach * 2 + 2 : reach * 1.3;
        } else {
          const e = figure.place.elements;
          size = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]));
          // What blows up grows beyond its first frame
          x = e[12] + e[4] * high; y = e[13] + e[5] * high; z = e[14] + e[6] * high;
          radius = (reach * 2 + 2) * size;
        }
        const how = sight.of(x, y, z, radius + slack);
        if (how === Seen.No) continue;
        if (figure.hasLarva) roll.hasLarva = true;
        if (figure.opacity < 1) { if (how === Seen.Yes) classes[Class.Ghost].push(figure); continue; }
        if (how === Seen.Shadow) { classes[Class.Shadow].push(figure); continue; }
        const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, distance = Math.sqrt(dx * dx + dy * dy + dz * dz) / size, flashes = model.flashes !== null && flashesSoon(model, figure);
        classes[distance > far ? flashes ? Class.FlashingFar : distance > farthest ? Class.Farthest : Class.Far : flashes ? Class.FlashingNear : distance > farther ? Class.Farther : Class.Near].push(figure);
      }
      roll.row = end.row;
      roll.part = end.part;
      roll.flashing = classes[Class.FlashingNear].length;
      roll.farther = roll.flashing + classes[Class.Near].length;
      roll.far = roll.farther + classes[Class.Farther].length;
      roll.flashingFar = roll.far + classes[Class.Far].length;
      roll.farthest = roll.flashingFar + classes[Class.FlashingFar].length;
      roll.seen = roll.farthest + classes[Class.Farthest].length;
      roll.shadows = roll.seen + classes[Class.Shadow].length;
      roll.ghosts = classes[Class.Ghost].length;
      if (!troupe.isCoarse && roll.shadows - roll.farther > MANY_ALIKE) this.makeCoarse(troupe);
      let at = end.row * ROW;
      for (const list of classes) for (const figure of list) { fill(out, at, figure, ways); at += ROW; }
      end.row += roll.count;
      end.part += roll.count * model.partCount;
    }
    return end;
  }

  /** Coarser shapes for a model of which there are many: made behind the battle, and until then the whole one stands for them. */
  private makeCoarse(troupe: Troupe): void {
    const { model: { geometry, box }, corner } = troupe, { start, count } = troupe.model.plain.ranges.whole;
    troupe.isCoarse = true;
    if (!count) return;
    const { position, uv, part } = geometry.attributes, triangles = (geometry.getIndex()!.array as Uint16Array | Uint32Array).subarray(start, start + count);
    later(async () => {
      for (const [name, how] of [['coarse', COARSE], ['coarser', COARSER]] as const)
        troupe[name] = this.corners.addTriangles(await coarsen(triangles, { position: position.array, uv: uv.array, part: part.array }, box.min.distanceTo(box.max), how), corner);
    });
  }

  /** These rows, whole lines of them. */
  private send(renderer: THREE.WebGLRenderer, from: number, to: number): void {
    if (to <= from) return;
    const gl = renderer.getContext() as WebGL2RenderingContext, { value: rows } = this.rows, first = Math.floor(from / ROWS_IN_LINE), last = Math.ceil(to / ROWS_IN_LINE);
    handOver(renderer, rows);
    bind(renderer, rows);
    renderer.state.activeTexture(gl.TEXTURE0 + OWN_UNIT);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, first, ROWS_WIDE, last - first, gl.RGBA, gl.FLOAT, rows.image.data as unknown as Float32Array, first * ROWS_WIDE * 4);
  }

  private pose(renderer: THREE.WebGLRenderer, parts: number): void {
    const lines = Math.ceil(parts / POSES_IN_LINE);
    if (!this.poseTarget || lines * 2 > this.poseTarget.height) {
      this.poseTarget?.dispose();
      const height = Math.max(32, Math.ceil(lines * 1.5) * 2);
      this.poseTarget = new THREE.WebGLRenderTarget(POSES_WIDE, height, {
        format: THREE.RGBAIntegerFormat, type: THREE.UnsignedIntType, internalFormat: 'RGBA32UI', minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
      });
      this.poses.value = this.poseTarget.texture;
      this.poseUniforms.lines.value = height / 2;
    }
    if (!parts) return;
    renderer.setRenderTarget(this.poseTarget);
    renderer.render(this.posing, nothing);
  }

  /** Something of every kind that a model can be, drawn no times: so that all shaders are ready when such a model comes. */
  addSamples(): { samples: THREE.Group; shadowSamples: THREE.Group; aboveSamples: THREE.Group } {
    const samples = new THREE.Group(), shadowSamples = new THREE.Group(), aboveSamples = new THREE.Group();
    const materials = materialsOf({ ...this.shared, pictures: { value: null }, ...noLarger });
    for (const material of Object.values(materials)) {
      const mesh = new THREE.Mesh(this.corners.geometry, material);
      mesh.frustumCulled = false;
      (material === materials.holedShadow ? shadowSamples : material === materials.holedAbove ? aboveSamples : samples).add(mesh);
    }
    this.root.add(samples);
    this.shadows.add(shadowSamples);
    this.overhead.add(aboveSamples);
    return { samples, shadowSamples, aboveSamples };
  }
}

const poseMaterial = (uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms, vertexShader: poseVertexShader, fragmentShader: poseFragmentShader, glslVersion: THREE.GLSL3, blending: THREE.NoBlending, depthTest: false, depthWrite: false,
});

/** Is something that flashes seen between now and the next step? */
function flashesSoon({ flashes, frameCount }: OriginalModel, figure: Figure): boolean {
  if (!figure.performer) return flashes![figure.frame] + flashes![figure.nextFrame] > 0;
  figure.performer.tell(clip, 0);
  const isRound = clip[1] < 0, size = isRound ? -1 - clip[1] : clip[1];
  for (let time = Math.floor(clip[2]), last = clip[2] + clip[3] + 1; time <= last; time++) {
    if (flashes![Math.min(clip[0] + (isRound && time > size ? time % size : Math.min(time, size)), frameCount - 1)]) return true;
  }
  return false;
}
const clip = new Float32Array(4);

/** One row. */
function fill(out: Float32Array, at: number, figure: Figure, ways: Float32Array): void {
  const { model, house, glow, way, performer } = figure;
  if (way >= 0) {
    const from = way * WAY;
    for (let i = 0; i < 11; i++) out[at + i] = ways[from + i];
    for (let i = 0; i < 4; i++) out[at + 16 + i] = ways[from + 12 + i];
  } else {
    const e = figure.place.elements;
    for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) out[at + row * 4 + column] = e[column * 4 + row];
    out[at + 16] = out[at + 17] = figure.turret;
    out[at + 18] = out[at + 19] = figure.turret2;
  }
  if (model.hasPads) {
    out[at + 16] = out[at + 17] = padFrame(figure.pads[0]);
    out[at + 18] = out[at + 19] = padFrame(figure.pads[1]);
  }
  if (performer) performer.tell(out, at + 12);
  else { out[at + 12] = figure.frame; out[at + 13] = figure.nextFrame - figure.frame; out[at + 14] = figure.blend; out[at + 15] = 0; }
  out[at + 20] = house.r; out[at + 21] = house.g; out[at + 22] = house.b;
  out[at + 23] = figure.isPlan ? figure.opacity + 1 : figure.opacity;
  out[at + 24] = glow.r; out[at + 25] = glow.g; out[at + 26] = glow.b;
  out[at + 27] = figure.aboveShroud ? -figure.paint : figure.paint;
  out[at + 28] = figure.edge;
  out[at + 29] = figure.hasLarva ? 1 : 0;
  out[at + 30] = way >= 0 ? 1 : 0;
}

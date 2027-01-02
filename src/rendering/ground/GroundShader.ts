import { DEEPEST, SURROUNDINGS_GLSL, TALLEST } from '../Surroundings';
import { DRAWN_NATURE_GLSL, Form, FORM_GLSL } from './Form';
import { Grain, GRAIN_SPAN } from './Grain';

export const PICTURE_SIZE = 256;

export const vertexShader = /* glsl */ `
  attribute float layer;
  attribute vec3 cell;
  attribute vec2 kind;
  attribute vec3 cliff;
  attribute vec4 cover;
  varying vec4 vCover;
  varying vec3 vWorld, vNormal, vPicture, vCliff;
  varying vec2 vKind;
  flat varying vec3 vCell;
  void main() {
    vWorld = position;
    vNormal = normal;
    vPicture = vec3(uv, layer);
    vCell = cell;
    vCliff = cliff;
    vKind = kind;
    vCover = cover;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

/**
 * What the better look adds to the ground. All of it is a share more or less of what the player's own pictures have at that place, and none
 * on average. It reads four textures more than the original: two of noise, the nature of the picture and its detail. Where a slope becomes a
 * wall, and where two pieces of a floor's picture meet, it is one more, and on spice two more.
 */
const DETAIL_GLSL = /* glsl */ `
  uniform sampler2DArray grain, natures;
  uniform vec3 sandOverRock; // what the sand of the map has more of each colour than its rock

  /** tone: how much brighter it is. relief: how much more of the sun it gets. */
  struct Detail { float tone, relief; };

  const float SPAN = ${GRAIN_SPAN.toFixed(1)};
  /**
   * World units from one point of the screen to the next, the way to the sun over the map, and how near the eye is: 0 from the usual height,
   * where the picture stays as calm as it was, and 1 from the lowest. Not by the points of the screen, or a fine one would show it restless.
   */
  vec3 wx, wy;
  vec2 sunward;
  float near = 0.0;

  /**
   * The picture of a floor at one of four places, so that one does not see it again every eight units: soft noise says which, and where
   * two of them meet both are mixed. At the border of the floor it lies as the makers laid it.
   */
  vec4 pictureAt(vec2 spot, vec2 dx, vec2 dy, vec2 soft) {
    vec2 over = min(soft - 0.5, vec2(vKind.x * 0.5 - 0.25));
    vec2 on = step(0.0, over), far = abs(over) / 0.035;
    vec2 place = spot + on.x * vec2(0.37, 0.61) + on.y * vec2(0.71, 0.23);
    vec4 color = textureGrad(pictures, vec3(place, vPicture.z), dx, dy);
    float other = 0.5 - 0.5 * smoothstep(0.0, 1.0, min(far.x, far.y));
    if (other > 0.01) {
      place += far.x < far.y ? (1.0 - 2.0 * on.x) * vec2(0.37, 0.61) : (1.0 - 2.0 * on.y) * vec2(0.71, 0.23);
      color = mix(color, textureGrad(pictures, vec3(place, vPicture.z), dx, dy), other);
    }
    return color;
  }

  /**
   * The line between sand and rock in the makers' pictures is a row of steps, and where a picture is drawn out over a slope one of long
   * thorns. Here it is the smooth middle of that line, made ragged by noise, and what lies on the wrong side of it gets the other colour.
   */
  float redrawEdge(inout vec3 color, vec2 spot, float sandy, float rough) {
    vec2 inside = vCell.z > 0.5 ? vCell.xy + clamp(spot - vCell.xy, 0.04, 0.96) : spot;
    float middle = textureLod(natures, vec3(inside, vPicture.z), 3.3).r, share = smoothstep(0.38, 0.62, middle + (rough - 0.5) * 4.5 * middle * (1.0 - middle));
    color = max(color + (share - sandy) * sandOverRock, vec3(0.0));
    return share;
  }

  Detail detailAt(vec3 normal, vec4 nature, vec2 dx, vec2 dy, vec4 soft) {
    float sandy = nature.r, stony = nature.g, steep = smoothstep(0.85, 0.6, normal.y), sure = abs(sandy - stony);
    bool isSand = sandy > stony;
    Detail made = Detail(0.0, 0.0);
    if (steep < 1.0) {
      // What is bright in the picture lies a little higher: its slope along the way to the sun
      float turned = wx.x * wy.z - wx.z * wy.x;
      if (abs(turned) > 1e-9) {
        vec2 along = (dx * (sunward.x * wy.z - sunward.y * wy.x) + dy * (wx.x * sunward.y - wx.z * sunward.x)) / turned;
        made.relief -= dot(nature.ba - 0.5, along) / max(length(along), 1e-5) * mix(0.7, 0.9, stony);
      }
      // Laid out towards the sun, which so always stands at the same side of the ripples, and bent a little over the map
      mat2 turn = mat2(sunward.x, -sunward.y, sunward.y, sunward.x) / SPAN;
      vec4 form = textureGrad(grain, vec3(turn * vWorld.xz + (soft.rg - 0.5) * 0.6, isSand ? ${Grain.Sand}.0 : ${Grain.Rock}.0), turn * wx.xz, turn * wy.xz) - 0.5;
      made.tone += form.g * sure * (isSand ? 0.12 : 0.28);
      made.relief += form.r * sure * (isSand ? 0.28 : 0.38) + form.b * max(vKind.y, sure) * 0.3;
      made.tone *= 1.0 - steep;
      made.relief *= 1.0 - steep;
    }
    if (steep > 0.0) {
      // On a wall it stands upright, seen along the axis of the map that the wall looks to most
      bool isAcross = abs(normal.x) > abs(normal.z);
      const float TALL = SPAN * 1.7;
      vec4 form = textureGrad(grain, vec3((isAcross ? vWorld.zy : vWorld.xy) / TALL, ${Grain.Cliff}.0), (isAcross ? wx.zy : wx.xy) / TALL, (isAcross ? wy.zy : wy.xy) / TALL) - 0.5;
      made.tone += form.g * steep * stony * 0.5;
      made.relief += (form.r * stony * 0.75 + form.b * max(vKind.y, stony) * 0.3) * steep;
    }
    // From the usual height the picture stays as calm as it was
    float close = mix(mix(0.1, 0.45, stony), 1.0, near);
    return Detail(made.tone * close, made.relief * close);
  }

  /**
   * Spice as something that lies there: heaped up where it is thick, thin and crumbling at its rim, full of grains, a few of which glitter.
   * On average it hides as much of the sand and is as bright as the original's.
   */
  vec3 spiceOn(vec3 ground, vec3 spiced, float cover, vec4 rough) {
    float close = mix(0.15, 1.0, near);
    vec4 further = texture(grain, vec3((vWorld.xz + sunward * 0.14) / 13.0 + vWorld.y * 0.05, ${Grain.Noise}.0)), grains = texture(grain, vec3(vWorld.zx / 3.7, ${Grain.Sand}.0)) - 0.5;
    float heaped = clamp(cover + (rough.b - 0.5) * mix(1.0, 2.0, near) * cover * (1.0 - cover), 0.0, 1.0);
    float relief = (rough.b - further.b) * 1.2 + grains.b * 0.8 + grains.g * 0.25;
    vec3 color = spiced * (1.0 + clamp(relief * close, -0.4, 0.3) + (rough.a - 0.5) * 0.25 * close);
    vec2 cell = vWorld.xz * 7.0;
    float dice = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5453);
    vec2 away = fract(cell) - 0.5;
    float shine = step(0.985, dice) * max(0.0, sin(glint * 2.0 + dice * 900.0)) * smoothstep(0.25, 0.0, dot(away, away));
    return mix(ground, color + shine * vec3(0.55, 0.45, 0.3), heaped);
  }
`;

/** What the rich look makes of it: the low sun on slabs, dunes, cushions and beds of rock (Form.ts). The colours stay those of the map. */
const RELIEF_GLSL = /* glsl */ `
  ${FORM_GLSL}
  uniform bool isSnowy;
  /** How much of the form there is: it rises when it has been painted. */
  #define formed (lookRelief * isFormed)

  /** How much sand the wind has left here at the foot of a building, most on its sunny side. Vehicles are lower, and what flies has nothing below it up to this height; a roof counts as hanging too. */
  float drifted() {
    vec2 at = (vWorld.xz - sunward * 0.9 - overhead.xy) * overhead.z, far = vec2(1.9, 0.0) * overhead.z;
    if (overhead.z == 0.0 || any(lessThan(at, vec2(0.02))) || any(greaterThan(at, vec2(0.98)))) return 0.0;
    vec3 stands = texture2D(overheadWide, at).rgb;
    // Where nothing stands here, what the four beside it see is not enough for a drift
    if (stands.x < 0.002) return 0.0;
    for (int i = 0; i < 4; i++) stands += texture2D(overheadWide, at + (i < 2 ? far.xy : far.yx) * (i % 2 == 0 ? 1.0 : -1.0)).rgb;
    if (stands.x < 0.1) return 0.0;
    float height = vWorld.y - overhead.w, top = stands.y / stands.x - ${DEEPEST}.0 - height, bottom = ${TALLEST}.0 - stands.z / stands.x - height;
    return smoothstep(0.1, 1.9, stands.x) * smoothstep(1.9, 3.0, top) * (1.0 - smoothstep(3.0, 5.0, bottom));
  }

  /** lit: how much of the sun a place gets. sky: how much of the light that comes from all sides. */
  void giveForm(inout vec3 color, inout float lit, inout float sky, vec3 normal, vec4 nature, vec4 soft, vec4 rough, float bare) {
    vec2 map = vWorld.xz / mapSize;
    vec4 lie = texture(land, map), over = texture(lies, map);
    float steep = smoothstep(0.88, 0.64, normal.y) * smoothstep(0.15, 0.5, nature.g + max(vKind.y, 0.0)), high = sunDirection.y, flatly = length(sunDirection.xz), softly = max(vKind.y, 0.0);
    float gets = lit, open = sky;
    vec3 plain = color;
    if (steep < 1.0) {
      mat2 turn = mat2(sunward.x, -sunward.y, sunward.y, sunward.x);
      vec2 at = turn * vWorld.xz + (soft.rg - 0.5) * 3.0, ax = turn * wx.xz, ay = turn * wy.xz;
      bool isSoft = softly > max(nature.r, nature.g), isSand = isSoft ? isSnowy : nature.r > nature.g;
      // A bowl of dust is half as much sand as sand is, and so fine that it keeps no ripples: one has to tell it at a glance
      float much = (isSoft ? softly : isSand ? smoothstep(0.55, 0.95, nature.r - nature.g) : min(1.0, (nature.g - nature.r) * (sandOverRock == vec3(0.0) ? 1.5 : 1.0))) * bare, cover = 0.0;
      Form form = formOf(isSand ? ${Form.Sand} : isSoft ? ${Form.Soft} : ${Form.Rock}, at, ax, ay);
      if (!isSand && !isSoft) {
        // Areas of their own over the whole map, or one would see the same plates everywhere: whole rock that the wind has made smooth,
        // plates twice as large, and broken ones. Sand fills what lies low first
        float broken = smoothstep(0.3, 0.75, over.a), large = detailed > 0.5 ? smoothstep(0.42, 0.66, soft.b + (rough.r - 0.5) * 0.12) : 0.0;
        if (large > 0.01) {
          Form wide = formOf(${Form.Rock}, at.yx * vec2(0.47, -0.47) + 13.7, ax.yx * vec2(1.1, -1.1), ay.yx * vec2(1.1, -1.1)); // softer than it need be: drawn out so far its cracks would be rows of dots
          form.rise = mix(form.rise, wide.rise, large);
          form.slope = mix(form.slope, vec2(wide.slope.y, wide.slope.x) * 0.8, large);
          form.sun = mix(form.sun, 1.0, large * 0.6);
        }
        much *= mix(0.4, 1.15, broken);
        // Only at the foot of a wall: the light ring of trodden ground around it stays, which ties a building to its place
        float drift = smoothstep(0.55, 1.0, drifted()) * 0.7;
        cover = smoothstep(0.25, 0.7, max(over.g, drift * 1.3) - form.rise * 0.6 + (rough.b - 0.5) * (0.25 + 0.5 * drift)) * nature.g;
        color += sandOverRock * cover * (0.62 + 0.35 * drift);
        much *= 1.0 - 0.8 * cover;
      }
      vec2 slope = lie.xy * bare + form.slope * much;
      float shines = mix(1.0, form.sun, min(much, 1.0));
      color *= 1.0 + form.rise * much * 0.3;
      float deep = form.rise * much;
      // In open sand a single stone looks like a hole: there they lie only where many have come down together
      float strewn = over.b * (isSand ? smoothstep(0.45, 0.8, over.b) : 1.0);
      if (strewn > 0.04 && detailed > 0.5) {
        Form stones = formOf(${Form.Rubble}, at, ax, ay);
        // Where there are few they are sunk into the ground, and only the large ones look out
        float stone = smoothstep(0.02, 0.07, stones.rise - (1.0 - strewn) * 0.45);
        color = mix(color, sandOverRock == vec3(0.0) ? color * 0.5 : max(color - sandOverRock * max(nature.r, cover * 0.6) * 0.7, color * 0.55), stone);
        slope = mix(slope, stones.slope, stone);
        shines *= mix(1.0, stones.sun, smoothstep(0.25, 0.7, strewn));
      }
      float faces = clamp((high - slope.x * flatly) / (high * sqrt(1.0 + dot(slope, slope))), 0.0, 1.9);
      // Never quite black, or the shadow of a step would look like that of a soldier
      shines = max(shines * faces, 0.3);
      gets = lit * lie.z * shines;
      // What looks away from the sun gets light back from the sunny ground before it
      open = sky * (clamp(1.0 + deep * 0.5, 0.4, 1.4) + 0.35 * lit * (1.0 - min(shines, 1.0)));
    }
    if (steep > 0.0) {
      bool isAcross = abs(normal.x) > abs(normal.z);
      Form form = formOf(${Form.Cliff}, isAcross ? vWorld.zy : vWorld.xy, isAcross ? wx.zy : wx.xy, isAcross ? wy.zy : wy.xy);
      vec3 axis = isAcross ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), along = normalize(axis - normal * dot(axis, normal)), up = normalize(vec3(0.0, 1.0, 0.0) - normal * normal.y);
      float much = max(nature.g, max(softly, 0.3));
      vec3 bent = normalize(normal - (along * form.slope.x + up * form.slope.y) * much);
      color *= 1.0 + form.rise * 0.3 * steep * much;
      gets = mix(gets, lit * max(clamp(dot(bent, sunDirection) / max(dot(normal, sunDirection), 0.25), 0.0, 1.9) * mix(1.0, form.sun, much), 0.35), steep);
      open = mix(open, sky * (0.45 + 0.75 * max(bent.y, 0.0)) / (0.45 + 0.75 * normal.y) * mix(1.0, 0.7 + 0.3 * form.sun, much) * (1.0 + form.rise * 0.35), steep);
    }
    color = mix(plain, color, formed);
    lit = mix(lit, gets, formed);
    sky = mix(sky, open, formed);
  }

  /**
   * Spice as heaps that the sun stands on, with a dark side and a shadow, thin between them. It hides at least as much of the sand as the
   * original's, and like there no light of the day touches its colour: one finds it at night too.
   */
  vec3 heapsOn(vec3 ground, vec3 spiced, float cover, float amount, vec4 soft, vec4 rough, float open) {
    mat2 turn = mat2(sunward.x, -sunward.y, sunward.y, sunward.x);
    vec2 at = turn * vWorld.xz * 1.7 + (rough.ba - 0.5) * 0.5;
    Form heap = formOf(${Form.Soft}, at.yx, (turn * wx.xz * 1.7).yx, (turn * wy.xz * 1.7).yx);
    float high = sunDirection.y, flatly = length(sunDirection.xz), thick = smoothstep(0.0, 0.7, amount);
    float heaped = smoothstep(0.34, 0.72, amount * 0.72 + heap.rise * 0.55 + (soft.r - 0.5) * 0.5 + (rough.b - 0.5) * 0.5) * smoothstep(0.02, 0.2, amount);
    float shine = clamp((high - heap.slope.y * 1.5 * flatly) / (high * sqrt(1.0 + dot(heap.slope, heap.slope) * 2.0)), 0.15, 2.0);
    vec3 color = spiced * (0.34 + 0.68 * shine * open) * (1.0 + heap.rise * 0.5);
    vec2 cell = vWorld.xz * 6.0;
    float dice = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5453);
    vec2 away = fract(cell) - 0.5;
    float glitter = smoothstep(0.965, 0.99, dice) * pow(max(0.0, sin(glint * 1.6 + dice * 900.0)), 3.0) * smoothstep(0.2, 0.02, dot(away, away));
    return mix(ground, color + glitter * vec3(1.0, 0.75, 0.4) * (0.35 + 0.65 * thick), max(cover * 0.9, heaped * 0.94));
  }
`;

export const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  uniform sampler2D painted, bakedShade, spice, spicePicture;
  uniform bool isOriginal, isDrawn;
  uniform float glint;
  uniform float known; // how much the better looks know of this ground: nothing until its natures have been found
  uniform float usualSun; // how high the sun of the map stands, which that of the rich look does not
  uniform float detailed; // 0 on a machine that has no time for it: then the rich ground keeps its form, and loses stones, grain and the mixing of pictures
  // dustbowl.ini and sea.ini: seconds of the two swings, and how far they go
  const vec4 DUST_BOWL = vec4(3.0, 4.0, 0.06, 0.06), SEA = vec4(2.0, 4.0, 0.03, 0.06);
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec3 vCell; // the repetition of the picture that the triangle lies in, and whether it lies in one only
  varying vec3 vCliff; // how much of it is cliff, how much of that its upper part, and how far it leans
  varying vec4 vCover; // on a drawn map: rock, cliff, stones, dust bowl
  varying vec2 vKind; // whether it is a floor that goes on, or -1 where sand and rock meet in the picture, and how much it has of the grain of soft things; negative: people built it
  ${DETAIL_GLSL}
  ${RELIEF_GLSL}
  ${DRAWN_NATURE_GLSL}

  float chance(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
  float cloud(vec2 at) {
    vec2 i = floor(at), f = smoothstep(0.0, 1.0, fract(at));
    return mix(mix(chance(i), chance(i + vec2(1.0, 0.0)), f.x), mix(chance(i + vec2(0.0, 1.0)), chance(i + 1.0), f.x), f.y);
  }

  /** What lies here on a drawn map, with a ragged edge. */
  vec4 coverHere(out float ragged) {
    vec2 at = vWorld.xz;
    ragged = (cloud(at * 0.6) + cloud(at * 2.1) * 0.5 + cloud(at * 6.3) * 0.3) / 1.8 - 0.5;
    return smoothstep(0.4, 0.6, vCover + ragged * 0.6);
  }

  /** Of the pictures of DRAWN_PICTURES. plain: how much of what one sees in them again and again is taken out. */
  vec3 drawnPicture(vec2 at, float layer, float plain) {
    vec3 color = texture(pictures, vec3(at, layer)).rgb;
    return plain > 0.0 ? mix(color, textureLod(pictures, vec3(at, layer), 8.0).rgb, plain) : color;
  }

  /** They pass into each other; the walls of a cliff have theirs upright. */
  vec3 drawn(vec3 normal, vec4 cover, float ragged, float plain) {
    vec2 at = vWorld.xz, flatly = at / 8.0;
    vec2 side = vec2(abs(normal.x) > abs(normal.z) ? at.y : at.x, -vWorld.y) / 8.0;
    vec3 rock = drawnPicture(flatly, 1.0, plain);
    vec2 swing = DUST_BOWL.zw * sin(6.2831853 * (glint / (DUST_BOWL.xy * 2.0) + vWorld.zx * 0.03));
    vec3 color = drawnPicture(flatly, 0.0, plain);
    color = mix(color, drawnPicture(flatly + swing, 4.0, 0.0), cover.w);
    color = mix(color, rock, cover.x);
    color = mix(color, drawnPicture(flatly, 3.0, 0.0), cover.z);
    color = mix(color, mix(drawnPicture(side, 2.0, 0.0), rock, smoothstep(0.75, 0.9, normal.y)), cover.y);
    // The makers painted over their maps by hand; this is so much less than that
    return color * (0.84 + 0.3 * cloud(at * 0.045) * cloud(at * 0.11 + 7.0) + 0.1 * ragged);
  }

  void main() {
    vec2 dx = dFdx(vPicture.xy), dy = dFdy(vPicture.xy);
    vec2 spot = vPicture.xy, map = vWorld.xz / mapSize, paint = map;
    vec3 normal = normalize(vNormal);
    bool isRich = better > 0.5 && known > 0.0 && formed > 0.0 && vKind.y >= 0.0;
    bool isBetter = better > 0.5 && known > 0.0 && (detailed > 0.5 || isRich) && vKind.y >= 0.0;
    vec4 soft = vec4(0.5), rough = vec4(0.5);
    wx = dFdx(vWorld);
    wy = dFdy(vWorld);
    if (isBetter) {
      sunward = normalize(sunDirection.xz + vec2(1e-4, 0.0));
      near = smoothstep(66.0, 30.0, distance(cameraPosition, vWorld));
      if (detailed > 0.5) soft = texture(grain, vec3(vWorld.xz / 97.0, ${Grain.Noise}.0));
      rough = texture(grain, vec3(vWorld.xz / 13.0 + vWorld.y * 0.05, ${Grain.Noise}.0));
      // Edges between sand and rock, and those of painted stains, are drawn with few points: they become ragged in place of blurred
      spot += (rough.ba - 0.5) * 0.012;
      paint += (rough.ba - 0.5) * 0.5 / mapSize;
    }
    if (vCell.z > 0.5) {
      // Not across the edge of the picture: the opposite edge would shine through as a line between two pieces
      float rim = clamp(max(length(dx), length(dy)) * 0.5, 0.5 / ${PICTURE_SIZE}.0, 0.4);
      spot = vCell.xy + clamp(spot - vCell.xy, rim, 1.0 - rim);
    } else if (vCell.z < -0.5) {
      vec4 swing = vCell.z < -1.5 ? SEA : DUST_BOWL;
      spot += swing.zw * sin(6.2831853 * (glint / (swing.xy * 2.0) + vWorld.zx * 0.03));
    }
    vec4 color, nature = vec4(0.0);
    if (isDrawn) {
      float ragged;
      vec4 cover = coverHere(ragged);
      color = vec4(drawn(normal, cover, ragged, isRich ? 0.6 * formed : 0.0), 1.0);
      if (isBetter) nature = vec4(natureOfDrawn(cover), 0.5, 0.5);
    } else {
      color = isBetter && detailed > 0.5 ? pictureAt(spot, dx, dy, soft.rg) : textureGrad(pictures, vec3(spot, vPicture.z), dx, dy);
      if (color.a < 0.5) discard;
      if (isBetter) nature = textureGrad(natures, vec3(spot, vPicture.z), dx, dy);
    }
    // The form takes the place of what is painted into a floor again and again; its colour stays
    float isDust = nature.g < 0.1 && vKind.y < 0.1 ? 1.0 - smoothstep(0.6, 0.9, nature.r) : 0.0;
    float plain = isRich && !isDrawn ? 0.7 * formed * clamp(vKind.x, 0.0, 1.0) * (1.0 - isDust) : 0.0;
    if (plain > 0.0) color.rgb = mix(color.rgb, textureLod(pictures, vec3(spot, vPicture.z), 8.0).rgb, plain);
    // On a world without sand no picture has both, so there the rock too may lose what one sees again and again
    bool isBare = isRich && sandOverRock == vec3(0.0);
    if (isBare && vKind.x == 0.0 && nature.g > 0.5) color.rgb = mix(color.rgb, textureLod(pictures, vec3(spot, vPicture.z), 5.0).rgb, 0.6 * formed);
    if (isBetter) {
      if (vKind.x < 0.0) {
        nature.r = redrawEdge(color.rgb, spot, nature.r, rough.b);
        nature.g = 1.0 - nature.r;
      }
    }
    if (isOriginal) {
      vec4 wash = texture2D(painted, paint);
      color.rgb = mix(color.rgb, wash.rgb, wash.a);
    }
    float lit = isOriginal || isDrawn ? 1.0 - texture2D(bakedShade, map).r : 1.0;
    // Level ground has as much of a low sun as of a high one: so it is on the makers' own maps, where the light is baked
    if (!isOriginal) lit *= better < 0.5 ? max(dot(normal, sunDirection), 0.0) : max(dot(normal, sunDirection), 0.0) / sunDirection.y * usualSun;

    if (vCliff.x > 0.0) {
      // More than the original does: a cliff stands out from ground that one can drive on. Its upper edge is brighter, above all
      // on the side without sun, and its wall darker.
      float tilt = vCliff.z;
      float edge = vCliff.y * smoothstep(0.01, 0.1, tilt) * (1.0 - smoothstep(0.2, 0.45, tilt));
      color.rgb *= 1.0 + vCliff.x * (0.5 * edge * (1.15 - lit) - 0.3 * smoothstep(0.3, 0.7, tilt));
    }
    float sky = 1.0, amount = texture2D(spice, map).r, open = lit > 0.02 ? sunlit(vWorld, normal) : 0.0;
    if (isBetter) {
      Detail detail = Detail(0.0, 0.0);
      if (detailed > 0.5) detail = detailAt(normal, nature, dx, dy, soft);
      detail.tone *= known;
      detail.relief *= known;
      color.rgb *= 1.0 + detail.tone;
      // Under spice sand has no ripples that one would see
      lit *= 1.0 + clamp(detail.relief, -0.8, 0.8) * (1.0 - 0.7 * smoothstep(0.0, 0.4, amount));
      if (isRich) giveForm(color.rgb, lit, sky, normal, nature, soft, rough, 1.0 - 0.6 * smoothstep(0.0, 0.5, amount));
    }
    color.rgb *= lightUp(groundAmbient * sky + groundSun * lit * open, vWorld, normal);

    // The original strews thin pictures over each other, which no light touches: a stain in streaks that one finds at night too
    if (amount > 0.01) {
      vec2 at = vWorld.xz + (rough.ba - 0.5) * mix(0.3, 0.7, near);
      vec4 thick = texture2D(spicePicture, at * 0.31) + texture2D(spicePicture, at.yx * 0.23 + 0.37) + texture2D(spicePicture, vec2(at.x + at.y, at.x - at.y) * 0.13 + 0.71);
      // In its pictures about 0.4 of the sand is hidden in the middle of a field, and streaks of sand are left
      float cover = 1.0 - exp(-amount * (0.12 + thick.a * 4.5));
      if (isRich) {
        vec3 heaps = heapsOn(color.rgb, thick.rgb / 3.0, cover, amount, soft, rough, open);
        color.rgb = formed < 1.0 ? mix(spiceOn(color.rgb, thick.rgb / 3.0 * (0.6 + 0.4 * open), cover, rough), heaps, formed) : heaps;
      } else if (isBetter) {
        color.rgb = spiceOn(color.rgb, thick.rgb / 3.0 * (0.6 + 0.4 * open), cover, rough);
      } else {
        float dice = chance(floor(at * 7.0));
        float shine = step(0.985, dice) * max(0.0, sin(glint * 2.0 + dice * 900.0));
        color.rgb = mix(color.rgb, thick.rgb / 3.0 * (0.6 + 0.4 * open) + shine * 0.3, cover);
      }
    }

    vec2 edge = smoothstep(vec2(0.0), vec2(5.0), min(vWorld.xz, mapSize - vWorld.xz));
    gl_FragColor = vec4(aired(color.rgb, vWorld, 1.0) * seen(vWorld) * edge.x * edge.y, 1.0);
  }
`;

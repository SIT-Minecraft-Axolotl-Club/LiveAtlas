import * as T from './vendor/three.module.js';

const frames = [
 // hour, zenithRGB, midRGB, scatterRGB, azimuth, elevation, shadow channel, ambient RGB, direct RGB, horizon, night strength
 [0,   [.022,.042,.105], [.072,.118,.225], [.48,.60,.82], 145, 42, 2, [.23,.29,.40], [.11,.14,.22], 0x35445f, 1],
 [4.5, [.038,.066,.142], [.122,.172,.285], [.52,.58,.76],  12, 12, 0, [.24,.29,.41], [.07,.09,.15], 0x4c5773, .95],
 [6,   [.210,.335,.580], [.510,.565,.715], [1.0,.67,.44],  12, 13, 0, [.53,.55,.64], [.68,.38,.19], 0xd6b3a3, .19],
 [8.2, [.180,.415,.745], [.495,.700,.875], [1.0,.90,.72],  26, 26, 0, [.65,.73,.81], [.53,.43,.29], 0xc8cec8, 0],
 [12,  [.135,.370,.725], [.430,.675,.895], [1.0,.96,.88],  86, 65, 1, [.67,.74,.82], [.53,.50,.41], 0xc8d8e5, 0],
 [15.5,[.165,.395,.720], [.485,.695,.875], [1.0,.88,.68], 145, 42, 2, [.64,.70,.79], [.61,.52,.37], 0xcbd5da, 0],
 [17.7,[.185,.275,.495], [.545,.465,.575], [1.0,.56,.30], 186, 13, 3, [.54,.55,.63], [.84,.49,.25], 0xdfb49e, .06],
 [19.3,[.082,.122,.258], [.275,.258,.405], [.94,.46,.32], 193,  2, 3, [.36,.39,.52], [.23,.11,.065],0x9b899b, .56],
 [21,  [.028,.050,.122], [.092,.142,.255], [.50,.62,.84], 174, 24, 3, [.24,.30,.40], [.10,.13,.19], 0x43536c, 1],
 [24,  [.022,.042,.105], [.072,.118,.225], [.48,.60,.82], 145, 42, 2, [.23,.29,.40], [.11,.14,.22], 0x35445f, 1]
];
const quadChannels = [new T.Vector4(1,0,0,0), new T.Vector4(0,1,0,0), new T.Vector4(0,0,1,0), new T.Vector4(0,0,0,1)];
const lerp = (a, b, t) => a + (b - a) * t;
export function timeText(hour) {
 const m = Math.round(hour * 60) % 1440;
 return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

// Bake one seamless 256x256 multi-channel tileable FBM noise texture once at startup.
// R: cumulus macro, G: billow detail, B: cirrus & lunar maria, A: soft haze/Milky Way.
let cachedNoise = null;
function getSkyNoise() {
 if (cachedNoise) return cachedNoise;
 const size = 256;
 const data = new Uint8Array(size * size * 4);
 const hash = (x, y, seed) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
 };
 const periodic = (u, v, freq, seed) => {
  const gx = u * freq, gy = v * freq;
  const x0 = Math.floor(gx) % freq, y0 = Math.floor(gy) % freq;
  const x1 = (x0 + 1) % freq, y1 = (y0 + 1) % freq;
  const fx = gx - Math.floor(gx), fy = gy - Math.floor(gy);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed), b = hash(x1, y0, seed);
  const c = hash(x0, y1, seed), d = hash(x1, y1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
 };
 for (let y = 0; y < size; y++) {
  const v = y / size;
  for (let x = 0; x < size; x++) {
   const u = x / size;
   const r = periodic(u, v, 4, 11) * .56 + periodic(u, v, 8, 23) * .30 + periodic(u, v, 16, 37) * .14;
   const g = periodic(u, v, 8, 41) * .50 + periodic(u, v, 16, 53) * .32 + periodic(u, v, 32, 67) * .18;
   const b = periodic(u, v, 6, 71) * .45 + periodic(u, v, 16, 83) * .35 + periodic(u, v, 32, 97) * .20;
   const a = periodic(u, v, 4, 107) * .60 + periodic(u, v, 12, 113) * .40;
   const o = (y * size + x) * 4;
   data[o] = r * 255;
   data[o + 1] = g * 255;
   data[o + 2] = b * 255;
   data[o + 3] = a * 255;
  }
 }
 const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
 tex.wrapS = tex.wrapT = T.RepeatWrapping;
 tex.magFilter = T.LinearFilter;
 tex.minFilter = T.LinearMipmapLinearFilter;
 tex.generateMipmaps = true;
 tex.needsUpdate = true;
 cachedNoise = tex;
 return tex;
}

export async function createDaylight(scene, hemi, sun, ground, world) {
 const u = {
  east: { value: new T.Vector3(1, 0, 0) },
  lightDir: { value: new T.Vector3(0, 1, 0) },
  moon: { value: 0 },
  zenith: { value: new T.Vector3() },
  midSky: { value: new T.Vector3() },
  scatterColor: { value: new T.Vector3() },
  horizon: { value: new T.Color() },
  sunTint: { value: new T.Vector3() },
  ambTint: { value: new T.Vector3() },
  cloudOffset: { value: new T.Vector2() },
  drift: { value: 0 },
  noiseTex: { value: getSkyNoise() }
 };
 const sky = new T.Mesh(new T.SphereGeometry(4600, 36, 18), new T.ShaderMaterial({
  side: T.BackSide,
  depthWrite: false,
  uniforms: u,
  vertexShader: 'varying vec3 ray; void main() { ray = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
   varying vec3 ray;
   uniform sampler2D noiseTex;
   uniform vec3 east, lightDir, zenith, midSky, scatterColor, horizon, sunTint, ambTint;
   uniform vec2 cloudOffset;
   uniform float moon, drift;

   float starHash(vec3 p) {
    p = fract(p * vec3(443.8975, 397.2973, 491.1871));
    p += dot(p, p.yxz + 19.19);
    return fract((p.x + p.y) * p.z);
   }

   vec3 starLayer(vec3 dir, float scale, float threshold, float sizeCore, float brightness) {
    vec3 cell = floor(dir * scale);
    vec3 f = fract(dir * scale) - .5;
    float rnd = starHash(cell);
    if (rnd <= threshold) return vec3(0.);
    vec3 jitter = vec3(starHash(cell + 1.7), starHash(cell + 3.1), starHash(cell + 5.9)) - .5;
    float d = length(f - jitter * .54);
    float mag = smoothstep(threshold, 1.0, rnd);
    float core = smoothstep(sizeCore, sizeCore * .24, d);
    float halo = exp(-d * 8.5) * .36 * mag;
    float twinkle = .78 + .22 * sin(drift * (1.2 + mag * 2.6) + rnd * 62.83);
    vec3 tint = mix(vec3(.74, .85, 1.0), vec3(1.0, .92, .78), starHash(cell + 9.3));
    return tint * (core * (.45 + .65 * mag) + halo) * twinkle * brightness;
   }

   void main() {
    vec3 sight = normalize(ray);
    float up = sight.y;
    float h = max(up, 0.);

    // Smooth Rayleigh sky dome gradient from horizon fog -> midSky -> zenith
    vec3 col = mix(horizon, midSky, smoothstep(0., .32, pow(h, .78)));
    col = mix(col, zenith, smoothstep(.20, .88, h));

    // Mie forward-scattering solar/lunar glow locked strictly to lightDir
    float mu = dot(sight, lightDir);
    float muPos = max(0., mu);
    float lowSun = 1. - smoothstep(.04, .58, max(0., lightDir.y));
    float horizonBand = exp(-h * 4.4);
    float wideGlow = pow(muPos, mix(5.0, 2.6, lowSun));
    float tightGlow = pow(muPos, mix(26.0, 12.0, lowSun));
    float glowAmt = mix(wideGlow * (.20 + .42 * lowSun) + tightGlow * (.26 + .32 * lowSun),
                        pow(muPos, 10.0) * .16 + pow(muPos, 56.0) * .18, moon);
    col = mix(col, scatterColor, clamp(glowAmt * (0.55 + 0.55 * horizonBand), 0., .82));

    // Crisp multi-layer midnight starfield & seamless Milky Way (zero cost in daytime)
    float nightVis = smoothstep(.08, .75, moon) * smoothstep(.02, .20, up);
    if (nightVis > .005) {
     float moonMask = 1. - smoothstep(.94, .996, muPos);
     vec3 stars = starLayer(sight, 84.0, .964, .24, 1.25)
                + starLayer(sight, 148.0, .952, .29, .78);
     col += stars * nightVis * moonMask;

     // Seamless galactic Milky Way projected onto galactic tangent plane
     vec3 galN = normalize(vec3(.55, .36, -.75));
     vec3 galT = normalize(cross(vec3(0., 1., 0.), galN));
     vec3 galB = cross(galN, galT);
     float galPlane = abs(dot(sight, galN));
     float mw = exp(-galPlane * galPlane * 14.0);
     vec2 mwUV = vec2(dot(sight, galT), dot(sight, galB)) * 1.45 + vec2(.31, .17);
     float dust = texture2D(noiseTex, mwUV).a * (.55 + .45 * texture2D(noiseTex, mwUV * 2.3).b);
     col += vec3(.26, .33, .50) * mw * dust * nightVis * moonMask * .52;
    }

    // Realistic sun & moon discs centered on exact lightDir (zero elevation/azimuth drift)
    if (mu > .82) {
     vec3 north = cross(lightDir, east);
     vec2 local = vec2(dot(sight, east), dot(sight, north));
     float radius = mix(.0155, .0215, moon);
     vec2 discUV = local / radius;
     float r = length(discUV);

     // Daytime / twilight sun: limb darkening + bright inner core + soft atmospheric corona
     float dayVis = (1. - moon) * smoothstep(-.018, .025, up);
     if (dayVis > .005) {
      vec3 sunWarm = mix(vec3(1.0, .68, .35), vec3(1.0, .98, .90), smoothstep(.04, .45, lightDir.y));
      float corona = exp(-r * 1.55) * .62 + exp(-r * .36) * .22;
      col = mix(col, sunWarm, clamp(corona * dayVis, 0., .92));
      if (r < 1.15) {
       float edge = 1. - smoothstep(.88, 1.06, r);
       float limb = pow(max(0., 1. - min(1., r * r)), .34);
       vec3 core = mix(sunWarm * .95, vec3(1.0, 1.0, .97), limb * .82);
       col = mix(col, core, edge * dayVis);
      }
     }

     // Nighttime moon: natural lunar maria + spherical limb shading + delicate silver halo
     float moonVis = smoothstep(.05, .45, moon) * smoothstep(-.015, .035, up);
     if (moonVis > .005) {
      float halo = exp(-r * 1.10) * .28 + exp(-r * .28) * .09;
      col += vec3(.58, .70, .90) * halo * moonVis;
      if (r < 1.12) {
       float edge = 1. - smoothstep(.88, 1.04, r);
       float limb = sqrt(max(0., 1. - min(1., r * r)));
       vec4 mTex = texture2D(noiseTex, discUV * .36 + vec2(.37, .43));
       float maria = smoothstep(.34, .66, mTex.r * .65 + mTex.b * .35);
       float craters = .92 + .14 * mTex.g;
       float shade = clamp(.42 + .64 * (limb * .80 + discUV.x * .24 - discUV.y * .14), .24, 1.06);
       vec3 lunar = vec3(.92, .94, .97) * (1. - .28 * maria) * craters * shade;
       col = mix(col, lunar, edge * moonVis);
      }
     }
    }

    // Fast 3-tap moving multi-layer clouds (swift on time-slider drag, gentle ambient drift)
    float cloudFade = smoothstep(.018, .17, up);
    if (cloudFade > .005) {
     vec2 domeUV = sight.xz / (up + .145) * .25;
     vec2 uv1 = domeUV * .42 + vec2(.14, .29) + cloudOffset;
     vec2 uv2 = domeUV * 1.55 + vec2(.51, .17) + cloudOffset * 1.42;
     vec4 n1 = texture2D(noiseTex, uv1);
     vec4 n2 = texture2D(noiseTex, uv2 + n1.rg * .055);
     float cumulus = smoothstep(.46, .72, n1.r * .62 + n2.g * .38);
     float cirrus = smoothstep(.56, .84, n2.b * .65 + n1.g * .35) * .24;
     float density = clamp(cumulus + cirrus * (1. - cumulus * .72), 0., 1.);
     if (density > .005) {
      float nSun = texture2D(noiseTex, uv1 + lightDir.xz * .019).r;
      float lit = clamp(.58 + (n1.r - nSun) * 2.35 + (n2.g - .5) * .28 + up * .16, .18, 1.0);
      float silver = pow(muPos, 6.0) * (1. - density * .52) * (1. - moon * .72);

      vec3 dayBase = mix(ambTint * .96, vec3(1.0, 1.0, 1.0), .58);
      vec3 dayLit = mix(vec3(1.0, .99, .97), scatterColor, lowSun * .78);
      vec3 cloudShadow = mix(mix(midSky * .86, dayBase * .75, .52), vec3(.07, .11, .19), moon);
      vec3 cloudBright = mix(dayLit, vec3(.28, .35, .50), moon);
      vec3 cloudCol = mix(cloudShadow, cloudBright, lit);
      cloudCol += scatterColor * silver * (.34 + .44 * lowSun);
      cloudCol = mix(horizon, cloudCol, smoothstep(.02, .24, up));
      float alpha = density * cloudFade * mix(.88, .36, moon);
      col = mix(col, cloudCol, alpha);
     }
    }

    gl_FragColor = vec4(mix(horizon, col, smoothstep(-.012, .055, up)), 1.);
   }
  `
 }));
 sky.renderOrder = 9;
 scene.add(sky);

 const direction = new T.Vector3(), ambient = new T.Vector3(), direct = new T.Vector3();
 const weights = new T.Vector4(), fog = new T.Color(), endFog = new T.Color();
 const tmpA = new T.Vector3(), tmpB = new T.Vector3();
 let previous = -1, lastDrift = -1;

 function set(hour, driftSeconds = 0, idle = false) {
  u.cloudOffset.value.set(hour * .21 + driftSeconds * .0020, hour * .06 + driftSeconds * .0006);
  u.drift.value = driftSeconds;
  if (hour === previous) {
   // When completely idle, step cloud drift gently at ~1 FPS so GPU rests near 0% and never stalls.
   const interval = idle ? 1.1 : .03;
   const moved = Math.abs(driftSeconds - lastDrift) >= interval;
   if (moved) lastDrift = driftSeconds;
   return moved;
  }
  previous = hour;
  lastDrift = driftSeconds;
  const i = frames.findIndex((s, idx) => idx > 0 && hour <= s[0]);
  const a = frames[Math.max(0, i - 1)], b = frames[i < 0 ? frames.length - 1 : i];
  let t = (hour - a[0]) / (b[0] - a[0]);
  t = Math.min(1, Math.max(0, t));
  t = t * t * (3 - 2 * t);

  const az = lerp(a[4], b[4], t) * Math.PI / 180;
  const el = lerp(a[5], b[5], t) * Math.PI / 180;
  direction.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  ambient.fromArray(a[7]).lerp(tmpB.fromArray(b[7]), t);
  direct.fromArray(a[8]).lerp(tmpB.fromArray(b[8]), t);
  weights.copy(quadChannels[a[6]]).lerp(quadChannels[b[6]], t);
  fog.setHex(a[9]).lerp(endFog.setHex(b[9]), t);
  const night = lerp(a[10], b[10], t);

  u.east.value.set(direction.z, 0, -direction.x).normalize();
  u.lightDir.value.copy(direction);
  u.moon.value = night;
  u.zenith.value.fromArray(a[1]).lerp(tmpA.fromArray(b[1]), t);
  u.midSky.value.fromArray(a[2]).lerp(tmpA.fromArray(b[2]), t);
  u.scatterColor.value.fromArray(a[3]).lerp(tmpA.fromArray(b[3]), t);
  u.sunTint.value.copy(direct);
  u.ambTint.value.copy(ambient);
  u.horizon.value.copy(fog).convertLinearToSRGB();

  world.setLight(direction, ambient, direct, weights, night);
  scene.fog.color.copy(fog);
  scene.background.copy(fog);
  ground.material.color.copy(fog).multiplyScalar(.82);
  hemi.color.setRGB(ambient.x, ambient.y, ambient.z, T.SRGBColorSpace);
  hemi.intensity = 2.15;
  hemi.groundColor.setRGB(ambient.x * .61, ambient.y * .59, ambient.z * .58, T.SRGBColorSpace);
  sun.position.copy(direction).multiplyScalar(800);
  sun.color.setRGB(direct.x, direct.y, direct.z, T.SRGBColorSpace);
  sun.intensity = 3.5;
  return true;
 }
 return { sky, set };
}

// Deepfield (helmstudio code-styles pack, Apache-2.0): deep space drawn live: a field of stars, a nebula of layered
// noise, planets made in the shader, the camera drifting slowly through it. The starter page: it already builds the
// chosen scene, moves the camera, turns the planets and lights the user's title and lines; the writer changes the
// scene and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts load, TEXTS(t), EV. three.js is lib/three.module.min.js (the workspace puts it there).
// Shader time is always wrapped (t mod a period, as an angle) so float noise stays exact in long shots.
import * as THREE from "./lib/three.module.min.js";

const helm = {};
window.helm = helm;
// palette roles: deep (the void), a and b (nebula gas), c (cold dust), star (white point), glow (light, atmosphere)
const PALETTES = {
  Glacier: { deep: "#02050B", a: "#2467A8", b: "#7ED3E6", c: "#2A1E5C", star: "#E2F2FF", glow: "#8FD8FF" },
  Ember: { deep: "#070407", a: "#B5392A", b: "#F2A65A", c: "#3A1A4E", star: "#FFEBD6", glow: "#FFB070" },
  Orchid: { deep: "#050310", a: "#8E3AA6", b: "#F07FB8", c: "#1E2C6E", star: "#F5E8FF", glow: "#FF9BD2" },
  Verdigris: { deep: "#020806", a: "#1C7D6E", b: "#BEE27E", c: "#272456", star: "#EAFFF3", glow: "#A8F5C4" },
};
const ROCK = { sea: "#15344F", land: "#7A6248", ice: "#EEF3F6" };
const DUNE = { sea: "#3A2B28", land: "#B07A4F", ice: "#E8DDD0" };
const GREY = { sea: "#4A4B50", land: "#86878C", ice: "#C4C5C9" };
// scenes: the sun's direction, the bodies (r radius, at centre, spin rad/s, orbit around another body), the camera's
// move (from → to over the shot, eased) in scene units
const SCENES = {
  "Planet rise": {
    sun: [-0.9, 0.3, -0.7],
    bodies: [{ kind: "rock", r: 70, at: [0, -84, -150], spin: 0.006, tilt: 1.2, look: ROCK, atm: true }],
    cam: { from: [0, 0, 0], fromLook: [0, 30, -100], to: [0, 2, -10], toLook: [0, -1, -100] },
  },
  "Ringed giant": {
    sun: [-0.95, 0.3, 0.15],
    bodies: [
      { kind: "gas", r: 38, at: [40, -14, -200], spin: 0.01, ring: [1.35, 2.3], atm: true },
      { kind: "rock", r: 4, orbit: { of: 0, r: 78, a0: 2.2, sweep: 0.5, tilt: 0.12 }, spin: 0.02, look: GREY },
    ],
    cam: { from: [0, 0, 0], fromLook: [12, -2, -150], to: [-18, 8, -20], toLook: [24, 0, -150] },
  },
  "Twin moons": {
    sun: [0.8, 0.2, -0.4],
    bodies: [
      { kind: "rock", r: 26, at: [-30, -6, -150], spin: 0.008, look: DUNE, atm: true },
      { kind: "rock", r: 7, orbit: { of: 0, r: 52, a0: 0.9, sweep: 1.0, tilt: 0.2 }, spin: 0.015, look: GREY },
      { kind: "rock", r: 3.5, orbit: { of: 0, r: 85, a0: 3.6, sweep: 0.45, tilt: -0.1 }, spin: 0.02, look: GREY },
    ],
    cam: { from: [0, 0, 0], fromLook: [-10, 0, -150], to: [6, 4, -25], toLook: [-18, -2, -150] },
  },
  "Nebula drift": {
    sun: [0.35, 0.1, -1],
    bodies: [{ kind: "rock", r: 5, at: [-34, 10, -260], spin: 0.01, look: DUNE, atm: true }],
    cam: { from: [0, 0, 0], fromLook: [0, 0, -100], to: [0, 0, -60], toLook: [8, 3, -160] },
  },
};
const TITLE = "DeepTitle", LINE = "DeepLine";

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x) => Math.min(1, Math.max(0, x));
const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const col = (hex) => new THREE.Color(hex);
const wrap = (t, period) => ((t % period) / period) * Math.PI * 2; // shader time as an angle: never a big float

// value noise and fbm, shared by the nebula and the planets
const NOISE = `
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
`;

// the sky: a sphere around the camera; a warped fbm nebula strongest along a band, cut by dust lanes
const SKY = {
  vertex: "varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragment: `uniform vec3 deep, ca, cb, cc, band, seedOff, loopOff; uniform float amount; varying vec3 vDir;
    ${NOISE}
    void main() {
      vec3 d = normalize(vDir), p = d * 2.2 + seedOff + loopOff;
      float w = fbm(p + 1.6 * vec3(fbm(p + 3.1), fbm(p + 7.7), fbm(p + 1.3)));
      float inBand = exp(-pow(dot(d, band) / 0.5, 2.0));
      float dens = smoothstep(0.38, 0.85, w) * mix(0.25, 1.0, inBand);
      float dust = smoothstep(0.48, 0.72, fbm(p * 2.6 + 11.0));
      vec3 c = mix(cc, ca, smoothstep(0.35, 0.68, w));
      c = mix(c, cb, smoothstep(0.6, 0.85, w) * inBand);
      gl_FragColor = vec4(deep + c * dens * amount * 1.4 * (1.0 - 0.75 * dust), 1.0);
    }`,
};
// stars: one draw of points; far ones keep their size, near ones grow as the camera passes (parallax)
const STARS = {
  vertex: `attribute float size, phase, near; attribute vec3 tint; uniform float ss, tw; varying vec3 vTint;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float s = near > 0.5 ? size * 160.0 / -mv.z : size;
      float k = floor(mod(phase * 7.0, 3.0)) + 1.0; // whole turns: the twinkle loops with the wrapped time
      vTint = tint * (0.82 + 0.18 * sin(phase + k * tw)) * min(s, 1.0);
      gl_PointSize = max(s, 1.0) * 3.0 * ss;
    }`,
  fragment: `varying vec3 vTint;
    void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard;
      gl_FragColor = vec4(vTint * (exp(-r * r * 22.0) * 1.8 + exp(-r * r * 5.0) * 0.18), 1.0); }`,
};
// a planet: its surface from noise in its own space (it turns with the mesh), lit by the sun, an atmosphere rim
const PLANET = {
  vertex: `varying vec3 vObj, vN, vWorld;
    void main() { vObj = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragment: `uniform vec3 sunDir, c1, c2, c3, atm, seedOff; uniform float gas, hasAtm; varying vec3 vObj, vN, vWorld;
    ${NOISE}
    void main() {
      vec3 n = normalize(vObj), c;
      if (gas < 0.5) {
        float h = fbm(n * 2.5 + seedOff), land = smoothstep(0.5, 0.54, h);
        c = mix(c1 * (0.7 + 0.6 * h), c2 * (0.55 + 0.9 * fbm(n * 9.0 + seedOff)), land);
        c = mix(c, c3, smoothstep(0.86, 0.92, abs(n.y) + 0.12 * h));
      } else {
        float b = n.y * 7.0 + 2.2 * fbm(n * vec3(2.0, 7.0, 2.0) + seedOff);
        c = mix(c1, c2, 0.5 + 0.5 * sin(b * 3.0));
        c = mix(c, c3, smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(b * 1.3 + 1.0)));
      }
      vec3 N = normalize(vN), V = normalize(cameraPosition - vWorld);
      float l = dot(N, sunDir), rim = pow(1.0 - max(dot(N, V), 0.0), 5.0);
      gl_FragColor = vec4(c * (smoothstep(-0.06, 0.4, l) * 1.15 + 0.02) + hasAtm * atm * rim * smoothstep(-0.25, 0.45, l) * 0.9, 1.0);
    }`,
};
// the halo just outside the limb: the back faces of a slightly bigger shell, added on
const HALO = {
  vertex: PLANET.vertex,
  fragment: `uniform vec3 sunDir, atm; varying vec3 vObj, vN, vWorld;
    void main() { vec3 N = normalize(vN), V = normalize(cameraPosition - vWorld);
      float f = smoothstep(0.0, 0.45, -dot(N, V)) * smoothstep(-0.3, 0.5, dot(N, sunDir));
      gl_FragColor = vec4(atm * f * f * 0.9, 1.0); }`,
};
// a ring: bands from noise along the radius, dark where the planet's shadow falls
const RING = {
  vertex: PLANET.vertex,
  fragment: `uniform vec3 sunDir, c1, c2, centre, seedOff; uniform float inner, outer, R; varying vec3 vObj, vN, vWorld;
    ${NOISE}
    void main() {
      float r = (length(vObj.xy) - inner) / (outer - inner);
      float bands = noise(vec3(r * 60.0, seedOff.x, 0.0)) * 0.6 + noise(vec3(r * 14.0, seedOff.y, 0.0)) * 0.4;
      float a = smoothstep(0.0, 0.04, r) * smoothstep(1.0, 0.92, r) * (0.25 + 0.75 * bands) * (1.0 - 0.8 * smoothstep(0.55, 0.6, r) * smoothstep(0.66, 0.61, r));
      vec3 oc = centre - vWorld; float tca = dot(oc, sunDir);
      float shade = (tca > 0.0 && dot(oc, oc) - tca * tca < R * R) ? 0.06 : 1.0;
      gl_FragColor = vec4(mix(c1, c2, bands) * shade, a * 0.85);
    }`,
};
// the lens: a soft glow from the blurred mips, an edge fringe when dreaming, a vignette, then the tone map
const POST = {
  vertex: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragment: `uniform sampler2D tColor; uniform float glow, fringe; varying vec2 vUv;
    void main() {
      vec2 d = vUv - 0.5;
      vec3 c = vec3(texture2D(tColor, vUv - d * fringe).r, texture2D(tColor, vUv).g, texture2D(tColor, vUv + d * fringe).b);
      vec3 g = textureLod(tColor, vUv, 3.0).rgb * 0.25 + textureLod(tColor, vUv, 5.0).rgb * 0.35 + textureLod(tColor, vUv, 7.0).rgb * 0.4;
      c += max(g - 0.08, 0.0) * glow;
      c *= 1.0 - 0.5 * smoothstep(0.45, 1.0, length(d * vec2(1.0, 0.8)) * 1.5);
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
// text on a quad: a soft sweep reveals it left to right, then it fades
const TEXT = {
  vertex: "varying vec2 vUv; void main() { vUv = uv; gl_Position = modelMatrix * vec4(position.xy, 0.0, 1.0); }",
  fragment: `uniform sampler2D map; uniform float opacity, reveal; varying vec2 vUv;
    void main() { vec4 c = texture2D(map, vUv); gl_FragColor = vec4(c.rgb, c.a * opacity * smoothstep(reveal, reveal - 0.12, vUv.x)); }`,
};

// one line of text drawn into a full-width strip (pixel for pixel on screen), fitted to `fit` of the width
function strip(text, { font, size, track, color, glow, W, H, fit }) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = Math.round(size * 2.4);
  const x = c.getContext("2d");
  x.font = `${size}px ${font}`;
  x.letterSpacing = `${size * track}px`;
  while (x.measureText(text).width > W * fit && size > 10) {
    size *= 0.94;
    x.font = `${size}px ${font}`;
    x.letterSpacing = `${size * track}px`;
  }
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillStyle = color;
  x.shadowColor = glow;
  x.shadowBlur = size * 0.5;
  x.fillText(text, W / 2 + (size * track) / 2, c.height / 2); // letter spacing pads the right: centre the ink
  x.shadowBlur = 0;
  x.fillText(text, W / 2 + (size * track) / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: tex }, opacity: { value: 0 }, reveal: { value: 0 } },
    vertexShader: TEXT.vertex, fragmentShader: TEXT.fragment, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, (2 * c.height) / H), mat);
  mesh.renderOrder = 1;
  return mesh;
}

async function setup() {
  const cfg = await (await fetch("helm.json")).json();
  const o = cfg.options || {};
  const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, ss = cfg.supersample || 1;
  document.fonts.add(await new FontFace(TITLE, "url(fonts/LexendExa-Light.ttf)").load());
  document.fonts.add(await new FontFace(LINE, "url(fonts/Jura-Medium.ttf)").load());
  const S = SCENES[o.scene] || SCENES["Planet rise"], P = PALETTES[o.palette] || PALETTES.Glacier;
  const nebula = o.nebula ?? 0.6, drift = o.drift ?? 0.4, dream = !!o.dream, count = Math.round((o.stars || 12) * 1000);
  const title = String((cfg.texts && cfg.texts.title) || "").trim();
  const lines = [].concat((cfg.texts && cfg.texts.lines) || []).map(String).map((s) => s.trim()).filter(Boolean);
  const r = rng(cfg.seed || 1);
  const seedOff = () => new THREE.Vector3(r() * 40, r() * 40, r() * 40);

  const c = document.getElementById("c");
  const renderer = new THREE.WebGLRenderer({ canvas: c, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss);
  renderer.setSize(W, H);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene();
  // a tall frame widens the lens so the planets still fit
  const fov = (2 * Math.atan(Math.tan((20 * Math.PI) / 180) * Math.max(1, Math.sqrt(16 / 9 / (W / H)))) * 180) / Math.PI;
  const camera = new THREE.PerspectiveCamera(fov, W / H, 0.5, 6000);
  const sunDir = v3(S.sun).normalize();

  const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 64, 32), new THREE.ShaderMaterial({
    uniforms: { deep: { value: col(P.deep) }, ca: { value: col(P.a) }, cb: { value: col(P.b) }, cc: { value: col(P.c) },
      band: { value: new THREE.Vector3(r() * 0.5 - 0.25, 1, r() * 0.4).normalize() }, seedOff: { value: seedOff() },
      loopOff: { value: new THREE.Vector3() }, amount: { value: nebula } },
    vertexShader: SKY.vertex, fragmentShader: SKY.fragment, side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);

  // stars: 85 % on a far shell, the rest scattered near the camera's path
  const pos = new Float32Array(count * 3), size = new Float32Array(count), phase = new Float32Array(count),
    near = new Float32Array(count), tint = new Float32Array(count * 3);
  const white = col(P.star), warm = col("#FFD2A1"), cold = col("#A9C8FF"), tmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const isNear = r() < 0.15, u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const d = isNear ? 40 + r() * 500 : 2400 + r() * 300;
    pos.set([Math.cos(a) * s * d, u * d, Math.sin(a) * s * d - (isNear ? 60 : 0)], i * 3);
    const b = Math.pow(r(), 6); // most stars faint, a few bright
    size[i] = isNear ? 0.6 + r() * 1.2 : 0.7 + b * 2.6;
    near[i] = isNear ? 1 : 0;
    phase[i] = r() * Math.PI * 2;
    const k = r();
    tmp.copy(white).lerp(k < 0.5 ? warm : cold, Math.abs(k - 0.5) * 1.2).multiplyScalar(0.35 + b * 2.2);
    tint.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("size", new THREE.BufferAttribute(size, 1));
  g.setAttribute("phase", new THREE.BufferAttribute(phase, 1));
  g.setAttribute("near", new THREE.BufferAttribute(near, 1));
  g.setAttribute("tint", new THREE.BufferAttribute(tint, 3));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { ss: { value: ss }, tw: { value: 0 } },
    vertexShader: STARS.vertex, fragmentShader: STARS.fragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  stars.frustumCulled = false;
  scene.add(stars);

  // the sun: a glow far out along its direction (seen only when the camera faces it)
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: (() => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 256;
    const x = cv.getContext("2d"), gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, "#ffffff");
    gr.addColorStop(0.05, "#ffffff");
    gr.addColorStop(0.12, P.glow + "66");
    gr.addColorStop(0.4, P.glow + "14");
    gr.addColorStop(1, P.glow + "00");
    x.fillStyle = gr;
    x.fillRect(0, 0, 256, 256);
    const tx = new THREE.CanvasTexture(cv);
    tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  })(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  sun.scale.setScalar(300);
  scene.add(sun);

  // the bodies
  const sphere = new THREE.SphereGeometry(1, 128, 64);
  const bodies = S.bodies.map((b) => {
    const look = b.look || { sea: P.b, land: "#E2D3B8", ice: P.a };
    const m = new THREE.Mesh(sphere, new THREE.ShaderMaterial({
      uniforms: { sunDir: { value: sunDir }, c1: { value: col(b.kind === "gas" ? "#A89A82" : look.sea) },
        c2: { value: col(b.kind === "gas" ? P.b : look.land).multiplyScalar(b.kind === "gas" ? 0.6 : 1) },
        c3: { value: col(b.kind === "gas" ? P.a : look.ice).multiplyScalar(b.kind === "gas" ? 0.6 : 1) },
        atm: { value: col(P.glow) }, seedOff: { value: seedOff() }, gas: { value: b.kind === "gas" ? 1 : 0 }, hasAtm: { value: b.atm ? 1 : 0 } },
      vertexShader: PLANET.vertex, fragmentShader: PLANET.fragment }));
    m.scale.setScalar(b.r);
    m.rotation.set(b.tilt || 0, 0, (r() - 0.5) * 0.5); // a tilted axis
    const group = new THREE.Group();
    group.add(m);
    if (b.atm) {
      const halo = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: { sunDir: { value: sunDir }, atm: { value: col(P.glow) } },
        vertexShader: HALO.vertex, fragmentShader: HALO.fragment, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.scale.setScalar(b.r * 1.07);
      group.add(halo);
    }
    if (b.ring) {
      const [i0, i1] = b.ring;
      const ring = new THREE.Mesh(new THREE.RingGeometry(b.r * i0, b.r * i1, 256, 1), new THREE.ShaderMaterial({
        uniforms: { sunDir: { value: sunDir }, c1: { value: col("#9C9180") }, c2: { value: col(P.b).lerp(col("#ffffff"), 0.5) },
          centre: { value: v3(b.at) }, seedOff: { value: seedOff() }, inner: { value: b.r * i0 }, outer: { value: b.r * i1 }, R: { value: b.r } },
        vertexShader: RING.vertex, fragmentShader: RING.fragment, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
      ring.rotation.set(-Math.PI / 2 + 0.22, 0, 0.3);
      group.add(ring);
    }
    if (b.at) group.position.set(...b.at);
    scene.add(group);
    return { ...b, group, mesh: m };
  });

  // the lens pass: the scene goes into a target with mips (the glow reads them)
  const target = new THREE.WebGLRenderTarget(Math.round(W * ss), Math.round(H * ss),
    { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const post = new THREE.ShaderMaterial({ uniforms: { tColor: { value: target.texture }, glow: { value: dream ? 1.1 : 0.45 },
    fringe: { value: dream ? 0.006 : 0 } }, vertexShader: POST.vertex, fragmentShader: POST.fragment, depthTest: false, depthWrite: false });
  const front = new THREE.Scene();
  front.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // the texts, timed in fractions of the shot: the lines one after another, then the title holds to the end
  const Wp = Math.round(W * ss), Hp = Math.round(H * ss), items = [];
  const lineSpan = lines.length ? [0.08, 0.56] : null, titleFrom = lines.length ? 0.6 : 0.3;
  lines.forEach((text, i) => {
    const share = (lineSpan[1] - lineSpan[0]) / lines.length;
    const mesh = strip(text, { font: LINE, size: Hp * 0.034, track: 0.08, color: "#E8EEF5", glow: P.glow + "66", W: Wp, H: Hp, fit: 0.86 });
    mesh.position.y = -0.72;
    items.push({ text, mesh, from: (lineSpan[0] + share * i) * DUR, to: (lineSpan[0] + share * (i + 0.92)) * DUR });
  });
  if (title) {
    const mesh = strip(title.toUpperCase(), { font: TITLE, size: Hp * 0.075, track: 0.32, color: "#F4F8FF", glow: P.glow, W: Wp, H: Hp, fit: 0.82 });
    mesh.position.y = 0.5;
    items.push({ text: title, mesh, from: titleFrom * DUR, to: 0.97 * DUR, title: true });
  }
  for (const it of items) front.add(it.mesh);

  Object.assign(helm, { cfg, W, H, DUR, renderer, scene, camera, target, front, flat, sky, stars, sun, sunDir, bodies, S,
    drift, dream, items });
  window.DUR = DUR;
  window.EV = items.map((it) => ({ t: it.from, type: it.title ? "swell" : "chime" }));
  window.READY = true;
}

window.render = function (t) {
  const h = helm;
  const { renderer, scene, camera, S, DUR } = h;
  const k = sine(t / DUR);
  // the camera: the scene's move, eased over the shot, plus a push along the view (Drift); Dream adds a slow roll
  const from = v3(S.cam.from), to = v3(S.cam.to);
  const pos = from.lerp(to, k), look = v3(S.cam.fromLook).lerp(v3(S.cam.toLook), k);
  const fwd = look.clone().sub(pos).normalize();
  pos.addScaledVector(fwd, h.drift * 40 * k);
  camera.position.copy(pos);
  camera.up.set(h.dream ? 0.05 * Math.sin((Math.PI * 2 * t) / DUR) : 0, 1, 0).normalize();
  camera.lookAt(look);
  camera.updateMatrixWorld();
  // things infinitely far ride with the camera
  h.sky.position.copy(pos);
  h.sun.position.copy(pos).addScaledVector(h.sunDir, 2000);
  const loop = wrap(t, 90);
  h.sky.material.uniforms.loopOff.value.set(Math.cos(loop) * 0.25, Math.sin(loop) * 0.25, 0);
  h.stars.material.uniforms.tw.value = wrap(t, 12);
  // the bodies: each turns on its axis; a moon runs its arc around its planet over the shot
  for (const b of h.bodies) {
    b.mesh.rotation.y = b.spin * t;
    if (b.orbit) {
      const c = h.bodies[b.orbit.of].group.position, a = b.orbit.a0 + b.orbit.sweep * (t / DUR);
      b.group.position.set(c.x + Math.cos(a) * b.orbit.r, c.y + Math.sin(a) * b.orbit.r * b.orbit.tilt, c.z + Math.sin(a) * b.orbit.r);
    }
  }
  // the texts: a sweep reveals each, a fade takes it away
  for (const it of h.items) {
    const fade = Math.min(1, (it.to - it.from) * 0.2), u = it.mesh.material.uniforms;
    u.reveal.value = clamp((t - it.from) / (it.title ? 1.6 : 0.9)) * 1.15;
    u.opacity.value = t < it.from ? 0 : clamp((it.to - t) / fade);
  }
  renderer.setRenderTarget(h.target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(h.front, h.flat);
};
window.TEXTS = (t) => helm.items.filter((it) => t >= it.from && t < it.to).map((it) => ({ text: it.text }));

setup().catch((e) => {
  console.error("Deepfield setup: " + e);
});

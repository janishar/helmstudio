// Blackout (helmstudio code-styles pack, Apache-2.0): a night monologue in black and white. A room lit by one hard
// key through window blinds, rain outside, a figure in the stripes, the user's lines typed at the foot of the frame.
// The starter page: it already builds the room, the rain, the lightning and the grade, and types the user's title and
// lines; the writer changes the set and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts load, TEXTS(t), EV. three.js is lib/three.module.min.js (the workspace puts it there);
// sizes are in metres (the room is 8 wide, 6 deep, 3.2 high; its back wall at z = -4, the window in the left wall).
import * as THREE from "./lib/three.module.min.js";

const helm = {};
window.helm = helm;
const TITLE = "BlackoutTitle", TYPE = "BlackoutType";
// the grade by contrast: black point, white point, how much S-curve, the key's strength
const CONTRAST = {
  Soft: { black: 0.0, white: 1.05, curve: 0.35, key: 5 },
  Hard: { black: 0.04, white: 0.92, curve: 0.75, key: 6.5 },
  Crushed: { black: 0.1, white: 0.85, curve: 1.0, key: 8 },
};
const TINT = { Silver: [1, 1, 1], Steel: [0.9, 0.97, 1.06], Bromide: [1.06, 1.0, 0.88] };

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
const lerp = (a, b, k) => a + (b - a) * k;

function texture(draw, w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// plaster: faint blotches, so the stripes have something to fall on
const plaster = (r) => texture((x, w, h) => {
  x.fillStyle = "#9A9690";
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) {
    x.fillStyle = `rgba(${r() < 0.5 ? "255,255,255" : "0,0,0"},${0.015 + r() * 0.03})`;
    x.beginPath();
    x.arc(r() * w, r() * h, 4 + r() * 30, 0, Math.PI * 2);
    x.fill();
  }
}, 512, 512);
// floorboards: long planks, a dark seam between them
const boards = (r) => texture((x, w, h) => {
  for (let i = 0; i < 16; i++) {
    const v = 70 + r() * 25;
    x.fillStyle = `rgb(${v},${v * 0.95},${v * 0.9})`;
    x.fillRect(0, (i * h) / 16, w, h / 16);
    x.fillStyle = "rgba(0,0,0,0.6)";
    x.fillRect(0, (i * h) / 16, w, 2);
  }
}, 512, 512);
// the buildings across the street: dark blocks, a few windows still lit
const city = (r) => texture((x, w, h) => {
  x.fillStyle = "#0C0C0D";
  x.fillRect(0, 0, w, h);
  for (let b = 0; b < 7; b++) {
    const bx = (b / 7) * w, top = h * (0.15 + r() * 0.35);
    x.fillStyle = `rgb(${22 + b * 3},${22 + b * 3},${24 + b * 3})`;
    x.fillRect(bx, top, w / 7 - 6, h - top);
    for (let wy = top + 16; wy < h - 20; wy += 26)
      for (let wx = bx + 10; wx < bx + w / 7 - 20; wx += 22)
        if (r() < 0.12) {
          x.fillStyle = `rgba(230,225,210,${0.4 + r() * 0.5})`;
          x.fillRect(wx, wy, 10, 14);
        }
  }
}, 1024, 512);

const POST = {
  vertex: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  // the print: black and white, the contrast curve, a light tint, dark corners, grain new on every output frame
  fragment: `uniform sampler2D tColor; uniform float black; uniform float white; uniform float curve; uniform vec3 tint;
    uniform float grain; uniform float frame; uniform float flash; uniform vec2 res;
    varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main() {
      gl_FragColor = texture2D(tColor, vUv);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      float l = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114)) * (1.0 + flash);
      l = clamp((l - black) / (white - black), 0.0, 1.0);
      l = mix(l, l * l * (3.0 - 2.0 * l), curve);
      vec2 d = vUv - 0.5;
      l *= 1.0 - 0.75 * dot(d, d) * 1.6;
      vec2 px = floor(vUv * res);
      float n = hash(px + vec2(frame * 13.7, frame * 7.3)) + hash(px * 1.37 + vec2(frame * 3.1, -frame * 5.9)) - 1.0;
      l += n * grain * 0.16;
      gl_FragColor = vec4(clamp(l * tint, 0.0, 1.0), 1.0);
    }`,
};

// a box with its shadows on
function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// the figure: coat, shoulders, head and hat, legs, all one dark cloth; built facing +z, turned in render
function figure(cloth) {
  const g = new THREE.Group();
  const part = (geo, x, y, z) => {
    const m = new THREE.Mesh(geo, cloth);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };
  for (const s of [-0.11, 0.11]) part(new THREE.CylinderGeometry(0.07, 0.065, 0.8, 10), s, 0.4, 0);
  part(new THREE.CylinderGeometry(0.24, 0.33, 0.95, 18), 0, 1.15, 0); // the coat, wider at the hem
  part(new THREE.CapsuleGeometry(0.13, 0.36, 4, 12), 0, 1.56, 0).rotation.z = Math.PI / 2; // shoulders
  for (const s of [-1, 1]) part(new THREE.CapsuleGeometry(0.065, 0.62, 4, 8), s * 0.27, 1.22, 0.02).rotation.z = s * 0.12;
  part(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 10), 0, 1.7, 0); // the collar up
  part(new THREE.SphereGeometry(0.12, 18, 14), 0, 1.84, 0.01);
  part(new THREE.CylinderGeometry(0.29, 0.29, 0.025, 28), 0, 1.93, 0).rotation.x = -0.12; // the brim, tipped down
  part(new THREE.CylinderGeometry(0.14, 0.16, 0.16, 20), 0, 2.02, -0.01);
  return g;
}

async function setup() {
  const cfg = await (await fetch("helm.json")).json();
  const o = cfg.options || {};
  const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, ss = cfg.supersample || 1;
  for (const [name, file] of [[TITLE, "Antonio-Bold.ttf"], [TYPE, "CourierPrime-Regular.ttf"]])
    document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
  const rain = o.rain === undefined ? 0.7 : clamp(o.rain);
  const blinds = o.blinds === undefined ? 0.5 : clamp(o.blinds);
  const look = CONTRAST[o.contrast] || CONTRAST.Hard;
  const grain = o.grain === undefined ? 0.4 : clamp(o.grain);
  const tint = TINT[o.tint] || TINT.Silver;
  const lightning = o.lightning === undefined ? true : !!o.lightning;
  const title = String((cfg.texts && cfg.texts.title) || "").trim();
  const lines = [].concat((cfg.texts && cfg.texts.lines) || []).map(String).map((s) => s.trim()).filter(Boolean);
  const r = rng(cfg.seed || 1);

  const c = document.getElementById("c");
  const renderer = new THREE.WebGLRenderer({ canvas: c, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // hard light: a small radius only
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#000000");
  scene.fog = new THREE.Fog("#000000", 9, 26);
  const camera = new THREE.PerspectiveCamera(38, W / H, 0.05, 60);
  const matte = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, ...extra });

  // the room: boards, plaster walls, a ceiling, the left wall built round the window's hole
  const wall = matte("#ffffff", { map: plaster(r) });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 6), matte("#ffffff", { map: boards(r), roughness: 0.55 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -1);
  floor.receiveShadow = true;
  scene.add(floor);
  scene.add(box(8, 3.2, 0.1, wall, 0, 1.6, -4.05)); // back
  scene.add(box(0.1, 3.2, 6, wall, 4.05, 1.6, -1)); // right
  scene.add(box(8, 0.1, 6, matte("#5A5854"), 0, 3.25, -1)); // ceiling
  const win = { z0: -2.1, z1: 0.1, y0: 1.0, y1: 2.6 }; // the window's hole in the left wall
  scene.add(box(0.1, win.y0, 6, wall, -4.05, win.y0 / 2, -1));
  scene.add(box(0.1, 3.2 - win.y1, 6, wall, -4.05, (3.2 + win.y1) / 2, -1));
  scene.add(box(0.1, win.y1 - win.y0, win.z0 + 4, wall, -4.05, (win.y0 + win.y1) / 2, (win.z0 - 4) / 2));
  scene.add(box(0.1, win.y1 - win.y0, 2 - win.z1, wall, -4.05, (win.y0 + win.y1) / 2, (win.z1 + 2) / 2));
  const frameMat = matte("#3A3734");
  scene.add(box(0.16, 0.08, win.z1 - win.z0 + 0.16, frameMat, -3.98, win.y0, (win.z0 + win.z1) / 2)); // sill
  scene.add(box(0.12, 0.04, win.z1 - win.z0, frameMat, -4.02, (win.y0 + win.y1) / 2, (win.z0 + win.z1) / 2)); // sash bar
  scene.add(box(0.12, win.y1 - win.y0, 0.04, frameMat, -4.02, (win.y0 + win.y1) / 2, (win.z0 + win.z1) / 2));
  // the blinds: slats across the hole, tipped by the Blinds option (0 shut, 1 open)
  const slats = Math.round((win.y1 - win.y0) / 0.085);
  const slatMat = matte("#C8C4BC");
  const tip = lerp(1.35, 0.15, blinds);
  for (let i = 0; i < slats; i++) {
    const s = box(0.075, 0.006, win.z1 - win.z0, slatMat, -3.93, win.y0 + 0.05 + i * 0.085, (win.z0 + win.z1) / 2);
    s.rotation.z = tip;
    scene.add(s);
  }
  // the desk, its chair and lamp, a coat stand by the door
  const wood = matte("#4A4642", { roughness: 0.6 });
  const desk = new THREE.Group();
  desk.add(box(1.7, 0.06, 0.85, wood, 0, 0.76, 0));
  desk.add(box(0.5, 0.72, 0.8, wood, 0.58, 0.37, 0), box(0.06, 0.72, 0.06, wood, -0.8, 0.37, 0.38), box(0.06, 0.72, 0.06, wood, -0.8, 0.37, -0.38));
  desk.add(box(0.3, 0.02, 0.22, matte("#E8E4DA"), -0.25, 0.8, 0.1)); // papers
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.16, 20, 1, true), matte("#2A2826", { side: THREE.DoubleSide }));
  shade.position.set(0.55, 1.22, -0.2);
  desk.add(shade, box(0.02, 0.42, 0.02, frameMat, 0.55, 1.0, -0.2), box(0.16, 0.02, 0.16, frameMat, 0.55, 0.8, -0.2));
  const lamp = new THREE.PointLight("#FFF2DC", 2.5, 4, 2);
  lamp.position.set(0.55, 1.12, -0.2);
  desk.add(lamp);
  desk.position.set(2.2, 0, -1.4);
  desk.rotation.y = -0.35;
  scene.add(desk);
  const chair = new THREE.Group();
  chair.add(box(0.48, 0.05, 0.46, wood, 0, 0.47, 0), box(0.48, 0.55, 0.05, wood, 0, 0.75, 0.22));
  for (const [a, b] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) chair.add(box(0.04, 0.46, 0.04, wood, a, 0.23, b));
  chair.position.set(2.0, 0, -2.25);
  chair.rotation.y = 0.5;
  scene.add(chair);
  const stand = new THREE.Group();
  stand.add(box(0.04, 1.8, 0.04, wood, 0, 0.9, 0), box(0.4, 0.03, 0.04, wood, 0, 0.02, 0), box(0.04, 0.03, 0.4, wood, 0, 0.02, 0));
  stand.position.set(-3.3, 0, -3.5);
  scene.add(stand);

  // the figure, standing in the stripes, half turned to the window
  const man = figure(matte("#1B1A19", { roughness: 0.8 }));
  man.position.set(0.1, 0, -3.1);
  scene.add(man);

  // outside: the street's far side and the rain, seen through the blinds
  const far = new THREE.Mesh(new THREE.PlaneGeometry(40, 20), new THREE.MeshBasicMaterial({ map: city(r), fog: false }));
  far.position.set(-18, 4, -1);
  far.rotation.y = Math.PI / 2;
  scene.add(far);
  const drops = Math.round(2600 * rain);
  const rainBox = { x0: -12, x1: -4.3, y0: -1, y1: 6, z0: -5, z1: 3 };
  const seeds = new Float32Array(drops * 4);
  for (let i = 0; i < drops * 4; i++) seeds[i] = r();
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, drops) * 6), 3));
  const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: "#B8B8B8", transparent: true, opacity: 0.55, fog: false }));
  rainLines.frustumCulled = false;
  scene.add(rainLines);

  // the key: a street lamp outside, low and to the front, through the blinds onto the back wall and the figure
  const key = new THREE.SpotLight("#FFFFFF", look.key, 40, 0.42, 0.12, 0);
  key.position.set(-10.5, 3.3, 3.2);
  key.target.position.set(0.2, 1.6, -4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 4;
  key.shadow.camera.far = 25;
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 1.5;
  scene.add(key, key.target);
  const fill = new THREE.HemisphereLight("#9AA0AA", "#202020", 0.3); // just enough to keep the dark side readable
  scene.add(fill);

  // lightning: seeded strikes, each a double flicker; the thunder follows a moment later
  const strikes = [];
  if (lightning && rain >= 0.3) {
    const n = Math.max(1, Math.round(DUR / 8));
    for (let i = 0; i < n; i++) strikes.push(DUR * (0.18 + (0.7 * (i + 0.3 + r() * 0.4)) / n));
  }

  // the words: the title in the first part, then the lines, each typed in, held, gone before the next
  const beats = [];
  let from = DUR * 0.06;
  if (title) {
    beats.push({ kind: "title", text: title, from, to: from + Math.max(2.5, DUR * 0.22) });
    from = beats[0].to + DUR * 0.03;
  }
  const share = lines.length ? (DUR * 0.96 - from) / lines.length : 0;
  lines.forEach((text, i) => beats.push({ kind: "line", text, from: from + i * share, to: from + (i + 1) * share - Math.min(0.5, share * 0.12),
    type: Math.min(text.length / 22, share * 0.4), rows: wrap(text, Math.min(H * 0.045, W * 0.04), W * 0.86) }));

  const target = new THREE.WebGLRenderTarget(Math.round(W * ss), Math.round(H * ss), { type: THREE.HalfFloatType });
  const post = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: target.texture }, black: { value: look.black }, white: { value: look.white }, curve: { value: look.curve },
      tint: { value: new THREE.Vector3(...tint) }, grain: { value: grain }, frame: { value: 0 }, flash: { value: 0 }, res: { value: new THREE.Vector2(W, H) } },
    vertexShader: POST.vertex, fragmentShader: POST.fragment, depthTest: false, depthWrite: false });
  const postScene = new THREE.Scene();
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const words = document.getElementById("words");
  words.width = W;
  words.height = H;
  words.style.width = W + "px";
  words.style.height = H + "px";

  Object.assign(helm, { cfg, W, H, DUR, renderer, scene, camera, target, post, postScene, flat, man, key, fill, far, look,
    rainLines, rainBox, seeds, drops, strikes, beats, ctx: words.getContext("2d") });
  window.DUR = DUR;
  window.EV = strikes.map((t) => ({ t: t + 0.7, type: "thunder" })).concat(beats.filter((b) => b.kind === "line").map((b) => ({ t: b.from, type: "keys" })));
  window.READY = true;
}

// a line broken into rows that fit the width, at the typing size
function wrap(text, size, width) {
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.font = `${size}px ${TYPE}`;
  const rows = [];
  for (const w of text.split(/\s+/)) {
    const row = rows.length ? rows[rows.length - 1] + " " + w : w;
    if (rows.length && ctx.measureText(row).width <= width) rows[rows.length - 1] = row;
    else rows.push(w);
  }
  return rows;
}

// how bright the lightning is at t (0 none, about 1 at a strike's peak)
function flash(h, t) {
  let f = 0;
  for (const s of h.strikes) for (const [at, k] of [[s, 1], [s + 0.13, 0.7]]) if (t >= at) f += k * Math.exp(-(t - at) * 14);
  return Math.min(1.2, f);
}

// the title (tall, wide-spaced, fading up and down) or a line typed letter by letter at the foot of the frame
function words(h, t) {
  const { ctx, W, H } = h;
  ctx.clearRect(0, 0, W, H);
  for (const b of h.beats) {
    if (t < b.from || t >= b.to) continue;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    if (b.kind === "title") {
      const a = Math.min(clamp((t - b.from) / 0.8), clamp((b.to - t) / 0.6));
      let size = H * 0.13;
      ctx.font = `${size}px ${TITLE}`;
      ctx.letterSpacing = `${size * 0.12}px`;
      size *= Math.min(1, (W * 0.84) / ctx.measureText(b.text.toUpperCase()).width); // a long title gets smaller, never off the frame
      ctx.font = `${size}px ${TITLE}`;
      ctx.letterSpacing = `${size * 0.12}px`;
      ctx.fillStyle = `rgba(242,240,234,${a})`;
      ctx.fillText(b.text.toUpperCase(), W / 2 + size * 0.06, H * 0.62); // the spacing trails the last letter too
      ctx.letterSpacing = "0px";
    } else {
      const k = b.type > 0 ? clamp((t - b.from) / b.type) : 1;
      let left = Math.ceil(b.rows.join(" ").length * k); // letters typed so far, spread over the rows
      const a = clamp((b.to - t) / 0.35), size = Math.min(H * 0.045, W * 0.04);
      ctx.font = `${size}px ${TYPE}`;
      ctx.textAlign = "left";
      b.rows.forEach((row, i) => {
        const shown = row.slice(0, Math.max(0, left));
        left -= row.length + 1;
        const x = (W - ctx.measureText(row).width) / 2, y = H * 0.9 - (b.rows.length - 1 - i) * size * 1.3;
        ctx.fillStyle = `rgba(0,0,0,${0.55 * a})`;
        ctx.fillText(shown, x + size * 0.06, y + size * 0.06);
        ctx.fillStyle = `rgba(236,234,228,${a})`;
        ctx.fillText(shown, x, y);
      });
    }
  }
}

window.render = function (t) {
  const h = helm;
  const { renderer, scene, camera, DUR, cfg } = h;
  const k = clamp(t / DUR);
  const f = flash(h, t);
  // rain: every drop falls on its own loop through the box, a short streak along its fall, a slight slant
  const p = h.rainLines.geometry.attributes.position.array, B = h.rainBox, s = h.seeds, span = B.y1 - B.y0;
  for (let i = 0; i < h.drops; i++) {
    const v = 9 + s[i * 4 + 3] * 4;
    const y = B.y1 - ((((s[i * 4 + 1] * span + v * t) % span) + span) % span);
    const x = lerp(B.x0, B.x1, s[i * 4]), z = lerp(B.z0, B.z1, s[i * 4 + 2]), len = 0.22 + s[i * 4 + 3] * 0.12;
    p.set([x, y, z, x - 0.04, y + len, z + 0.03], i * 6);
  }
  h.rainLines.geometry.attributes.position.needsUpdate = true;
  // the figure: still, but for a slow half turn from the window toward us and a breath
  h.man.rotation.y = lerp(-1.0, -0.45, sine((k - 0.35) / 0.4));
  h.man.scale.y = 1 + 0.004 * Math.sin(t * 1.4);
  // the light: the key flares with the lightning, the far side of the street shows in it
  h.key.intensity = h.look.key * (1 + 2.5 * f);
  h.fill.intensity = 0.3 + 0.6 * f;
  h.far.material.color.setScalar(0.35 + 1.4 * f);
  // the camera: a slow push in toward the figure, a slight tilt that settles as it arrives
  const push = sine(k);
  camera.position.set(lerp(2.9, 1.7, push), lerp(1.45, 1.6, push), lerp(3.4, 1.0, push));
  const roll = lerp(0.07, 0.03, push);
  camera.up.set(Math.sin(roll), Math.cos(roll), 0);
  const tall = clamp((1.4 - camera.aspect) / 0.8); // square and portrait frames aim at the figure itself
  camera.lookAt(lerp(lerp(-0.9, -0.6, push), h.man.position.x, tall), lerp(1.25, 1.55, push), -2.9);
  camera.updateMatrixWorld();
  h.post.uniforms.frame.value = Math.floor(t * cfg.fps + 0.5) % 64; // wrapped: float32 hash precision in long shots
  h.post.uniforms.flash.value = f * 0.25;
  renderer.setRenderTarget(h.target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(h.postScene, h.flat);
  words(h, t);
};
window.TEXTS = (t) => helm.beats.filter((b) => t >= b.from && t < b.to).map((b) => ({ text: b.text }));

setup().catch((e) => {
  console.error("Blackout setup: " + e);
});

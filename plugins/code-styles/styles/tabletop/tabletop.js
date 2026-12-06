// Tabletop (helmstudio code-styles pack, Apache-2.0): a town built as a painted toy model, seen from high above
// through a lens that keeps one strip sharp, its life running in quick steps. The starter page: it already builds the
// town for the chosen place, runs its people and the hero, flies the user's place name on a banner and grades the
// picture; the writer changes the town and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and textures load, TEXTS(t), EV. three.js is lib/three.module.min.js (the workspace puts
// it there); sizes are in world metres (the model is 160 × 100).
import * as THREE from "./lib/three.module.min.js";

const helm = {};
window.helm = helm;
const PAINT = { roof: "#C8553D", wall: "#F4ECDC", grass: "#7DBE5A", water: "#4FA3C7", road: "#5B5F66", trunk: "#7A5A3A" };
const HEROES = { Red: "#E63946", Yellow: "#F4C430", Blue: "#2A6FDB", White: "#FAFAFA" };
// the sun by time of day: where from (azimuth, height in degrees), its colour and strength; the sky fill
const DAY = {
  Dawn: { az: 80, el: 18, color: "#FFC9A3", power: 2.6, sky: "#BFD3F0", ground: "#C9A27A", fill: 1.0, lit: false },
  Midday: { az: 150, el: 58, color: "#FFF8EC", power: 3.4, sky: "#CFE6FF", ground: "#9CBF7A", fill: 1.3, lit: false },
  Dusk: { az: 255, el: 18, color: "#FFB070", power: 2.4, sky: "#B7B5E0", ground: "#8F7A66", fill: 0.9, lit: true },
  Night: { az: 200, el: 35, color: "#9DB4FF", power: 0.5, sky: "#30406E", ground: "#1E2433", fill: 0.45, lit: true },
};
const NAME = "TabletopName";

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

function texture(draw, w, h, repeat) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
  }
  t.anisotropy = 8;
  return t;
}
// felt: a fine speckle over the grass colour; brush paint: faint streaks along the road
const felt = (r) => texture((x, w, h) => {
  x.fillStyle = PAINT.grass;
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    x.fillStyle = r() < 0.5 ? "rgba(255,255,220,0.10)" : "rgba(20,60,10,0.10)";
    x.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
}, 256, 256, 16);
const paint = (r) => texture((x, w, h) => {
  x.fillStyle = PAINT.road;
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    x.fillStyle = `rgba(255,255,255,${0.02 + r() * 0.04})`;
    x.fillRect(0, r() * h, w, 1 + r() * 2);
  }
}, 128, 128, 1);

// an instanced set of one shape: positions, sizes, turns and colours given per item
function many(geo, mat, items, scene) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  const o = new THREE.Object3D();
  items.forEach((it, i) => {
    o.position.set(it.x, it.y || 0, it.z);
    o.rotation.set(0, it.turn || 0, 0);
    o.scale.set(it.sx || 1, it.sy || 1, it.sz || 1);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    m.setColorAt(i, new THREE.Color(it.color || "#ffffff"));
  });
  m.count = items.length;
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  return m;
}

// the town: streets (each a straight road along x at its own z), houses along them, trees in the spaces, the place's
// own feature, and the hero's path (a function from 0..1 to a position)
function town(place, r) {
  const streets = [-30, -8, 16, 36], houses = [], trees = [], roads = [], extra = {};
  let hero;
  for (const z of streets) roads.push({ x: 0, z, w: 150, d: 5 });
  roads.push({ x: -50, z: 0, w: 5, d: 90 }, { x: 45, z: 0, w: 5, d: 90 });
  if (place === "Canal town") {
    extra.canal = { z: 4, d: 10 };
    hero = (u) => [lerp(-75, 70, u), 0.5, 4];
  } else if (place === "Rail junction") {
    extra.rail = { rx: 62, rz: 40 };
    hero = (u) => { const a = u * Math.PI * 2 * 0.85 - Math.PI / 2; return [Math.cos(a) * 62, 0.8, Math.sin(a) * 40]; };
  } else if (place === "Fairground") {
    extra.wheel = { x: 20, z: -18 };
    hero = (u) => [lerp(-70, 60, u), 0.8, 16 + 2.5];
  } else {
    hero = (u) => [lerp(-70, 60, u), 0.8, -8 + 2.5];
  }
  streets.forEach((z, si) => {
    for (const side of [-1, 1]) {
      for (let x = -70; x < 72; x += 7 + r() * 5) {
        const hz = z + side * (7 + r() * 2);
        if (extra.canal && Math.abs(hz - extra.canal.z) < extra.canal.d / 2 + 4) continue;
        if (Math.abs(x + 50) < 6 || Math.abs(x - 45) < 6) continue;
        if (extra.wheel && Math.hypot(x - extra.wheel.x, hz - extra.wheel.z) < 16) continue;
        if (place === "Orchard village" && r() < 0.55) {
          trees.push({ x, z: hz, s: 1 + r() * 0.5 });
          continue;
        }
        const w = 5 + r() * 2.5, d = 5 + r() * 2, h = 4 + r() * 4;
        houses.push({ x, z: hz, w, d, h, street: si, color: r() < 0.8 ? PAINT.wall : "#E9D9BF",
          roof: new THREE.Color(PAINT.roof).offsetHSL((r() - 0.5) * 0.04, 0, (r() - 0.5) * 0.12) });
      }
    }
  });
  for (let i = 0; i < 90; i++) { // trees on the green between the streets and around the edge
    const x = -78 + r() * 156, z = -48 + r() * 96;
    if (streets.some((s) => Math.abs(z - s) < 12) && Math.abs(x) < 72) continue;
    if (extra.canal && Math.abs(z - extra.canal.z) < 8) continue;
    trees.push({ x, z, s: 0.8 + r() * 0.6 });
  }
  return { streets, houses, trees, roads, extra, hero };
}

const POST = {
  vertex: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  // the lens: sharp in a horizontal strip, blur growing with the distance from it; then the model's grade
  fragment: `uniform sampler2D tColor; uniform float center; uniform float halfStrip; uniform float most; uniform vec2 px;
    varying vec2 vUv;
    void main() {
      float c = smoothstep(halfStrip, halfStrip + 0.3, abs(vUv.y - center)) * most;
      vec4 acc = texture2D(tColor, vUv); float n = 1.0;
      for (int i = 0; i < 24; i++) {
        float a = float(i) * 2.39996, r = sqrt(float(i) + 0.5) / 4.9;
        acc += texture2D(tColor, vUv + vec2(cos(a), sin(a)) * r * c * px); n += 1.0;
      }
      gl_FragColor = acc / n;
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      vec3 g = gl_FragColor.rgb;
      float l = dot(g, vec3(0.299, 0.587, 0.114));
      g = mix(vec3(l), g, 1.25) * vec3(1.03, 1.0, 0.96);
      gl_FragColor.rgb = 0.1 + 0.9 * clamp(g, 0.0, 1.0);
    }`,
};

async function setup() {
  const cfg = await (await fetch("helm.json")).json();
  const o = cfg.options || {};
  const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, ss = cfg.supersample || 1;
  document.fonts.add(await new FontFace(NAME, "url(fonts/BarlowCondensed-Bold.ttf)").load());
  const place = o.place || "Canal town", day = DAY[o.time] || DAY.Midday;
  const speed = Math.max(1, o.speed || 30), hold = speed === 1 ? 1 : Math.max(2, o.hold || 4);
  const strip = (o.strip || 14) / 100, heroColor = HEROES[o.hero] || HEROES.Red;
  const name = String((cfg.texts && cfg.texts.place) || "").trim();
  const r = rng(cfg.seed || 1);
  const T = town(place, r);

  const c = document.getElementById("c");
  const renderer = new THREE.WebGLRenderer({ canvas: c, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(day.sky);
  const camera = new THREE.PerspectiveCamera(20, W / H, 5, 2000);
  const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });

  // the table and the model's board, felt grass on top
  const table = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), mat("#B48A5C"));
  table.rotation.x = -Math.PI / 2;
  table.position.y = -6;
  table.receiveShadow = true;
  const board = new THREE.Mesh(new THREE.BoxGeometry(170, 6, 110), [mat("#6E5638"), mat("#6E5638"),
    new THREE.MeshStandardMaterial({ map: felt(r), roughness: 1 }), mat("#6E5638"), mat("#6E5638"), mat("#6E5638")]);
  board.position.y = -3;
  board.receiveShadow = true;
  scene.add(table, board);
  const road = new THREE.MeshStandardMaterial({ map: paint(r), roughness: 0.9 });
  for (const rd of T.roads) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(rd.w, 0.3, rd.d), road);
    m.position.set(rd.x, 0.15, rd.z);
    m.receiveShadow = true;
    scene.add(m);
  }
  if (T.extra.canal) { // the only gloss in the model
    const w = new THREE.Mesh(new THREE.BoxGeometry(170, 0.4, T.extra.canal.d),
      new THREE.MeshStandardMaterial({ color: PAINT.water, roughness: 0.15, metalness: 0.1 }));
    w.position.set(0, 0.05, T.extra.canal.z);
    w.receiveShadow = true;
    scene.add(w);
  }
  if (T.extra.rail) { // a loop of track
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 4, 96), mat("#3A3A3A"));
    ring.scale.set(T.extra.rail.rx, T.extra.rail.rz, 60);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.4;
    scene.add(ring);
  }
  let wheel = null;
  if (T.extra.wheel) { // a big wheel turning on world time
    wheel = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(10, 0.5, 6, 32), mat("#F4ECDC"));
    wheel.add(rim);
    for (let i = 0; i < 8; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(20, 0.4, 0.4), mat("#F4ECDC"));
      spoke.rotation.z = (i / 8) * Math.PI;
      wheel.add(spoke);
      const car = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat(["#E4572E", "#F6C445", "#2E86AB", "#7FB069"][i % 4]));
      car.position.set(Math.cos((i / 8) * Math.PI * 2) * 10, Math.sin((i / 8) * Math.PI * 2) * 10, 0);
      wheel.add(car);
    }
    wheel.position.set(T.extra.wheel.x, 12, T.extra.wheel.z);
    wheel.traverse((m) => (m.castShadow = true));
    scene.add(wheel);
  }
  // houses: walls, pyramid roofs, front windows (lit street by street at dusk and night)
  many(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat("#ffffff"),
    T.houses.map((h) => ({ x: h.x, z: h.z, sx: h.w, sy: h.h, sz: h.d, color: h.color })), scene);
  many(new THREE.ConeGeometry(0.72, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0), mat("#ffffff"),
    T.houses.map((h) => ({ x: h.x, z: h.z, y: h.h, sx: h.w, sy: h.h * 0.55, sz: h.d, color: h.roof })), scene);
  const lights = [];
  for (const h of T.houses)
    for (const k of [-0.25, 0.25]) lights.push({ x: h.x + k * h.w, y: h.h * 0.55, z: h.z + (h.d / 2 + 0.05) * Math.sign(T.streets[h.street] - h.z || 1), street: h.street });
  const windows = many(new THREE.BoxGeometry(1.1, 1.2, 0.2), new THREE.MeshBasicMaterial({ color: "#ffffff" }), lights.map((w) => ({ ...w, color: "#3B3A40" })), scene);
  windows.castShadow = false;
  // trees: a stick, a cone or a ball
  many(new THREE.CylinderGeometry(0.25, 0.3, 3, 5).translate(0, 1.5, 0), mat(PAINT.trunk), T.trees.map((t) => ({ ...t, sy: t.s })), scene);
  many(new THREE.IcosahedronGeometry(2.4, 0).translate(0, 4.6, 0), mat("#ffffff"),
    T.trees.map((t) => ({ x: t.x, z: t.z, sx: t.s, sy: t.s, sz: t.s, color: new THREE.Color("#4E9A3C").offsetHSL((r() - 0.5) * 0.05, 0, (r() - 0.5) * 0.12) })), scene);
  // people: pegs walking the streets at world time
  const walkers = [];
  for (let i = 0; i < 70; i++) walkers.push({ street: Math.floor(r() * T.streets.length), at: r() * 150, v: (r() < 0.5 ? -1 : 1) * (1 + r() * 0.6),
    side: (r() < 0.5 ? -1 : 1) * 2, color: new THREE.Color().setHSL(r(), 0.6, 0.55) });
  const pegs = many(new THREE.CapsuleGeometry(0.45, 1.1, 2, 6).translate(0, 1, 0), mat("#ffffff"), walkers.map((w) => ({ x: 0, z: 0, color: w.color })), scene);
  // the hero: a barge, an engine or a cart in the hero colour
  const hero = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(7, 1.6, 2.8), mat(heroColor));
  body.position.y = 0.8;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2, 2.4), mat(PAINT.wall));
  cab.position.set(-2, 2.4, 0);
  hero.add(body, cab);
  hero.traverse((m) => (m.castShadow = true));
  scene.add(hero);
  // the plane and its banner with the place name, circling on world time
  let flyer = null;
  if (name) {
    flyer = new THREE.Group();
    const plane = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 1), mat("#F4ECDC"));
    const wings = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 7), mat(heroColor));
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(24, 4), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9,
      map: texture((x, w, h) => {
        x.fillStyle = "#FFFDF5";
        x.fillRect(0, 0, w, h);
        x.fillStyle = "#1E2030";
        x.textAlign = "center";
        x.textBaseline = "middle";
        let size = 200;
        x.font = `${size}px ${NAME}`;
        while (x.measureText(name.toUpperCase()).width > w * 0.9 && size > 40) x.font = `${(size -= 8)}px ${NAME}`;
        x.fillText(name.toUpperCase(), w / 2, h / 2 + size * 0.05);
      }, 1536, 256) }));
    banner.position.set(-16, -1, 0); // towed behind; turned to the camera each frame (render)
    flyer.add(plane, wings, banner);
    flyer.userData.banner = banner;
    flyer.traverse((m) => (m.castShadow = true));
    scene.add(flyer);
  }
  const sun = new THREE.DirectionalLight(day.color, day.power);
  const az = (day.az * Math.PI) / 180, el = (day.el * Math.PI) / 180;
  sun.position.set(Math.cos(az) * Math.cos(el) * 200, Math.sin(el) * 200, Math.sin(az) * Math.cos(el) * 200);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -100, right: 100, top: 100, bottom: -100, near: 10, far: 500 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.2; // a low sun on 200 m of model: no acne stripes
  scene.add(sun, new THREE.HemisphereLight(day.sky, day.ground, day.fill));

  const target = new THREE.WebGLRenderTarget(Math.round(W * ss), Math.round(H * ss), { type: THREE.HalfFloatType });
  const post = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: target.texture }, center: { value: 0.5 }, halfStrip: { value: strip / 2 }, most: { value: 1 },
      px: { value: new THREE.Vector2((H * 0.022) / (W * ss), (H * 0.022) / (H * ss)) } },
    vertexShader: POST.vertex, fragmentShader: POST.fragment, depthTest: false, depthWrite: false });
  const postScene = new THREE.Scene();
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const wave = DUR * 0.25; // at dusk and night the windows come on, a street a beat (0.5 s) from here

  Object.assign(helm, { cfg, W, H, DUR, renderer, scene, camera, target, post, postScene, flat, T, hero, flyer, wheel,
    windows, lights, pegs, walkers, speed, hold, day, wave, lift: !!o.lift_off, name });
  window.DUR = DUR;
  window.EV = [{ t: 0, type: "ratchet" }].concat(day.lit ? T.streets.map((_, i) => ({ t: wave + i * 0.5, type: "lights" })) : []);
  window.READY = true;
}

window.render = function (t) {
  const h = helm;
  const { renderer, scene, camera, T, DUR, cfg } = h;
  // the world moves in steps: world time rounded down to the last step (Hold output frames); the camera every frame
  const step = h.hold / cfg.fps;
  const tw = h.speed * Math.floor(t / step + 1e-6) * step;
  const u = clamp(tw / (h.speed * DUR));
  const o = new THREE.Object3D();
  h.walkers.forEach((w, i) => {
    const x = (((w.at + w.v * tw) % 150) + 150) % 150 - 75;
    o.position.set(x, 0, T.streets[w.street] + w.side);
    o.updateMatrix();
    h.pegs.setMatrixAt(i, o.matrix);
  });
  h.pegs.instanceMatrix.needsUpdate = true;
  const [hx, hy, hz] = T.hero(u), [nx, , nz] = T.hero(Math.min(1, u + 0.001));
  h.hero.position.set(hx, hy, hz);
  h.hero.rotation.y = Math.atan2(-(nz - hz), nx - hx);
  if (h.wheel) h.wheel.rotation.z = -tw * 0.02;
  if (h.flyer) { // the banner plane circles the town
    const a = tw * 0.004 + 0.6;
    h.flyer.position.set(Math.cos(a) * 55, 24, Math.sin(a) * 30);
    h.flyer.rotation.y = -a - Math.PI / 2;
  }
  h.lights.forEach((l, i) => { // the lights wave: a street a beat
    const on = h.day.lit && t >= h.wave + l.street * 0.5;
    h.windows.setColorAt(i, new THREE.Color(on ? "#FFD27A" : "#3B3A40"));
  });
  h.windows.instanceColor.needsUpdate = true;
  // the camera: high, looking down 42°, a slow turn about the town; Lift-off rises over the last quarter
  const k = t / DUR, rise = h.lift ? sine((k - 0.72) / 0.28) : 0;
  const az = -0.35 + 0.3 * sine(k), el = ((42 + 30 * rise) * Math.PI) / 180, dist = 190 * (1 + 1.8 * rise);
  const look = new THREE.Vector3(lerp(hx * 0.4, 0, rise), 0, lerp(hz * 0.4, 0, rise));
  camera.position.set(look.x + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, look.z + Math.cos(az) * Math.cos(el) * dist);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  if (h.flyer) { // the banner always reads: it faces the camera whichever way the plane flies
    h.flyer.updateMatrixWorld();
    const b = h.flyer.userData.banner;
    b.quaternion.copy(h.flyer.quaternion).invert().multiply(camera.quaternion);
  }
  // the sharp strip follows the hero on screen
  const p = new THREE.Vector3(hx, hy, hz).project(camera);
  h.post.uniforms.center.value = clamp(p.y * 0.5 + 0.5);
  renderer.setRenderTarget(h.target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(h.postScene, h.flat);
};
window.TEXTS = () => (helm.name ? [{ text: helm.name }] : []);

setup().catch((e) => {
  console.error("Tabletop setup: " + e);
});

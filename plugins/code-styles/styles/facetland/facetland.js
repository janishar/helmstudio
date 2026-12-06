// Facetland (helmstudio code-styles pack, Apache-2.0): a flight over a full-scale landscape cut into flat facets,
// fog to the horizon, a graded sky, forests of instanced trees. The starter page: it already builds the land for the
// chosen terrain, flies the chosen line through its valley and shows the user's title and place names; the writer
// changes the land and the flight, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts and textures load, TEXTS(t), EV. three.js is lib/three.module.min.js (the workspace puts
// it there); sizes are in metres, the camera flies toward -z.
import * as THREE from "./lib/three.module.min.js";

const helm = {};
window.helm = helm;
const FONT = "FacetlandType";

// terrain: relief (amp m, wall: how much the valley's sides rise, scale m, sharpness), the valley's half width, sea level offset, tree line, palettes
const LANDS = {
  Valley: { amp: 300, wall: 0.25, scale: 1100, sharp: 1.7, valley: 260, base: 0, water: "#3F8DB0", shore: "#D8C68E",
    low: ["#86B552", "#6E9E44"], mid: ["#5E8A3E", "#4F7A38"], rock: ["#8A8274", "#7A7266"], snow: "#EEF1F3",
    snowAt: 420, treeAt: 300, trees: "mixed", leaf: ["#3F7A32", "#4D8A36", "#5E9A3C", "#2F6A34"] },
  Alpine: { amp: 900, wall: 0.5, scale: 1300, sharp: 2.1, valley: 230, base: 0, water: "#4BA6B8", shore: "#B9B29C",
    low: ["#7CA65A", "#6A9650"], mid: ["#557D48", "#4A6E42"], rock: ["#7E7B78", "#6C6A68"], snow: "#F3F5F8",
    snowAt: 330, treeAt: 260, trees: "pine", leaf: ["#2E5E3A", "#356842", "#264F33", "#3F7347"] },
  Dunes: { amp: 170, wall: 0.15, scale: 900, sharp: 1.3, valley: 300, base: 4, water: null, shore: "#E6C08A",
    low: ["#E8BD82", "#DDAE73"], mid: ["#D69860", "#C98752"], rock: ["#B9683F", "#A45A37"], snow: null,
    snowAt: 1e9, treeAt: 60, trees: "shrub", leaf: ["#8C8E4E", "#7A7A44", "#9A9452"], terrace: 16 },
  Archipelago: { amp: 230, wall: 0, scale: 700, sharp: 1.5, valley: 200, base: -95, water: "#2E9CC4", shore: "#EAD9A4",
    low: ["#74B95C", "#62A74F"], mid: ["#4F9346", "#44833F"], rock: ["#8E928A", "#7B807A"], snow: null,
    snowAt: 1e9, treeAt: 150, trees: "broad", leaf: ["#3E8A3A", "#4F9C3F", "#34793A", "#5EA846"] },
};
// time of day: sky top and horizon (the fog's colour), sun colour, strength, height and bearing (degrees), sky fill
const TIMES = {
  Dawn: { top: "#5B78B6", hor: "#F3C2A2", sun: "#FFD3AE", power: 2.3, el: 7, az: -150, fill: 1.5, ground: "#8A7A80" },
  Day: { top: "#3B86DA", hor: "#CFE4F4", sun: "#FFF6E6", power: 2.6, el: 52, az: -120, fill: 1.9, ground: "#8F9A7A" },
  "Golden hour": { top: "#4D6FB2", hor: "#FFCB8E", sun: "#FFBE7A", power: 2.6, el: 11, az: -165, fill: 1.8, ground: "#9A7A5E" },
  Dusk: { top: "#2E3462", hor: "#DE927E", sun: "#FF9A78", power: 1.6, el: 4, az: -175, fill: 1.7, ground: "#6A5260" },
};
const FLIGHTS = { Glide: [70, 70, 0.22], "Low pass": [16, 16, 0.06], Climb: [30, 380, 0.2] }; // height from, to; look down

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
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
const lerp = (a, b, k) => a + (b - a) * k;

// seeded value noise and its octaves
function noise(seed) {
  const hash = (i, j) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return lerp(lerp(hash(i, j), hash(i + 1, j), u), lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
  };
  const fbm = (x, y, oct = 5) => {
    let s = 0, a = 0.5, n = 0;
    for (let o = 0; o < oct; o++) { s += a * value(x, y); n += a; x = x * 2.03 + 17.1; y = y * 2.03 - 9.4; a *= 0.5; }
    return s / n;
  };
  return { hash, fbm };
}

// the land: a height for any (x, z), a valley carved along the flight line xc(z)
function land(L, n, r) {
  const p1 = r() * 6.28, p2 = r() * 6.28, a1 = 240 + r() * 80, a2 = 70 + r() * 40;
  const xc = (z) => a1 * Math.sin(z / 760 + p1) + a2 * Math.sin(z / 270 + p2);
  const height = (x, z) => {
    const m = n.fbm(x / L.scale + 40, z / L.scale - 20);
    const d = Math.abs(x - xc(z)), v = smooth(L.valley * 0.35, L.valley * 1.7, d);
    let hills = L.amp * (Math.pow(clamp((m - 0.28) / 0.6), L.sharp) + L.wall * m * smooth(L.valley, L.valley * 5, d))
      + 14 * n.fbm(x / 120, z / 120, 3);
    if (L.terrace) hills = Math.floor(hills / L.terrace) * L.terrace + 0.35 * (hills % L.terrace);
    const floor = (L.water ? -7 : 2) + 12 * smooth(0, L.valley * 0.55, d) + 4 * n.fbm(x / 60, z / 60, 2);
    return lerp(floor, hills + L.base, v);
  };
  return { xc, height };
}

function canvasTex(draw, w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d", { willReadFrequently: true }), w, h); // drawn on the CPU: the same pixels every run
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// a text drawn as text into a texture: its size in screen pixels, its picture at the render's own resolution
function label(text, px, spacing, ss, rule, maxW = Infinity) {
  const font = (x) => { x.font = `${px}px ${FONT}`; x.letterSpacing = `${spacing * px}px`; };
  const probe = document.createElement("canvas").getContext("2d");
  font(probe);
  px *= Math.min(1, maxW / (probe.measureText(text).width + px * 1.2)); // a long text gets smaller, never off the frame
  font(probe);
  const k = ss * 2, pad = px * 0.6;
  const tw = probe.measureText(text).width, w = Math.ceil(tw + pad * 2), h = Math.ceil(px * (rule ? 1.9 : 1.6));
  const map = canvasTex((x) => {
    x.scale(k, k);
    font(x);
    x.shadowColor = "rgba(20,24,40,0.75)";
    x.shadowBlur = px * 0.35 * k;
    x.fillStyle = "#FFFFFF";
    x.fillText(text, pad, rule ? px * 1.55 : px * 1.15);
    if (rule) x.fillRect(pad, px * 0.3, Math.min(tw, px * 2.2), Math.max(1.5, px * 0.07));
  }, Math.ceil(w * k), Math.ceil(h * k));
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, opacity: 0 }));
  mesh.userData.size = [w, h];
  return mesh;
}

async function setup() {
  const cfg = await (await fetch("helm.json")).json();
  const o = cfg.options || {};
  const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, ss = cfg.supersample || 1;
  document.fonts.add(await new FontFace(FONT, "url(fonts/JosefinSans-SemiBold.ttf)").load());
  const L = LANDS[o.terrain] || LANDS.Valley, T = TIMES[o.time] || TIMES["Golden hour"];
  const F = FLIGHTS[o.flight] || FLIGHTS.Glide;
  const speed = clamp(o.speed || 80, 10, 300), haze = clamp(o.haze ?? 0.4), forest = clamp(o.forest ?? 0.6);
  const title = String((cfg.texts && cfg.texts.title) || "").trim();
  const places = [].concat((cfg.texts && cfg.texts.places) || []).map(String).map((s) => s.trim()).filter(Boolean);
  const seed = cfg.seed || 1, r = rng(seed), n = noise(seed);
  const G = land(L, n, r);

  const c = document.getElementById("c");
  const renderer = new THREE.WebGLRenderer({ canvas: c, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss);
  renderer.setSize(W, H);
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const fogNear = lerp(900, 150, haze), fogFar = lerp(4200, 1500, haze);
  scene.fog = new THREE.Fog(T.hor, fogNear, fogFar);
  const camera = new THREE.PerspectiveCamera(52, W / H, 2, fogFar + 1500);

  // the ground: a jittered grid (rows 28 m at most, however long the flight), every triangle its own flat colour
  // (height, slope, a seeded nudge); built in strips of rows, so only the strips in view are drawn
  const len = speed * DUR * 1.25 + 500, z0 = 700, z1 = -(len + fogFar + 400), halfW = fogFar + 900;
  const nx = 200, nz = Math.ceil((z0 - z1) / 28), dx = (2 * halfW) / nx, dz = (z0 - z1) / nz, STRIP = 64;
  const vx = new Float32Array((nx + 1) * (nz + 1)), vy = new Float32Array(vx.length), vz = new Float32Array(vx.length);
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i, edge = i === 0 || j === 0 || i === nx || j === nz;
      const zz = z0 - j * dz, x = G.xc(zz) * 0.5 - halfW + i * dx + (edge ? 0 : (n.hash(i, j + 7) - 0.5) * dx * 0.6);
      const z = zz + (edge ? 0 : (n.hash(i + 3, j) - 0.5) * dz * 0.6);
      vx[k] = x; vz[k] = z; vy[k] = G.height(x, z);
    }
  const cl = new THREE.Color(), groundMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const pick = (a, h) => a[Math.floor(h * a.length) % a.length];
  let q = 0, pos, col;
  const tri = (a, b, d, salt) => {
    const ax = vx[b] - vx[a], ay = vy[b] - vy[a], az = vz[b] - vz[a], bx = vx[d] - vx[a], by = vy[d] - vy[a], bz = vz[d] - vz[a];
    const ny = az * bx - ax * bz, nl = Math.hypot(ay * bz - az * by, ny, ax * by - ay * bx) || 1, up = Math.abs(ny / nl);
    const h = (vy[a] + vy[b] + vy[d]) / 3, jit = n.hash(a, salt), snowLine = L.snowAt + (jit - 0.5) * 70;
    let c0;
    if (L.snow && h > snowLine && up > 0.55) c0 = L.snow;
    else if (up < (L.terrace ? 0.6 : 0.72)) c0 = pick(L.rock, jit);
    else if (h < (L.water ? 2.5 : 3)) c0 = L.shore;
    else if (h < L.treeAt * 0.6) c0 = pick(L.low, jit);
    else if (h < L.snowAt - 40 || !L.snow) c0 = pick(h > L.treeAt + 80 ? L.rock : L.mid, jit);
    else c0 = pick(L.rock, jit);
    cl.set(c0).offsetHSL(0, 0, (jit - 0.5) * 0.05);
    for (const v of [a, b, d]) {
      pos.set([vx[v], vy[v], vz[v]], q);
      col.set([cl.r, cl.g, cl.b], q);
      q += 3;
    }
  };
  for (let j0 = 0; j0 < nz; j0 += STRIP) {
    const j1 = Math.min(nz, j0 + STRIP);
    pos = new Float32Array(nx * (j1 - j0) * 18);
    col = new Float32Array(pos.length);
    q = 0;
    for (let j = j0; j < j1; j++)
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, d = a + nx + 1, e = d + 1;
        tri(a, b, d, 1); // counter-clockwise seen from above
        tri(b, e, d, 2);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    scene.add(new THREE.Mesh(geo, groundMat));
  }

  // water: a faceted sheet at sea level; its tilted facets catch the sun
  if (L.water) {
    const wg = new THREE.PlaneGeometry(2 * halfW, z0 - z1, 120, Math.min(300, Math.ceil((z0 - z1) / 40))).toNonIndexed();
    wg.rotateX(-Math.PI / 2);
    wg.translate(0, 0, (z0 + z1) / 2);
    const wp = wg.attributes.position;
    for (let i = 0; i < wp.count; i++) wp.setY(i, (n.hash(Math.round(wp.getX(i)), Math.round(wp.getZ(i))) - 0.5) * 1.4);
    wg.computeVertexNormals();
    scene.add(new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: L.water, roughness: 0.32, metalness: 0.05, flatShading: true })));
  }

  // trees: instanced, a trunk and a crown (pine cone, broad ball or low shrub), in forest patches off the water
  // as dense on a long flight as on a short one: 9000 (at full Forest) per 4.5 km of line
  const zA = z0 - 200, zB = -(len + fogFar * 0.8), kind = L.trees, trees = [];
  const want = Math.round(9000 * forest * Math.max(1, (zA - zB) / 4500));
  for (let tries = 0; tries < want * 6 && trees.length < want; tries++) {
    const z = lerp(zA, zB, r()), x = G.xc(z) + (r() - 0.5) * 2 * Math.min(halfW - 200, 300 + r() * 2200);
    const h = G.height(x, z), slope = Math.abs(G.height(x + 8, z) - h) + Math.abs(G.height(x, z + 8) - h);
    if (h < (L.water ? 4 : 5) || h > L.treeAt + 60 * r() || slope > 9) continue;
    if (n.fbm(x / 420 + 7, z / 420 - 3, 3) < 0.62 - forest * 0.3 && r() > 0.08) continue; // patches, a few loners
    const pine = kind === "pine" || (kind === "mixed" && r() < 0.45);
    const s = kind === "shrub" ? 2 + r() * 2.5 : pine ? 13 + r() * 13 : 10 + r() * 8;
    trees.push({ x, z, y: h - 0.6, s, pine, turn: r() * 6.28, color: new THREE.Color(pick(L.leaf, r())).offsetHSL(0, 0, (r() - 0.5) * 0.06) });
  }
  const plant = (g, mat, all, scale) => {
    // one mesh per 2 km of line, so only the trees near the camera are drawn
    const parts = new Map();
    for (const t of all) {
      const k = Math.floor(t.z / 2000);
      if (!parts.has(k)) parts.set(k, []);
      parts.get(k).push(t);
    }
    for (const list of parts.values()) plantOne(g, mat, list, scale);
  };
  const plantOne = (g, mat, list, scale) => {
    const m = new THREE.InstancedMesh(g, mat, list.length), d = new THREE.Object3D();
    list.forEach((t, i) => {
      d.position.set(t.x, t.y, t.z);
      d.rotation.set(0, t.turn, 0);
      d.scale.setScalar(t.s * scale);
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
      if (t.color) m.setColorAt(i, t.color);
    });
    m.computeBoundingSphere();
    scene.add(m);
  };
  const leafMat = new THREE.MeshLambertMaterial({ color: "#ffffff", flatShading: true });
  const pines = trees.filter((t) => t.pine), broad = trees.filter((t) => !t.pine);
  plant(new THREE.CylinderGeometry(0.03, 0.04, 0.3, 4).translate(0, 0.15, 0), new THREE.MeshLambertMaterial({ color: "#5A4632", flatShading: true }), trees, 1);
  plant(new THREE.ConeGeometry(0.26, 0.85, 6).translate(0, 0.62, 0), leafMat, pines, 1);
  plant(new THREE.IcosahedronGeometry(kind === "shrub" ? 0.5 : 0.36, 0).translate(0, kind === "shrub" ? 0.3 : 0.55, 0), leafMat, broad, 1);

  // clouds: flat faceted puffs drifting on the wind
  const clouds = new THREE.Group(), puff = new THREE.IcosahedronGeometry(1, 0);
  const cloudMat = new THREE.MeshLambertMaterial({ color: "#FFFFFF", flatShading: true, emissive: new THREE.Color(T.hor), emissiveIntensity: 0.35 });
  for (let i = 0; i < 26; i++) {
    const z = lerp(z0, -(len + fogFar), r()), x = G.xc(z) + (r() - 0.5) * 3000, y = 520 + r() * 420;
    for (let k = 0; k < 4; k++) {
      const m = new THREE.Mesh(puff, cloudMat), s = 50 + r() * 70;
      m.position.set(x + (k - 1.5) * 70 + r() * 30, y + r() * 20, z + (r() - 0.5) * 60);
      m.scale.set(s * 1.5, s * 0.55, s);
      m.rotation.y = r() * 6;
      clouds.add(m);
    }
  }
  scene.add(clouds);

  // the sky: a dome that follows the camera, horizon in the fog's colour, a hard-edged sun
  const az = (T.az * Math.PI) / 180, el = (T.el * Math.PI) / 180;
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(fogFar + 1000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(T.top) }, hor: { value: new THREE.Color(T.hor) }, sun: { value: new THREE.Color(T.sun) }, dir: { value: sunDir } },
    vertexShader: "varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 sun; uniform vec3 dir; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = mix(hor, top, pow(clamp(d.y, 0.0, 1.0), 0.55));
        float a = dot(d, dir);
        c += sun * 0.45 * pow(max(a, 0.0), 12.0);
        c = mix(c, vec3(1.0, 0.98, 0.92) * 1.1, smoothstep(0.9993, 0.9995, a));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -1;
  scene.add(sky);
  const sunLight = new THREE.DirectionalLight(T.sun, T.power);
  sunLight.position.copy(sunDir).multiplyScalar(1000);
  scene.add(sunLight, sunLight.target, new THREE.HemisphereLight(new THREE.Color(T.top).lerp(new THREE.Color(T.hor), 0.5), T.ground, T.fill));

  // the flight line: over the valley at the flight's height, kept clear of the ground, smoothed
  const pts = [];
  for (let z = 300; z >= -(len + 300); z -= 60) {
    const k = clamp((300 - z) / (speed * DUR + 300)), want = lerp(F[0], F[1], sine(k)), x = G.xc(z);
    let ground = 0;
    for (const [ex, ez] of [[0, 0], [40, 0], [-40, 0], [0, -60], [0, -120]]) ground = Math.max(ground, G.height(x + ex, z + ez));
    pts.push(new THREE.Vector3(x, Math.max(want, ground + F[0] * 0.8), z));
  }
  for (let pass = 0; pass < 3; pass++)
    for (let i = 1; i < pts.length - 1; i++) pts[i].y = Math.max(pts[i].y, (pts[i - 1].y + pts[i + 1].y) / 2);
  const path = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  const pathLen = path.getLength();

  // the words: a title in the first part, then each place name low left in turn
  const overlay = new THREE.Scene(), flat = new THREE.OrthographicCamera(0, W, H, 0, -1, 1);
  const titleEnd = title ? Math.min(DUR * 0.45, 5.5) : 0;
  const words = [];
  if (title) {
    const m = label(title.toUpperCase(), H * 0.082, 0.2, ss, false, W * 0.9);
    m.position.set(W / 2, H * 0.72, 0);
    overlay.add(m);
    words.push({ text: title, mesh: m, from: Math.min(0.5, DUR * 0.1), to: titleEnd, rise: H * 0.012, y: m.position.y });
  }
  const slot = places.length ? (DUR - titleEnd - 0.4) / places.length : 0;
  places.forEach((p, i) => {
    const m = label(p.toUpperCase(), H * 0.032, 0.14, ss, true, W * 0.88);
    m.position.set(W * 0.06 + m.userData.size[0] / 2, H * 0.11, 0);
    overlay.add(m);
    const from = titleEnd + 0.3 + i * slot;
    words.push({ text: p, mesh: m, from, to: from + Math.max(1.2, slot - 0.3), rise: H * 0.006, y: m.position.y });
  });

  for (const w of words) renderer.initTexture(w.mesh.material.map); // uploaded once, now, not on first sight
  Object.assign(helm, { cfg, W, H, DUR, renderer, scene, camera, sky, clouds, path, pathLen, speed, F, overlay, flat, words });
  window.DUR = DUR;
  window.EV = [{ t: 0, type: "wind" }].concat(words.filter((w) => w.text !== title).map((w) => ({ t: w.from, type: "place" })));
  window.READY = true;
}

const fade = (w, t) => Math.min(sine((t - w.from) / 0.7), sine((w.to - t) / 0.6));

window.render = function (t) {
  const h = helm;
  const { renderer, scene, camera, path } = h;
  // the flight: constant speed along the line, looking ahead and a little down, banking into the turns
  const at = (d) => path.getPointAt(clamp(d / h.pathLen, 0, 1));
  const d = 300 + h.speed * t, p = at(d), ahead = at(d + 140), far = at(d + 280);
  camera.position.copy(p);
  camera.lookAt(ahead.x, ahead.y - p.y * h.F[2] - 6, ahead.z);
  const turn = (far.x - ahead.x) - (ahead.x - p.x);
  camera.rotateZ(clamp(-turn * 0.004, -0.2, 0.2));
  camera.updateMatrixWorld();
  h.sky.position.copy(p);
  h.clouds.position.set(t * 6, 0, t * 2); // the wind
  for (const w of h.words) {
    const k = fade(w, t);
    w.mesh.material.opacity = k;
    w.mesh.visible = k > 0;
    w.mesh.position.y = w.y - (1 - k) * w.rise;
  }
  renderer.clear();
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.render(h.overlay, h.flat);
};
window.TEXTS = (t) => helm.words.filter((w) => fade(w, t) > 0).map((w) => ({ text: w.text }));

setup().catch((e) => {
  console.error("Facetland setup: " + e);
});

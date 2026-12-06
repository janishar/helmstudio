// Foldstage (helmstudio code-styles pack, Apache-2.0): a pop-up book open on a sunlit table; printed card pieces
// stand up to stage the moment. The starter page: it already opens the book, stands each spread's pieces up, turns the
// pages and prints the user's title and captions; the writer changes the art and the moves, never the contract.
// Contract (contracts/README.md, Code shots): DUR, render(t) pure (any t, any order, no clock, no state between
// frames), READY once fonts, pictures and textures load, TEXTS(t), EV. three.js is lib/three.module.min.js (the
// workspace puts it there); sizes are in metres, times in fractions of the spreads.
import * as THREE from "./lib/three.module.min.js";

const helm = {};
window.helm = helm;
const ROOM = { table: "#C9A67A", page: "#F7F1E3", cover: "#2F6F73", ink: "#2B2622" };
const SCHEMES = {
  Orchard: ["#E4572E", "#7FB069"],
  Harbour: ["#2E86AB", "#F6C445"],
  Snowfield: ["#8DB8D8", "#C8553D"],
  Lantern: ["#3B2F63", "#F2A541"],
};
// the window's light: where it comes from (x, y, z), its colour and strength
const LIGHTS = {
  Morning: { at: [-1.2, 1.1, 0.6], color: "#FFF1DC", power: 4.6 },
  Noon: { at: [-0.3, 2.0, 0.4], color: "#EAF2FF", power: 4.2 },
  Late: { at: [1.3, 0.8, 0.3], color: "#FFD39A", power: 4.8 },
};
const POP = { Gentle: 0.9, Normal: 0.6, Snappy: 0.35 }; // seconds for a piece to stand up
const TITLE = "FoldTitle", CAPTION = "FoldCaption";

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
const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
const sine = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
const lerp = (a, b, k) => a + (b - a) * k;

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")];
}
function texture(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// a piece's printed art (front) and its outline in colour A (back: pop-ups are printed both sides)
function pieceArt(kind, a, b, r, hero) {
  const [c, x] = canvas(512, 512);
  x.lineJoin = "round";
  x.lineWidth = 10;
  x.strokeStyle = ROOM.ink;
  if (kind === "hills") { // rolling hills with a cottage on top
    x.fillStyle = b;
    x.beginPath();
    x.moveTo(0, 512);
    for (let i = 0; i <= 8; i++) x.lineTo(i * 64, 300 - Math.sin(i * 0.9 + r() * 3) * 70 - 40);
    x.lineTo(512, 512);
    x.closePath();
    x.fill();
    x.stroke();
    x.fillStyle = ROOM.page;
    x.fillRect(300, 150, 110, 90);
    x.strokeRect(300, 150, 110, 90);
    x.fillStyle = a;
    x.beginPath();
    x.moveTo(285, 155);
    x.lineTo(355, 85);
    x.lineTo(425, 155);
    x.closePath();
    x.fill();
    x.stroke();
  } else if (kind === "tower") { // a tall tower with a lamp at its top
    x.fillStyle = ROOM.page;
    x.beginPath();
    x.moveTo(200, 512);
    x.lineTo(222, 120);
    x.lineTo(290, 120);
    x.lineTo(312, 512);
    x.closePath();
    x.fill();
    x.stroke();
    x.fillStyle = a;
    for (let y = 180; y < 500; y += 90) x.fillRect(214, y, 84, 38);
    x.fillStyle = b;
    x.fillRect(222, 60, 68, 60);
    x.strokeRect(222, 60, 68, 60);
    x.fillStyle = a;
    x.beginPath();
    x.moveTo(212, 60);
    x.lineTo(256, 20);
    x.lineTo(300, 60);
    x.closePath();
    x.fill();
    x.stroke();
  } else if (kind === "tree") { // a round tree on a stick
    x.fillStyle = ROOM.ink;
    x.fillRect(240, 260, 32, 252);
    x.fillStyle = b;
    x.beginPath();
    x.arc(256, 200, 150, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    x.fillStyle = a;
    for (let i = 0; i < 6; i++) {
      x.beginPath();
      x.arc(170 + r() * 170, 120 + r() * 160, 16, 0, Math.PI * 2);
      x.fill();
    }
  } else if (hero) { // the user's picture, printed on a card with a white border
    x.fillStyle = "#FFFFFF";
    x.fillRect(56, 16, 400, 496);
    const s = Math.min(370 / hero.naturalWidth, 466 / hero.naturalHeight);
    x.drawImage(hero, 256 - (hero.naturalWidth * s) / 2, 264 - (hero.naturalHeight * s) / 2, hero.naturalWidth * s, hero.naturalHeight * s);
    x.strokeRect(56, 16, 400, 496);
  } else { // the hero: a small figure holding a lamp
    x.fillStyle = a;
    x.beginPath();
    x.moveTo(256, 170);
    x.lineTo(360, 470);
    x.lineTo(152, 470);
    x.closePath();
    x.fill();
    x.stroke();
    x.fillStyle = ROOM.page;
    x.beginPath();
    x.arc(256, 120, 62, 0, Math.PI * 2);
    x.fill();
    x.stroke();
    x.fillStyle = ROOM.ink;
    x.fillRect(200, 470, 30, 42);
    x.fillRect(282, 470, 30, 42);
    x.fillStyle = b;
    x.beginPath();
    x.arc(400, 300, 34, 0, Math.PI * 2);
    x.fill();
    x.stroke();
  }
  const [back, bx] = canvas(512, 512); // the same outline, flat colour A
  bx.drawImage(c, 0, 0);
  bx.globalCompositeOperation = "source-in";
  bx.fillStyle = a;
  bx.fillRect(0, 0, 512, 512);
  return [texture(c), texture(back)];
}

// a page's print: paper, a soft wash of colour B along its foot, the caption (right pages)
function pageArt(a, b, caption) {
  const [c, x] = canvas(1024, 768);
  x.fillStyle = ROOM.page;
  x.fillRect(0, 0, 1024, 768);
  const g = x.createLinearGradient(0, 380, 0, 768);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(1, b + "55");
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 768);
  if (caption) {
    x.fillStyle = ROOM.ink;
    x.font = `56px ${CAPTION}`;
    x.textAlign = "center";
    x.textBaseline = "middle";
    const words = caption.split(/\s+/), lines = [];
    let line = "";
    for (const w of words) {
      const next = line ? line + " " + w : w;
      if (x.measureText(next).width > 860 && line) {
        lines.push(line);
        line = w;
      } else line = next;
    }
    if (line) lines.push(line);
    lines.slice(0, 3).forEach((l, i) => x.fillText(l, 512, 640 - (lines.length - 1 - i) * 66));
  }
  return texture(c);
}

function coverArt(title) {
  const [c, x] = canvas(1024, 768);
  x.fillStyle = ROOM.cover;
  x.fillRect(0, 0, 1024, 768);
  x.strokeStyle = "#F7F1E3";
  x.lineWidth = 8;
  x.strokeRect(48, 48, 928, 672);
  x.fillStyle = "#F7F1E3";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.font = `120px ${TITLE}`;
  x.font = `${Math.min(120, (120 * 820) / x.measureText(title).width)}px ${TITLE}`; // a long title gets smaller, inside the frame
  x.fillText(title, 512, 384);
  const t = texture(c);
  t.center.set(0.5, 0.5);
  t.rotation = Math.PI; // the face is turned over with the cover: the print reads upright once closed
  return t;
}

function grain() {
  const [c, x] = canvas(1024, 1024);
  x.fillStyle = ROOM.table;
  x.fillRect(0, 0, 1024, 1024);
  const r = rng(11);
  for (let i = 0; i < 260; i++) { // oak grain: long faint lines
    x.strokeStyle = `rgba(120,85,50,${0.05 + r() * 0.08})`;
    x.lineWidth = 1 + r() * 3;
    const y = r() * 1024;
    x.beginPath();
    x.moveTo(0, y);
    for (let k = 0; k <= 8; k++) x.lineTo(k * 128, y + Math.sin(k * 0.7 + i) * 6);
    x.stroke();
  }
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(9, 9);
  return t;
}

// a card piece standing on a hinge along its foot: lying flat (folded) at 0, upright at 1
function piece(front, back, w, h) {
  const g = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0);
  const pivot = new THREE.Group();
  for (const [map, flip] of [[front, false], [back, true]]) {
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.92 }));
    m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5 });
    m.castShadow = m.receiveShadow = true;
    if (flip) m.rotation.y = Math.PI;
    m.position.z = flip ? -0.0003 : 0.0003; // the card's two printed faces, a hair apart
    pivot.add(m);
  }
  return pivot;
}

const POST = {
  vertex: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  // depth of field: a golden-angle disc of taps, its size from how far a pixel is from the focus distance
  fragment: `uniform sampler2D tColor; uniform sampler2D tDepth; uniform float near; uniform float far;
    uniform float focusZ; uniform float amount; uniform vec2 px; varying vec2 vUv;
    float viewZ(float d) { float z = d * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }
    void main() {
      float z = viewZ(texture2D(tDepth, vUv).x);
      float c = clamp(abs(z - focusZ) / focusZ * amount, 0.0, 1.0);
      vec4 acc = texture2D(tColor, vUv); float n = 1.0;
      for (int i = 0; i < 24; i++) {
        float a = float(i) * 2.39996, r = sqrt(float(i) + 0.5) / 4.9;
        acc += texture2D(tColor, vUv + vec2(cos(a), sin(a)) * r * c * px); n += 1.0;
      }
      gl_FragColor = acc / n;
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

async function setup() {
  const cfg = await (await fetch("helm.json")).json();
  const o = cfg.options || {};
  const W = cfg.width, H = cfg.height, DUR = cfg.duration_s, ss = cfg.supersample || 1;
  for (const [name, file] of [[TITLE, "Fredoka-SemiBold.ttf"], [CAPTION, "Nunito-Bold.ttf"]])
    document.fonts.add(await new FontFace(name, `url(fonts/${file})`).load());
  let hero = null;
  if (cfg.inputs && cfg.inputs.hero) {
    hero = new Image();
    hero.src = cfg.inputs.hero;
    await hero.decode();
  }
  const [A, B] = SCHEMES[o.scheme] || SCHEMES.Orchard;
  const light = LIGHTS[o.light] || LIGHTS.Morning;
  const pop = POP[o.pop] || POP.Normal;
  const S = Math.min(3, Math.max(1, o.spreads || 1));
  const focus = o.focus === undefined ? 0.5 : o.focus;
  const title = String((cfg.texts && cfg.texts.title) || "").trim();
  const captions = [].concat((cfg.texts && cfg.texts.captions) || []).map(String);
  const r = rng(cfg.seed || 1);

  const c = document.getElementById("c");
  const renderer = new THREE.WebGLRenderer({ canvas: c, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // soft edges from shadow.radius (PCFSoft is gone in three 0.187)
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#EDE6DA");
  const camera = new THREE.PerspectiveCamera(34, W / H, 0.05, 10);

  const table = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshStandardMaterial({ map: grain(), roughness: 0.8 }));
  table.rotation.x = -Math.PI / 2;
  table.receiveShadow = true;
  scene.add(table);
  const sun = new THREE.DirectionalLight(light.color, light.power);
  sun.position.set(...light.at);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -0.6, right: 0.6, top: 0.6, bottom: -0.6, near: 0.1, far: 5 });
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  scene.add(sun);
  scene.add(new THREE.HemisphereLight("#FFFFFF", "#D8C3A0", 1.5)); // the room and a white bounce

  // the book: two halves of pages on cover boards; the right half carries the cover and turns about the spine
  const PW = 0.3, PD = 0.22, PT = 0.012;
  const coverMat = new THREE.MeshStandardMaterial({ color: ROOM.cover, roughness: 0.7 });
  const edge = new THREE.MeshStandardMaterial({ color: "#EFE8D8", roughness: 0.95 });
  const half = (side) => {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(PW + 0.01, 0.006, PD + 0.012), coverMat);
    board.position.set((side * (PW + 0.01)) / 2, 0.003, 0);
    const pages = new THREE.Mesh(new THREE.BoxGeometry(PW, PT, PD), [edge, edge, null, edge, edge, edge]);
    pages.position.set((side * PW) / 2, 0.006 + PT / 2, 0);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(PW, PD), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    top.rotation.x = -Math.PI / 2;
    top.position.set((side * PW) / 2, 0.006 + PT + 0.0002, 0);
    for (const m of [board, pages, top]) {
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    }
    pages.material[2] = top.material; // the box's top face is never seen under the printed sheet
    return { g, top, board };
  };
  const left = half(-1), right = half(1);
  const spine = new THREE.Group(); // the right half turns about the spine at the pages' height, onto the left half
  spine.position.y = 0.006 + PT;
  right.g.position.y = -(0.006 + PT);
  spine.add(right.g);
  scene.add(left.g, spine);
  const coverFace = new THREE.Mesh(new THREE.PlaneGeometry(PW + 0.01, PD + 0.012),
    new THREE.MeshStandardMaterial({ map: coverArt(title), roughness: 0.7 }));
  coverFace.rotation.x = Math.PI / 2; // under the right board: on top once the book is closed
  coverFace.position.set((PW + 0.01) / 2, -0.0002, 0);
  right.g.add(coverFace);
  // the leaf that turns between spreads: front = this spread's right page, back = the next spread's left page
  const leafG = new THREE.PlaneGeometry(PW, PD).translate(PW / 2, 0, 0).rotateX(-Math.PI / 2);
  const leafFront = new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.FrontSide });
  const leafBack = new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.BackSide });
  const leaf = new THREE.Group();
  leaf.add(new THREE.Mesh(leafG, leafFront), new THREE.Mesh(leafG, leafBack));
  leaf.children.forEach((m) => (m.castShadow = true));
  leaf.position.y = 0.006 + PT + 0.0006;
  scene.add(leaf);

  // spreads: the times, page prints and pieces (set first, props next, the hero last; they fold the other way)
  const open = Math.min(2.2, DUR * 0.25); // the cover lifts until here
  const each = (DUR - open) / S;
  const spreads = [];
  for (let i = 0; i < S; i++) {
    const from = open + i * each, to = from + each;
    const kinds = [["hills", "tower", "hills"][i], "tree", "tree", "hero"];
    const places = [[0, -0.07, 0.27, 0.17], [-0.2, -0.01, 0.08, 0.12], [0.2, 0.0, 0.07, 0.1], [0.04, 0.05, 0.07, 0.11]];
    const g = new THREE.Group();
    const pieces = kinds.map((k, j) => {
      const [front, back] = pieceArt(k, A, B, r, k === "hero" ? hero : null);
      const [x, z, w, h] = places[j];
      const p = piece(front, back, w, h);
      p.position.set(x, 0.006 + PT + 0.0008 + j * 0.0004, z);
      g.add(p);
      const up = from + 0.15 + [0, 0.35, 0.45, 0.75][j] * Math.min(1, each / 4);
      const down = i < S - 1 ? to - 1.1 - [0.6, 0.4, 0.3, 0][j] * Math.min(1, each / 4) : Infinity;
      return { p, up, down, hero: k === "hero" };
    });
    scene.add(g);
    spreads.push({ from, to, g, pieces, left: pageArt(A, B, ""), right: pageArt(A, B, captions[i] || ""),
      caption: captions[i] || "" });
  }
  const target = new THREE.WebGLRenderTarget(Math.round(W * ss), Math.round(H * ss), {
    type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(Math.round(W * ss), Math.round(H * ss)) });
  const post = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: target.texture }, tDepth: { value: target.depthTexture }, near: { value: camera.near },
      far: { value: camera.far }, focusZ: { value: 0.5 }, amount: { value: focus * 1.6 },
      px: { value: new THREE.Vector2((W * 0.012) / (W * ss), (W * 0.012) / (H * ss)) } },
    vertexShader: POST.vertex, fragmentShader: POST.fragment, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post);
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  Object.assign(helm, { cfg, W, H, DUR, renderer, scene, camera, target, post, postScene, flat, spreads, right, spine,
    left, leaf, leafFront, leafBack, open, pop, title });
  window.DUR = DUR;
  window.EV = [{ t: open * 0.45, type: "creak" }].concat(...spreads.map((s) => s.pieces.map((p) => ({ t: p.up, type: "snap" }))));
  window.READY = true;
}

// a piece's stand: 0 folded flat, 1 upright, a small flutter as the card settles
function stand(p, t, pop) {
  if (t >= p.down) return 1 - easeOut((t - p.down) / (pop * 0.8));
  const k = (t - p.up) / pop;
  if (k <= 0) return 0;
  const settle = (t - p.up - pop) / 0.3;
  const flutter = settle > 0 && settle < 1 ? Math.sin(settle * Math.PI * 3) * (1 - settle) * (2 / 90) : 0;
  return easeOut(k) + flutter;
}

window.render = function (t) {
  const h = helm;
  const { renderer, scene, camera, spreads, DUR } = h;
  // the cover lifts: the right half turns about the spine from closed (on the left half) to open
  const lift = sine(t / h.open);
  h.spine.rotation.z = Math.PI * (1 - lift);
  // which spread is open, and the leaf turning to the next one
  let si = spreads.findIndex((s) => t < s.to);
  if (si < 0) si = spreads.length - 1;
  const s = spreads[si], next = spreads[si + 1];
  const turn = next ? clamp((t - (s.to - 0.6)) / 1.0) : 0;
  h.left.top.material.map = turn >= 0.5 && next ? next.left : s.left;
  h.right.top.material.map = turn > 0 && next ? next.right : s.right;
  h.leaf.visible = turn > 0 && turn < 1;
  h.leafFront.map = s.right;
  h.leafBack.map = next ? next.left : s.left;
  h.leaf.rotation.z = Math.PI * sine(turn);
  for (const m of [h.left.top.material, h.right.top.material, h.leafFront, h.leafBack]) m.needsUpdate = true;
  let heroAt = new THREE.Vector3(0, 0.05, 0.05);
  spreads.forEach((sp, i) => {
    sp.g.visible = i === si || (i === si + 1 && turn >= 1);
    for (const p of sp.pieces) {
      p.p.rotation.x = -Math.PI / 2 * (1 - stand(p, t, h.pop));
      if (p.hero && i === si) heroAt = p.p.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.05, 0));
    }
    sp.g.visible = sp.g.visible && t > h.open * 0.9;
  });
  // the camera: from above the closed book, down to the pieces' height on a slow arc (at most ±11°)
  const u = t / DUR, down = sine(t / (h.open * 1.6)), arc = -0.2 + 0.4 * sine(u);
  const dist = lerp(0.62, 0.52, sine(u)), height = lerp(0.72, 0.32, down);
  camera.position.set(Math.sin(arc) * dist, height, Math.cos(arc) * dist);
  camera.lookAt(0, lerp(0.0, 0.06, down), 0);
  camera.updateMatrixWorld();
  h.post.uniforms.focusZ.value = camera.position.distanceTo(heroAt);
  renderer.setRenderTarget(h.target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(h.postScene, h.flat);
};
window.TEXTS = (t) => {
  const h = helm;
  if (t < h.open && h.title) return [{ text: h.title }];
  const s = h.spreads.find((x) => t < x.to) || h.spreads[h.spreads.length - 1];
  return s.caption ? [{ text: s.caption }] : [];
};

setup().catch((e) => {
  console.error("Foldstage setup: " + e);
});

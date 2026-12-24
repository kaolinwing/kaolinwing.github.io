// Kaolinwing 浮空島 3D 小樣(第二版:日式 RPG 共通風格 —— 色階上色 + 描邊;立牌 demo:法術陣旁插立牌,點名稱牌跳對話框)
// three.js 0.187.0(npm 官方 tarball,sha512 已比對;放在本站 vendor/,不連第三方)
// 幾何體全用程式拼出來,不載入模型檔、不用圖片素材。互動判斷在 logic.js(有測試)。
import * as THREE from "./vendor/three/three.module.js";
import { isTap, wheelMode, touchAction, dragAxes, keyAction, shouldStop, viewAfterResize, signDetail, tapAction, WARP_MS, warpFx, dialogShift, blockTouch, panTarget, toonRamp, flowDown, frameStep, compiledOrTimeout } from "./logic.js";

const T_JS = Math.round(performance.now());   // ?stats 用:程式檔都下載、開始執行的時間(從開頁算,ms)
const canvas = document.getElementById("gl");
const stage = canvas.parentElement;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const params = new URLSearchParams(location.search);
const showStats = params.has("stats");
if (params.has("poster")) document.body.classList.add("poster-mode");   // 產靜態海報用:只留場景(見評估 §7 的產生指令)
// 3D 起不來或中途失效:顯示說明(index.html 的 .fallback),海報留著
const fail = () => { stage.classList.remove("live"); stage.classList.add("fail"); };

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
} catch (e) { fail(); throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;            // 陰影圖只在需要時更新(見 tick)
canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); ready = running = false; fail(); });
canvas.addEventListener("webglcontextrestored", () => location.reload());

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdff1fb, 50, 130);
const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 300);

// ---------- 色階上色(三階)與描邊 ----------
const steps = toonRamp(), ramp = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter; ramp.needsUpdate = true;
const INK = new THREE.Color(0x3a2618), CLOUD_INK = new THREE.Color(0x9fc3dc);   // 描邊:島與物件深褐、雲淡藍(雲是背景,不搶島)
const toonVC = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: ramp });
const outlineMat = (thickness, ink) => new THREE.ShaderMaterial({
  uniforms: { thickness: { value: thickness }, ink: { value: ink } },
  vertexShader: `attribute vec3 oNormal; uniform float thickness;
    void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position + oNormal * thickness, 1.0); }`,
  fragmentShader: `uniform vec3 ink; void main(){ gl_FragColor = vec4(ink, 1.0);
    #include <colorspace_fragment>
  }`,
  side: THREE.BackSide,
});

// 不打光的面(牌面、招牌、符文、光柱、瀑布、雲、點擊範圍)共用同一支著色程式:第一次打開時每多編一支,手機就多等一截。
// 共用的條件是設定全都一樣:有貼圖(沒有的用 1×1 白)、頂點色帶透明度(沒有的填白)、雙面一次畫完、走透明流程。
// 新增這類物件一律用 flat();另開材質會多編一支,page.test.mjs 會擋
const whiteTex = new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1);
whiteTex.colorSpace = THREE.SRGBColorSpace; whiteTex.needsUpdate = true;
const flatMat = (options) => new THREE.MeshBasicMaterial({ map: whiteTex, vertexColors: true, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, ...options });
const SOLID = -1;                                // 牌面、招牌、雲其實不透明:用 renderOrder 排在光柱、花瓣這些真的透明的前面
function flat(geo, options, order = 0) {
  if (!geo.attributes.color) geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 4).fill(1), 4));
  const m = new THREE.Mesh(geo, flatMat(options)); m.renderOrder = order; return m;
}

// 建構時用的「色票材質」:只記顏色,最後烘成一個網格(一次繪製)
const pal = new Map();
function mat(color) {
  if (!pal.has(color)) { const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp }); m.userData.palette = true; pal.set(color, m); }
  return pal.get(color);
}
function mesh(geo, material) { return new THREE.Mesh(geo, material); }
function place(o, x, y, z) { o.position.set(x, y, z); return o; }

// 把 root 底下的靜態色票網格合併成一個(頂點色)+ 一個描邊殼;祖先有 userData.dynamic 的跳過,userData.noLine 的不描邊(平貼地面的水、步道)
function bake(root, { outline = 0.05, shadow = true, ink = INK, material = toonVC, tone = null } = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const pos = [], nor = [], col = [], line = [], victims = [], lit = material === toonVC;   // 雲與水花不打光,照 flat() 的條件走
  root.traverse((o) => {
    if (!o.isMesh || !o.material || !o.material.userData || !o.material.userData.palette) return;
    for (let p = o; p && p !== root; p = p.parent) if (p.userData.dynamic) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    g.computeVertexNormals();                       // 非索引 → 每面一個法線(平面感)
    const c = o.material.color, P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      const nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i), q = tone ? tone(nx, ny, nz, c) : c;
      pos.push(P.getX(i), P.getY(i), P.getZ(i)); nor.push(nx, ny, nz); col.push(q.r, q.g, q.b); if (!lit) col.push(1); line.push(o.userData.noLine ? 0 : 1);
    }
    victims.push(o);
  });
  victims.forEach((o) => o.parent.remove(o));
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, lit ? 3 : 4));
  // 描邊用的平滑法線:同一位置的面法線平均,硬邊才不會裂開
  const acc = new Map(), key = (i) => `${pos[i].toFixed(3)},${pos[i + 1].toFixed(3)},${pos[i + 2].toFixed(3)}`;
  for (let i = 0; i < pos.length; i += 3) { const k = key(i), a = acc.get(k) || [0, 0, 0]; a[0] += nor[i]; a[1] += nor[i + 1]; a[2] += nor[i + 2]; acc.set(k, a); }
  const on = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) { const a = acc.get(key(i)), l = (Math.hypot(a[0], a[1], a[2]) || 1) / line[i / 3]; on[i] = a[0] / l; on[i + 1] = a[1] / l; on[i + 2] = a[2] / l; }
  geo.setAttribute("oNormal", new THREE.BufferAttribute(on, 3));
  const m = new THREE.Mesh(geo, material); m.castShadow = shadow; m.receiveShadow = shadow; if (!lit) m.renderOrder = SOLID;
  root.add(m);
  if (outline > 0) root.add(new THREE.Mesh(geo, outlineMat(outline, ink)));
  return m;
}

// ---------- 光(放進 world,跟著群島一起浮,島與橋的陰影不必每幀重算) ----------
const world = new THREE.Group(); scene.add(world);
scene.add(new THREE.HemisphereLight(0xd6f0ff, 0xf3d9b0, 1.7));   // 陰影與背光面只有這盞光(見 toonRamp)
const sun = new THREE.DirectionalLight(0xfff0d2, 2.0);
sun.position.set(14, 24, 10); sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 18, bottom: -18, near: 1, far: 70 });
sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.04;
world.add(sun, sun.target);

// ---------- 小工具 ----------
function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function wobble(geo, amp, seed, keepTip = false) {
  const p = geo.attributes.position, r = rng(seed), table = [];
  for (let i = 0; i < 64; i++) table.push(1 + (r() - 0.5) * 2 * amp);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z);
    if (d < 1e-4 && keepTip) continue;
    const f = table[Math.round(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * 63)];
    p.setX(i, x * f); p.setZ(i, z * f);
  }
  return geo;
}
function canvasTex(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- 島與物件 ----------
function island(r, seed, { grass = 0x9fd36a } = {}) {
  const g = new THREE.Group();
  g.add(place(mesh(wobble(new THREE.CylinderGeometry(r, r * 0.97, 0.7, 16, 1), 0.07, seed), mat(grass)), 0, -0.35, 0));
  g.add(place(mesh(wobble(new THREE.CylinderGeometry(r * 0.985, r * 0.93, 0.5, 16, 1), 0.07, seed), mat(0x6fae47)), 0, -0.95, 0));
  g.add(place(mesh(wobble(new THREE.CylinderGeometry(r * 0.94, r * 0.8, 1.3, 16, 2), 0.08, seed), mat(0xd7a46c)), 0, -1.85, 0));
  const rock = mesh(wobble(new THREE.ConeGeometry(r * 0.8, r * 1.5, 12, 4), 0.16, seed + 7, true), mat(0x9a7058));
  rock.rotation.x = Math.PI; rock.position.y = -2.5 - r * 0.75; g.add(rock);
  const r2 = rng(seed + 3);
  for (let i = 0; i < 3; i++) {
    const a = r2() * Math.PI * 2;
    g.add(place(mesh(new THREE.DodecahedronGeometry(r * (0.12 + r2() * 0.1), 0), mat(0x83604c)), Math.cos(a) * r * 0.55, -2.8 - r2() * r * 0.6, Math.sin(a) * r * 0.55));
  }
  return g;
}
function hill(x, z, r, h, color = 0x86c457) {
  const m = mesh(new THREE.SphereGeometry(r, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat(color));
  m.scale.y = h / r; return place(m, x, 0, z);
}
function tree(x, z, s = 1, seed = 1) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(0.11 * s, 0.16 * s, 0.8 * s, 6), mat(0x8a5532)), 0, 0.4 * s, 0));
  g.add(place(mesh(new THREE.IcosahedronGeometry(0.62 * s, 0), mat(0x4fa53e)), 0, 1.1 * s, 0));
  g.add(place(mesh(new THREE.IcosahedronGeometry(0.42 * s, 0), mat(0x7fd052)), -0.12 * s, 1.5 * s, 0.08 * s));
  g.rotation.y = seed; return place(g, x, 0, z);
}
const chibis = [];
function chibi(x, z, shirt, rotY = 0, extra) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(0.17, 0.25, 0.5, 8), mat(shirt)), 0, 0.25, 0));
  g.add(place(mesh(new THREE.SphereGeometry(0.3, 12, 9), mat(0xffdcbc)), 0, 0.78, 0));
  const hair = mesh(new THREE.SphereGeometry(0.315, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(0x5a341c));
  hair.rotation.x = -0.25; g.add(place(hair, 0, 0.8, 0));
  for (const sx of [-0.1, 0.1]) g.add(place(mesh(new THREE.SphereGeometry(0.045, 6, 4), mat(0x2a1a10)), sx, 0.77, 0.27));
  if (extra) extra(g);
  g.rotation.y = rotY; g.userData.dynamic = true; g.userData.phase = Math.random() * 6;
  chibis.push(g);
  return place(g, x, 0, z);
}
const hat = (color) => (g) => { g.add(place(mesh(new THREE.ConeGeometry(0.34, 0.42, 8), mat(color)), 0, 1.22, 0)); };
const pack = (g) => { g.add(place(mesh(new THREE.BoxGeometry(0.34, 0.36, 0.18), mat(0xa0683c)), 0, 0.42, -0.24)); };
const scroll = (g) => { const s = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 8), mat(0xfff1d6)); s.rotation.z = Math.PI / 2; g.add(place(s, 0.25, 0.4, 0.2)); };

// 日式城(天守):依弘前城的建築特色簡化(三層、白牆、銅瓦屋頂、正面帶切妻屋頂的出窗);只取特色,不照描照片
const WALL = 0xfbf7ee, ROOF = 0x55706a, STONE = 0xa39a8c, GOLD = 0xe0b04c, WIN = 0x2f2a26;
function frustum(w, d, h, top, color) {            // 底 w×d、頂縮成 top 倍的四角台(石垣、屋頂共用)
  const geo = new THREE.CylinderGeometry(top, 1, h, 4, 1); geo.rotateY(Math.PI / 4);
  const m = mesh(geo, mat(color)); m.scale.set(w / 2 / Math.SQRT1_2, 1, d / 2 / Math.SQRT1_2); return m;
}
function gable(r, len, color = ROOF) {               // 三角形的破風,尖端朝上、往前凸
  const geo = new THREE.CylinderGeometry(r, r, len, 3); geo.rotateX(-Math.PI / 2);
  const m = mesh(geo, mat(color)); m.scale.x = 1.5; return m;
}
function windows(g, n, w, y, z) {
  for (let i = 0; i < n; i++) g.add(place(mesh(new THREE.BoxGeometry(0.24, 0.22, 0.05), mat(WIN)), (i - (n - 1) / 2) * w, y, z));
}
function castle() {
  const g = new THREE.Group();
  g.add(place(frustum(3.4, 2.8, 1.3, 0.88, STONE), 0, 0.65, 0));                 // 石垣
  g.add(place(mesh(new THREE.BoxGeometry(3.05, 0.06, 2.45), mat(0x8a8173)), 0, 1.31, 0));
  g.add(place(mesh(new THREE.BoxGeometry(2.6, 1.0, 2.0), mat(WALL)), 0, 1.82, 0));  // 一層
  windows(g, 1, 0, 2.02, 1.01);
  for (const sx of [-1.0, 1.0]) {                                                  // 正面兩端的出窗,各有自己的三角屋頂
    g.add(place(mesh(new THREE.BoxGeometry(0.7, 0.55, 0.3), mat(WALL)), sx, 2.0, 1.12));
    g.add(place(mesh(new THREE.BoxGeometry(0.26, 0.2, 0.05), mat(WIN)), sx, 1.98, 1.28));
    g.add(place(gable(0.4, 0.42), sx, 2.42, 1.12));
  }
  g.add(place(frustum(3.4, 2.8, 0.5, 0.5, ROOF), 0, 2.57, 0));
  g.add(place(mesh(new THREE.BoxGeometry(2.0, 0.85, 1.6), mat(WALL)), 0, 3.25, 0));  // 二層
  windows(g, 2, 0.7, 3.3, 0.81);
  g.add(place(frustum(2.7, 2.2, 0.45, 0.45, ROOF), 0, 3.9, 0));
  g.add(place(gable(0.36, 0.55), 0, 4.02, 0.86));
  g.add(place(mesh(new THREE.BoxGeometry(1.4, 0.7, 1.1), mat(WALL)), 0, 4.47, 0));  // 三層
  windows(g, 2, 0.5, 4.52, 0.56);
  g.add(place(frustum(2.0, 1.7, 0.55, 0.18, ROOF), 0, 5.1, 0));
  g.add(place(gable(0.34, 0.9), 0, 5.28, 0.3));                                    // 頂層正面的山牆
  for (const sx of [-0.2, 0.2]) g.add(place(mesh(new THREE.ConeGeometry(0.07, 0.22, 5), mat(GOLD)), sx, 5.52, 0));
  // 招牌(貼圖,不烘)
  const sign = flat(new THREE.PlaneGeometry(1.2, 0.24), {
    map: canvasTex(256, 52, (c, w, h) => {
      c.fillStyle = "#6b3e22"; c.fillRect(0, 0, w, h);
      c.fillStyle = "#fff6e6"; c.font = "600 30px Georgia, serif"; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("KAOLINWING", w / 2, h / 2 + 2);
    }) }, SOLID);
  g.add(place(sign, 0, 1.55, 1.01));
  return g;
}

// 櫻花樹;樹冠位置記下來,花瓣從這裡飄
const sakuraSpots = [];
function sakura(x, z, s = 1, seed = 1) {
  const g = new THREE.Group(), r = rng(seed * 13);
  const trunk = mesh(new THREE.CylinderGeometry(0.1 * s, 0.18 * s, 1.1 * s, 6), mat(0x6b4630)); trunk.rotation.z = 0.12;
  g.add(place(trunk, 0, 0.55 * s, 0));
  const pinks = [0xf6bfd0, 0xfad6e1, 0xf0a6be];
  for (let i = 0; i < 6; i++) {
    const a = (i / 5) * Math.PI * 2 + r(), d = i ? 0.5 * s : 0, sz = (0.42 + r() * 0.2) * s;
    g.add(place(mesh(new THREE.IcosahedronGeometry(sz, 0), mat(pinks[i % 3])), Math.cos(a) * d, (1.35 + r() * 0.35) * s, Math.sin(a) * d));
  }
  g.rotation.y = seed;
  sakuraSpots.push(new THREE.Vector3(x, 1.5 * s, z));
  return place(g, x, 0, z);
}
function chest(x, z, rot = 0) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.BoxGeometry(0.7, 0.42, 0.46), mat(0xa0683c)), 0, 0.21, 0));
  const lid = mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.7, 10, 1, false, 0, Math.PI), mat(0xb8794a)); lid.rotation.z = Math.PI / 2;
  g.add(place(lid, 0, 0.42, 0));
  g.add(place(mesh(new THREE.BoxGeometry(0.72, 0.08, 0.48), mat(0xe0b04c)), 0, 0.3, 0));
  g.add(place(mesh(new THREE.BoxGeometry(0.12, 0.14, 0.06), mat(0xe0b04c)), 0, 0.36, 0.24));
  g.rotation.y = rot; return place(g, x, 0, z);
}
function signpost(x, z, rot = 0) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.3, 6), mat(0x8a5532)), 0, 0.65, 0));
  g.add(place(mesh(new THREE.BoxGeometry(0.9, 0.24, 0.06), mat(0xc99b62)), 0.25, 1.1, 0));
  g.add(place(mesh(new THREE.BoxGeometry(0.8, 0.22, 0.06), mat(0xb8884f)), -0.2, 0.8, 0.02));
  g.rotation.y = rot; return place(g, x, 0, z);
}
function flag(x, z) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), mat(0x6b3e22)), 0, 1.2, 0));
  g.add(place(mesh(new THREE.BoxGeometry(0.8, 0.5, 0.03), mat(0xe0a63e)), 0.42, 2.1, 0));
  return place(g, x, 0, z);
}
function disc(x, z, topColor, sideColor, r = 0.45) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(r, r, 0.08, 20), mat(sideColor)), 0, 0.04, 0));
  g.add(place(mesh(new THREE.CylinderGeometry(r, r, 0.08, 20), mat(topColor)), 0, 0.12, 0));
  return place(g, x, 0, z);
}

// 點擊範圍:看不見(不畫、不佔繪製次數),射線檢測照樣打得到
const hitArea = (geo) => flat(geo, { visible: false });

// ---------- 法術陣(中性幾何:同心圓、刻度、圓點) ----------
const runeTex = canvasTex(512, 512, (c, w) => {
  const m = w / 2; c.translate(m, m); c.strokeStyle = "#ffd970"; c.lineCap = "round";
  const ring = (r, lw, dash) => { c.setLineDash(dash || []); c.lineWidth = lw; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke(); };
  ring(240, 12); ring(214, 8, [10, 18]); ring(186, 9); ring(96, 9); ring(34, 6); c.setLineDash([]);
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; c.lineWidth = 8; c.beginPath(); c.moveTo(Math.cos(a) * 156, Math.sin(a) * 156); c.lineTo(Math.cos(a) * 186, Math.sin(a) * 186); c.stroke(); }
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + Math.PI / 6; c.beginPath(); c.arc(Math.cos(a) * 128, Math.sin(a) * 128, 16, 0, Math.PI * 2); c.lineWidth = 7; c.stroke(); }
});
const beamTex = canvasTex(8, 128, (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(255,240,180,0)"); g.addColorStop(0.7, "rgba(255,240,180,.75)"); g.addColorStop(1, "rgba(255,240,180,.2)");   // 底部變淡,不蓋住符文
  c.fillStyle = g; c.fillRect(0, 0, w, h);
});
const portals = [];
function portal(name, url, radius = 1.6) {
  const g = new THREE.Group(); g.userData.dynamic = true;
  const rune = { map: runeTex, depthWrite: false };   // 一般混色:加亮混色在淺綠草地上會洗成白的
  const outer = flat(new THREE.PlaneGeometry(radius * 2, radius * 2), rune);
  outer.rotation.x = -Math.PI / 2; outer.position.y = 0.1; g.add(outer);
  const inner = flat(new THREE.PlaneGeometry(radius * 1.1, radius * 1.1), rune);
  inner.rotation.x = -Math.PI / 2; inner.position.y = 0.12; g.add(inner);
  const beam = flat(new THREE.CylinderGeometry(radius * 0.8, radius * 0.9, 6, 24, 1, true), { map: beamTex, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending });
  beam.position.y = 3; g.add(beam);
  const hit = hitArea(new THREE.CylinderGeometry(radius * 1.05, radius * 1.05, 3.2, 12));
  hit.position.y = 1.5; g.add(hit);
  const disc = hitArea(new THREE.CircleGeometry(radius * 1.05, 32));   // 只有地上的圓,不含光柱
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.1; g.add(disc);
  const ptsGeo = new THREE.BufferGeometry(), n = 26, pos = new Float32Array(n * 3), r = rng(name.length * 31);
  for (let i = 0; i < n; i++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * radius * 0.85; pos.set([Math.cos(a) * d, r() * 4, Math.sin(a) * d], i * 3); }
  ptsGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const motes = new THREE.Points(ptsGeo, new THREE.PointsMaterial({ map: whiteTex, alphaTest: 0.3, color: 0xfff3b8, size: 0.12, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));   // 白貼圖與 alphaTest 是為了跟花瓣共用著色程式
  g.add(motes);
  const ring = flat(new THREE.RingGeometry(0.88, 1, 48), { color: 0xfff0a8, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.14; ring.visible = false; g.add(ring);   // 傳送時往外擴散的光環
  const arrowG = new THREE.Group(); arrowG.userData.dynamic = true;
  const arrow = mesh(new THREE.ConeGeometry(0.32, 0.6, 4), mat(0xffd166)); arrow.rotation.x = Math.PI; arrowG.add(arrow);
  arrowG.position.y = 4.2; g.add(arrowG);
  const p = { name, url, radius, group: g, outer, inner, beam, beamMat: beam.material, motes, ring, arrow: arrowG, hit, disc, hover: 0, ang: 0 };
  hit.userData.target = disc.userData.target = { kind: "portal", app: name }; portals.push(p);
  return g;
}
// 法術陣底下的石台:淺色石邊 + 深藍石面,金色符文才看得清楚。靜態,烘進島的網格(不加繪製次數)
function dais(radius = 1.6) {
  const g = new THREE.Group();
  g.add(place(mesh(new THREE.CylinderGeometry(radius * 1.16, radius * 1.2, 0.06, 28), mat(0xcfc6b4)), 0, 0.03, 0));
  g.add(place(mesh(new THREE.CylinderGeometry(radius * 1.04, radius * 1.04, 0.04, 28), mat(0x2f2c5c)), 0, 0.06, 0));
  return g;
}
const portalOf = (app) => portals.find((p) => p.name === app);

// ---------- 立牌(插在法術陣旁;整支轉向鏡頭,怎麼轉視角都讀得到字) ----------
let signFloor = 1, signGoal = 32;   // 立牌最小放大倍數、全景時名稱牌的目標高度(px)
const signs = [], maxAniso = renderer.capabilities.getMaxAnisotropy();
const BOARD_TINT = 0xe6dccb, BOARD_HOT = 0xffffff;
function plankTex(text, serif) {
  const t = canvasTex(512, 128, (c, w, h) => {
    c.fillStyle = "#E7C188"; c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(122,74,42,.22)"; c.lineWidth = 3;           // 木紋
    for (let y = 22; y < h; y += 28) { c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + 7, w * 0.62, y - 7, w, y + 3); c.stroke(); }
    c.fillStyle = "#6B3E22";                                          // 釘子
    for (const [x, y] of [[18, 18], [w - 18, 18], [18, h - 18], [w - 18, h - 18]]) { c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = "#3A2A1E"; c.textAlign = "center"; c.textBaseline = "middle";
    c.font = serif ? '700 72px Georgia, "Songti TC", serif' : '700 60px "PingFang TC", system-ui, sans-serif';
    c.fillText(text, w / 2, h / 2 + 4, w - 70);
  });
  t.anisotropy = maxAniso; return t;
}
function sign(app, title, x, z) {
  const g = new THREE.Group(); g.userData.dynamic = true;
  const sub = new THREE.Group(); sub.userData.dynamic = true;         // 支援、隱私兩塊:縮太遠時整組收起
  g.add(place(mesh(new THREE.CylinderGeometry(0.09, 0.11, 3.55, 6), mat(0x7a4a2a)), 0, 1.77, 0), sub);
  const hits = [];
  const board = (parent, kind, text, w, h, y, dx, serif) => {
    parent.add(place(mesh(new THREE.BoxGeometry(w, h, 0.12), mat(0x8a5532)), dx, y, 0.18));   // 釘在柱子前面,柱子不穿過字
    const face = flat(new THREE.PlaneGeometry(w - 0.1, h - 0.1), { map: plankTex(text, serif), color: BOARD_TINT }, SOLID);
    parent.add(place(face, dx, y, 0.245));
    const hit = hitArea(new THREE.BoxGeometry(w + 0.5, h + 0.14, 0.6));   // 比牌子大一圈,手指好點
    hit.userData.target = face.userData.target = { kind, app, face }; parent.add(place(hit, dx, y, 0.18)); hits.push(hit);
  };
  board(g, "name", title, 3.0, 0.78, 3.15, 0, true);
  board(sub, "support", "支援 · Support", 2.1, 0.56, 2.3, 0.32);
  board(sub, "privacy", "隱私 · Privacy", 2.1, 0.56, 1.55, -0.32);
  sub.visible = false;
  signs.push({ app, group: g, sub, hits, shown: false, px: 0 });
  return place(g, x, 0, z);
}

// ---------- 吊橋 ----------
function bridge(a, b, width = 1.3, sag = 0.7, { planks = [0xc99b62, 0xb8884f], rope: ropeColor = 0x7a4a2a, railH = 0.75, post: postColor = 0x8a5532 } = {}) {
  const g = new THREE.Group();
  const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
  const n = Math.max(8, Math.round(len / 0.42));
  const at = (t) => new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0));
  const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, p = at(t), q = at(Math.min(1, t + 0.01));
    const pl = mesh(new THREE.BoxGeometry(width, 0.09, 0.3), mat(planks[i % 2]));
    pl.position.copy(p); pl.lookAt(q); g.add(pl);
  }
  const rope = mat(ropeColor);
  for (const s of [-1, 1]) {
    const off = side.clone().multiplyScalar(s * width / 2), rail = [], low = [];
    for (let i = 0; i <= 20; i++) { const p = at(i / 20).add(off); low.push(p.clone()); rail.push(p.add(new THREE.Vector3(0, railH, 0))); }
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), 30, 0.045, 5), rope));
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(low), 30, 0.04, 5), rope));
    for (const t of [0, 1]) { const post = mesh(new THREE.CylinderGeometry(0.09, 0.11, railH * 1.73, 6), mat(postColor)); post.position.copy(at(t).add(off)).add(new THREE.Vector3(0, railH * 0.67, 0)); g.add(post); }
    for (let k = 1; k < 6; k++) { const v = mesh(new THREE.CylinderGeometry(0.025, 0.025, railH, 4), rope); v.position.copy(at(k / 6).add(off)).add(new THREE.Vector3(0, railH / 2, 0)); g.add(v); }
  }
  return g;
}

// ---------- 雲 ----------
const clouds = [];
// 雲與水花不打光,照面的方向直接上三階顏色(白 → 淡藍):打光的話,底面會被地面的暖色光照成灰土色
const cloudTones = [0xffffff, 0xeaf4fb, 0xc3dbee].map((c) => new THREE.Color(c)), sunDir = sun.position.clone().normalize();
const CLOUD = { shadow: false, ink: CLOUD_INK, material: flatMat(),
  tone: (x, y, z) => { const d = x * sunDir.x + y * sunDir.y + z * sunDir.z; return cloudTones[d > 0.35 ? 0 : d > -0.15 ? 1 : 2]; } };
function cloud(x, y, z, s, seed) {
  const g = new THREE.Group(), r = rng(seed), k = 4 + Math.floor(r() * 3);
  for (let i = 0; i < k; i++) {
    const m = mesh(new THREE.IcosahedronGeometry(1, 1), mat(0xffffff));
    const sc = 0.8 + r() * 0.9; m.scale.set(sc * 1.3, sc * 0.8, sc);
    g.add(place(m, (i - k / 2) * 1.1 + r() * 0.5, r() * 0.5, r() * 0.8 - 0.4));
  }
  g.position.set(x, y, z); g.scale.setScalar(s); scene.add(g);
  bake(g, { ...CLOUD, outline: 0.05 / s });   // 除以縮放:描邊跟著雲一起放大,不除的話大朵雲的框是島的 3 倍粗
  g.userData.speed = 0.25 + (seed % 5) * 0.08; clouds.push(g);
}

// ---------- 組場景 ----------
const MAIN = new THREE.Vector3(0, 0, 0);
const SAT = { reversi: new THREE.Vector3(-14, 1.6, -6), checkers: new THREE.Vector3(13.5, 2.4, -7.5) };

const main = island(7, 11); world.add(main);
main.add(hill(-3.6, -2.8, 2.6, 1.4), hill(3.8, -3.2, 2.2, 1.6, 0x7cbb50), hill(-0.6, -4.4, 1.8, 0.9, 0x95cf62));
const keep = castle(); keep.position.set(0.2, 0, -0.9); keep.userData.dynamic = true; main.add(keep);   // 不併進島:直式時要轉向
const plaza = mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.04, 14), mat(0xeedcb4)); plaza.scale.z = 0.7; main.add(place(plaza, 0.4, 0.02, 2.4));
main.add(sakura(-2.6, -0.4, 1.1, 1), sakura(2.9, -0.9, 1.0, 2), sakura(-4.8, 1.4, 1.05, 3), sakura(4.8, 0.9, 0.95, 4));
main.add(tree(-5.2, -1.6, 0.9, 2), tree(2.9, -4.6, 0.8, 4), tree(-2.4, 4.2, 0.75, 5));
main.add(chest(1.9, 1.6, -0.5), signpost(-1.4, 3.4, 0.4), flag(-3.3, -2.0));
const bench = new THREE.Group();
bench.add(place(mesh(new THREE.BoxGeometry(1.2, 0.1, 0.6), mat(0xa0683c)), 0, 0.55, 0));
for (const [bx, bz] of [[-0.5, -0.22], [0.5, -0.22], [-0.5, 0.22], [0.5, 0.22]]) bench.add(place(mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), mat(0x7a4a2a)), bx, 0.27, bz));
bench.add(place(mesh(new THREE.BoxGeometry(0.45, 0.2, 0.35), mat(0xfff1d6)), -0.2, 0.7, 0));
bench.position.set(-2.6, 0, 1.6); bench.rotation.y = 0.4; main.add(bench);
main.add(chibi(-2.4, 2.4, 0xd9573b, 2.6, hat(0x4f7a9a)), chibi(2.3, 2.8, 0x6b8e4e, -0.4, pack), chibi(3.6, -1.2, 0xe0a63e, -1.2, scroll), chibi(-4.6, -3.4, 0x4f7a9a, 0.6, hat(0xd9573b)));
const fr = rng(99);
for (let i = 0; i < 18; i++) {
  const a = fr() * Math.PI * 2, d = 2.5 + fr() * 3.8;
  main.add(place(mesh(new THREE.IcosahedronGeometry(0.09, 0), mat([0xff7aa2, 0xffd166, 0xffffff][i % 3])), Math.cos(a) * d, 0.08, Math.sin(a) * d));
}
// 水池 → 小溪 → 瀑布接成一條,都沿著 FLOW 這個方位往外流(島緣在這個方向的半徑約 6.85)
const WATER = 0x8fd6f5, BANK = 0x86b558, FLOW = 0.69, flowAt = (r, y) => new THREE.Vector3(Math.cos(FLOW) * r, y, Math.sin(FLOW) * r);
for (const [r, top, color] of [[1.25, 0.02, BANK], [1.1, 0.055, WATER]]) { const m = mesh(new THREE.CylinderGeometry(r, r, 0.05, 14), mat(color)); m.scale.z = 0.7; m.userData.noLine = true; main.add(place(m, 4.2, top - 0.025, 3.2)); }
for (const [w, to, top, color] of [[1.06, 6.88, 0.015, BANK], [0.8, 6.95, 0.045, WATER]]) {
  const m = mesh(new THREE.BoxGeometry(w, 0.05, to - 5.6), mat(color)); m.position.copy(flowAt((to + 5.6) / 2, top - 0.025)); m.rotation.y = Math.PI / 2 - FLOW; m.userData.noLine = true; main.add(m);
}
// 土路:城門 → 廣場 → 兩座吊橋,看得出路通往哪裡(繞開山丘、樹與水池);寬窄略有變化
const roadR = rng(61);
function road(points, n = 22, w = 0.33, y = 0.02) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, y, z))), rim = [], v = [];
  for (let i = 0; i <= n; i++) {
    const p = curve.getPointAt(i / n), t = curve.getTangentAt(i / n), k = w * (0.85 + roadR() * 0.3);
    rim.push([p.x + t.z * k, y, p.z - t.x * k], [p.x - t.z * k, y, p.z + t.x * k]);
  }
  for (let i = 0; i < n * 2; i += 2) v.push(...rim[i], ...rim[i + 1], ...rim[i + 2], ...rim[i + 1], ...rim[i + 3], ...rim[i + 2]);
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  const m = mesh(geo, mat(0xeedcb4)); m.userData.noLine = true; return m;
}
main.add(road([[0.2, 0.5], [0.35, 1.6]], 4),
  road([[-0.7, 2.2], [-1.6, 1.0], [-3.4, 0.45], [-5.2, -0.3], [-5.95, -1.2], [-6.0, -2.5]]),
  road([[1.6, 2.6], [2.9, 1.75], [3.55, 0.5], [4.7, -0.35], [5.7, -1.1], [5.8, -3.1]]));
// 池上的紅色小拱橋(sag 取負值 = 往上拱)
main.add(bridge(new THREE.Vector3(3.0, 0.05, 3.3), new THREE.Vector3(5.4, 0.05, 3.1), 0.6, -0.35,
  { planks: [0xc8432e, 0xb33a28], rope: 0xa3301f, railH: 0.32, post: 0x8e2a1d }));
const fallTex = canvasTex(64, 256, (c, w, h) => {      // 水紋:長短不一的直條;超出下緣的接回上緣,捲動時沒有接縫
  c.fillStyle = "rgba(150,217,247,.88)"; c.fillRect(0, 0, w, h);
  c.strokeStyle = "#fff"; c.lineCap = "round"; const r = rng(17);
  for (let i = 0; i < 16; i++) { const x = 5 + (i % 8) * 7.7, y = r() * h, l = 24 + r() * 50; c.lineWidth = 2 + r() * 2.5; for (const o of [0, -h]) { c.beginPath(); c.moveTo(x, y + o); c.lineTo(x, y + o + l); c.stroke(); } }
});
fallTex.wrapT = THREE.RepeatWrapping; fallTex.repeat.set(1, 2);
const FALL_H = 7.2, fallGeo = new THREE.PlaneGeometry(0.8, FALL_H, 1, 3);
fallGeo.setAttribute("color", new THREE.Float32BufferAttribute([1, 1, 0.9, 0.35].flatMap((a) => [1, 1, 1, a, 1, 1, 1, a]), 4));   // 往下漸漸變淡
const fall = flat(fallGeo, { map: fallTex, depthWrite: false });
fall.position.copy(flowAt(6.96, 0.045 - FALL_H / 2)); fall.rotation.y = Math.PI / 2 - FLOW; main.add(fall);
const foam = new THREE.Group(); foam.userData.dynamic = true; main.add(foam);   // 水花:跟雲同一種畫法,不併進島
for (let i = 0; i < 4; i++) foam.add(place(mesh(new THREE.IcosahedronGeometry(0.6 + i * 0.15, 1), mat(0xffffff)), 4.95 + i * 0.3, -7.3, 4.3 + (i % 2) * 0.4));

// 櫻花瓣:一次畫完(Points);一部分從樹冠落下,一部分從島上方飄過,掉出島外就重新從上面開始
const petalTex = canvasTex(32, 32, (c) => {
  c.fillStyle = "#ffd3df"; c.beginPath(); c.ellipse(16, 16, 13, 7, -0.6, 0, Math.PI * 2); c.fill();
  c.strokeStyle = "#e98aa8"; c.lineWidth = 2; c.stroke();
});
const PETALS = 150, petalPos = new Float32Array(PETALS * 3), petalV = [], pr = rng(5);
function spawnPetal(i, first) {
  const fromTree = i % 5 < 3, sp = sakuraSpots[i % sakuraSpots.length], a = pr() * Math.PI * 2, d = pr() * (fromTree ? 1.0 : 6.5);
  const cx = fromTree ? sp.x : 0, cz = fromTree ? sp.z : 0, top = fromTree ? sp.y + pr() * 0.5 : 3 + pr() * 4;
  petalPos.set([cx + Math.cos(a) * d - (fromTree ? 0 : 3), first ? top - pr() * 8 : top, cz + Math.sin(a) * d], i * 3);
  petalV[i] = { fall: 0.3 + pr() * 0.35, sway: 0.5 + pr() * 0.8, ph: pr() * 6.3 };
}
for (let i = 0; i < PETALS; i++) spawnPetal(i, true);
const petalGeo = new THREE.BufferGeometry(); petalGeo.setAttribute("position", new THREE.BufferAttribute(petalPos, 3));
const petals = new THREE.Points(petalGeo, new THREE.PointsMaterial({ map: petalTex, size: 0.9, transparent: true, alphaTest: 0.3, depthWrite: false }));
world.add(petals);

const rev = island(4.2, 23, { grass: 0xa9d973 }); rev.position.copy(SAT.reversi); world.add(rev);
rev.add(dais(), portal("reversi", "https://kaolinwing.com/reversi/about/"));   // 介紹頁;跟下面 URLS 的 about 一樣,要改時兩處一起改
rev.add(sign("reversi", "Reversi Pace", 2.1, 1.9));
rev.add(disc(-0.6, -2.9, 0xfffbf0, 0x2a1d15), disc(-2.6, 0.9, 0x2a1d15, 0xfffbf0), disc(2.0, -1.8, 0x2a1d15, 0xfffbf0, 0.4));
const stack = disc(2.6, -0.4, 0xfffbf0, 0x2a1d15, 0.4); stack.add(place(disc(0, 0, 0x2a1d15, 0xfffbf0, 0.4), 0, 0.16, 0)); rev.add(stack);
rev.add(tree(-2.6, -2.0, 0.85, 6), chibi(-0.4, 2.7, 0x6b3e22, 0.4, scroll), chest(-2.3, 2.2, 0.6));

const chk = island(4.2, 37, { grass: 0x9bd065 }); chk.position.copy(SAT.checkers); world.add(chk);
chk.add(dais(), portal("checkers", "https://kaolinwing.com/checkers/about/"));
chk.add(place(mesh(new THREE.BoxGeometry(1.7, 0.1, 1.7), mat(0x5a3620)), -2.4, 0.05, 1.2));
for (let i = 0; i < 16; i++) {                   // 棋盤 4×4 格
  const x = i % 4, z = i >> 2, m = mesh(new THREE.PlaneGeometry(0.4, 0.4), mat((x + z) % 2 ? 0x8a5532 : 0xe9c995));
  m.rotation.x = -Math.PI / 2; m.userData.noLine = true; chk.add(place(m, -3 + x * 0.4, 0.105, 0.6 + z * 0.4));
}
chk.add(sign("checkers", "Checkers Pace", 2.1, 1.9));
const king = disc(0.6, -2.9, 0xa32d1f, 0x7a1f15, 0.38); king.add(place(disc(0, 0, 0xa32d1f, 0x7a1f15, 0.38), 0, 0.16, 0));
king.add(place(mesh(new THREE.ConeGeometry(0.2, 0.25, 5), mat(0xe0b04c)), 0, 0.45, 0)); chk.add(king);
chk.add(disc(2.6, -1.0, 0xfffbf0, 0xd6be96, 0.36), disc(-1.0, 2.6, 0xa32d1f, 0x7a1f15, 0.36));
chk.add(tree(2.4, -2.4, 0.9, 7), chibi(-1.6, -2.2, 0x4f7a9a, 0.6, hat(0xe0a63e)));

function edge(from, to, r) { const d = new THREE.Vector3(to.x - from.x, 0, to.z - from.z).normalize(); return new THREE.Vector3(from.x + d.x * r, from.y + 0.05, from.z + d.z * r); }
world.add(bridge(edge(MAIN, SAT.reversi, 6.6), edge(SAT.reversi, MAIN, 3.9), 1.3, 0.9));
world.add(bridge(edge(MAIN, SAT.checkers, 6.6), edge(SAT.checkers, MAIN, 3.9), 1.3, 0.9));

// 烘焙:整個群島的靜態物件 → 一個網格;每個小人、箭頭各自一個
bake(world, { outline: 0.05 });
chibis.forEach((c) => bake(c, { outline: 0.03 }));
portals.forEach((p) => bake(p.arrow, { outline: 0.03 }));
signs.forEach((s) => { bake(s.group, { outline: 0.03 }); bake(s.sub, { outline: 0.03 }); });
bake(keep, { outline: 0.04 });
bake(foam, CLOUD);

// 遠景:幾座淡淡的小浮島,只當背景(沒有立牌、點不到),霧讓它們越遠越白;全部併成一個網格。
// 前四座對準橫式、直式全景的空處(避開左上標題),後三座給轉到背面時看
const far = new THREE.Group(); scene.add(far);
[[34.7, -8.6, -57, 3.6], [-3.8, -10.8, -54.8, 2.3], [-54, -12.2, -21.5, 3.2], [-54, -12.2, 13.8, 2.6], [50, -13, 32, 3.4], [8, -15, 62, 3], [-46, -14, 44, 3.6]].forEach(([x, y, z, r], i) => {
  const g = island(r, 3 + i * 5, { grass: 0x8fc85f });
  g.add(hill(r * 0.2, -r * 0.1, r * 0.55, r * 0.6), tree(-r * 0.4, r * 0.3, r * 0.4, i), tree(r * 0.5, r * 0.35, r * 0.32, i + 1)); far.add(place(g, x, y, z));
});
const haze = new THREE.Color();
bake(far, { outline: 0, shadow: false, tone: (x, y, z, c) => haze.copy(c).lerp(scene.fog.color, 0.2) });   // 顏色先摻一點霧色,不會被當成可以去的島

const cr = rng(7);
for (let i = 0; i < 11; i++) cloud((cr() - 0.5) * 90, -18 - cr() * 4, (cr() - 0.5) * 50 - 10, 1.5 + cr() * 1.4, i + 1);
for (let i = 0; i < 4; i++) cloud((cr() - 0.5) * 70, 3 + cr() * 6, -30 - cr() * 14, 1.1 + cr(), i + 40);

// ---------- 鏡頭 ----------
const target = new THREE.Vector3(0, 0, -2.5), homeTarget = target.clone(), warpAim = target.clone();   // warpAim:傳送時 target 慢慢移過去的位置
const cam = { r: 44, theta: 0.32, phi: 1.02 }, goal = { ...cam }, home = { ...cam };
let rMin = 16, rMax = 80, userMoved = false;
function fitHome() {
  const w = stage.clientWidth, h = stage.clientHeight, aspect = w / h;
  renderer.setSize(w, h, false);
  camera.aspect = aspect;
  const portrait = aspect < 0.9;
  camera.fov = portrait ? 45 : 35; camera.updateProjectionMatrix();
  const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.min(1, aspect);
  Object.assign(home, { r: Math.max(30, (portrait ? 12 : 16.5) / half), theta: portrait ? Math.PI / 2 : 0.32, phi: portrait ? 0.92 : 1.02 });
  homeTarget.set(0, portrait ? 2.2 : 4.4, portrait ? -4.2 : -2.5);   // 往上看一點,島往下移,名牌才不壓到島
  rMax = home.r * 1.6; rMin = Math.min(16, home.r * 0.4);
  signFloor = portrait ? 1.3 : 1; signGoal = portrait ? 28 : 32;
  keep.rotation.y = portrait ? Math.PI / 2 - 0.25 : 0.15;   // 城的正面朝向鏡頭(直式鏡頭從側面看)
  renderer.shadowMap.needsUpdate = true;     // 名稱牌在螢幕上至少這麼高(px),見 tick
  scene.fog.near = home.r * 0.9; scene.fog.far = home.r * 2.6;
}
function goHome() { Object.assign(goal, home); target.copy(homeTarget); userMoved = false; }
fitHome(); Object.assign(cam, home); goHome();
const clampGoal = () => { goal.r = Math.min(rMax, Math.max(rMin, goal.r)); goal.phi = Math.min(1.32, Math.max(0.5, goal.phi)); };
function applyCamera() {
  const sp = Math.sin(cam.phi);
  camera.position.set(target.x + cam.r * sp * Math.sin(cam.theta), target.y + cam.r * Math.cos(cam.phi), target.z + cam.r * sp * Math.cos(cam.theta));
  camera.lookAt(target);
}
const zoomed = () => goal.r < home.r * 0.85;
// 左右平移 dxPx 像素(手指或觸控板往右 = 正),換算成目標處的世界距離
function pan(dxPx) {
  if (!dxPx) return;
  const unitsPerPx = 2 * cam.r * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.max(1, stage.clientHeight);
  const p = panTarget(target, homeTarget, dxPx, cam.theta, unitsPerPx);
  target.x = p.x; target.z = p.z; userMoved = true;
}
function syncTouchAction() { canvas.style.touchAction = touchAction(goal.r, home.r); }

// ---------- 迴圈的啟停 ----------
let ready = false, running = false, lastInput = performance.now(), visible = true, shadowTick = 0, last = performance.now();
function wake() { lastInput = performance.now(); if (ready && !running && visible && !document.hidden) { running = true; last = performance.now(); requestAnimationFrame(tick); } }
let resizeT;
new ResizeObserver(() => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    fitHome();
    Object.assign(goal, viewAfterResize(goal, home, userMoved, rMin, rMax));
    if (!userMoved) target.copy(homeTarget);
    syncTouchAction(); wake();
  }, 80);
}).observe(stage);
const T_BUILT = Math.round(performance.now());   // ?stats 用:場景建好、開始編譯著色程式的時間
// 著色程式先在背景編,編好才畫第一張:這段時間首屏圖留著、網頁不卡。編到一半 WebGL 失效就不畫,首屏圖與說明才不會被空白的 3D 蓋掉
let readyText = "";                              // ?stats 用:編好的時間與方式(bg 背景編好、sync 瀏覽器不支援背景編譯、timeout 等太久直接畫)
compiledOrTimeout(renderer.compileAsync(scene, camera)).then((done) => {
  if (renderer.getContext().isContextLost()) return;
  readyText = `${Math.round(performance.now())} ${!done ? "timeout" : renderer.extensions.has("KHR_parallel_shader_compile") ? "bg" : "sync"}`;
  ready = true; wake();
});
new IntersectionObserver((en) => { visible = en[0].isIntersecting; if (visible) wake(); }, { threshold: 0 }).observe(stage);
document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });

// ---------- 操作 ----------
const pts = new Map(); let gesture = null, lastPinch = 0;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const tmp = new THREE.Vector3();
function pick(x, y) {
  const rc = canvas.getBoundingClientRect();
  ndc.set(((x - rc.left) / rc.width) * 2 - 1, -((y - rc.top) / rc.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const boards = signs.flatMap((s) => s.hits).filter((h) => h.parent.visible);
  // 先看點到的是不是看得到的東西(牌面、地上的圓),都不是才用放大的點擊範圍:牌子放大的那一圈會疊到法術陣
  for (const objs of [boards.map((h) => h.userData.target.face), portals.map((p) => p.disc), [...portals.map((p) => p.hit), ...boards]]) {
    const hit = ray.intersectObjects(objs, false)[0];
    if (hit) return hit.object.userData.target;
  }
  return null;
}
let hot = null;
function setHot(t) {
  hot = t;
  portals.forEach((q) => { if (q.hover < 2) q.hover = t && t.kind === "portal" && t.app === q.name ? 1 : 0; });
  canvas.classList.toggle("hot", !!t);
  paintBoards();
}
canvas.addEventListener("pointerdown", (e) => {
  if (!gesture) gesture = { button: e.button, cancelled: false, maxPointers: 0, moved: 0 };
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gesture.maxPointers = Math.max(gesture.maxPointers, pts.size);
  if (pts.size === 2) { const [a, b] = [...pts.values()]; lastPinch = Math.hypot(a.x - b.x, a.y - b.y); }
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* 觸控已被系統接手時會丟例外,略過 */ }
  wake();
});
canvas.addEventListener("pointermove", (e) => {
  if (!pts.has(e.pointerId)) {
    if (e.pointerType === "mouse") {
      setHot(pick(e.clientX, e.clientY));
      wake();                                   // 滑鼠在場景上移動就恢復動畫(閒置 10 秒會暫停省電)
    }
    return;
  }
  const prev = pts.get(e.pointerId), dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gesture.moved += Math.abs(dx) + Math.abs(dy);
  if (pts.size === 1) {
    const ax = dragAxes(e.pointerType, zoomed());
    if (ax.theta) goal.theta -= dx * 0.0055;
    if (ax.phi) goal.phi -= dy * 0.004;
    if (gesture.moved > 6) { canvas.classList.add("dragging"); userMoved = true; }
  } else if (pts.size === 2) {
    const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch) { goal.r *= lastPinch / d; userMoved = true; }
    lastPinch = d;
    pan(dx / 2);                                // 兩指中點左右移動 = 平移(每次只更新一指,中點移一半)
  }
  clampGoal(); wake();
});
function release(e, cancelled) {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId);
  if (cancelled && gesture) gesture.cancelled = true;
  if (pts.size < 2) lastPinch = 0;
  if (pts.size === 0 && gesture) {
    const g = gesture; gesture = null; canvas.classList.remove("dragging");
    if (isTap(g)) { const t = pick(e.clientX, e.clientY); act(tapAction(t && { kind: t.kind, app: t.app }, dialogApp)); }
    syncTouchAction();
  }
}
canvas.addEventListener("pointerup", (e) => release(e, false));
canvas.addEventListener("pointercancel", (e) => release(e, true));
canvas.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && hot) setHot(null); });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
// iOS Safari:touch-action 擋不住雙指縮放整頁,改在觸控事件上攔(手勢本身仍由上面的 pointer 事件處理)
for (const type of ["touchstart", "touchmove"]) canvas.addEventListener(type, (e) => { if (blockTouch(e.touches.length, zoomed())) e.preventDefault(); }, { passive: false });
canvas.addEventListener("gesturestart", (e) => e.preventDefault());   // Safari 專有的縮放手勢事件
canvas.addEventListener("wheel", (e) => {
  const mode = wheelMode({ ctrlKey: e.ctrlKey, deltaX: e.deltaX, deltaY: e.deltaY, scrollY: window.scrollY, r: goal.r, rMin, rMax });
  if (mode === "page") return;
  e.preventDefault();                            // 也擋掉 Mac 觸控板左右滑的「上一頁」手勢
  if (mode === "pan") { pan(-e.deltaX * (e.deltaMode === 1 ? 16 : 1)); wake(); return; }
  goal.r *= Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)); clampGoal(); userMoved = true; syncTouchAction(); wake();
}, { passive: false });
document.querySelectorAll("[data-cam]").forEach((b) => b.addEventListener("click", () => camAction(b.dataset.cam)));
function camAction(k) {
  if (k === "home") goHome(); else { goal.r *= k === "in" ? 0.72 : 1.38; clampGoal(); userMoved = true; }
  syncTouchAction(); wake();
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && dialogApp) { closeDialog(); return; }
  const t = e.target, a = keyAction({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, targetIsInput: !!(t && t.closest && t.closest("input, textarea, [contenteditable]")) });
  if (a) camAction(a);
});

// ---------- 對話框(點名稱牌跳出;內容在 index.html 的 template) ----------
const URLS = {
  reversi: { about: "https://kaolinwing.com/reversi/about/", support: "https://kaolinwing.com/reversi/", privacy: "https://kaolinwing.com/reversi/privacy.html" },
  checkers: { about: "https://kaolinwing.com/checkers/about/", support: "https://kaolinwing.com/checkers/", privacy: "https://kaolinwing.com/checkers/privacy.html" },
};
const msg = document.getElementById("msg"), msgBody = document.getElementById("msg-body");
let dialogApp = null;
function paintBoards() {
  for (const s of signs) for (const h of s.hits) {
    const t = h.userData.target, lit = (hot && hot.face === t.face) || (t.kind === "name" && t.app === dialogApp);
    t.face.material.color.setHex(lit ? BOARD_HOT : BOARD_TINT);
  }
  wake();
}
let opener = null;
function openDialog(app, from = null) {
  opener = from;
  const tpl = document.querySelector(`template[data-app="${app}"]`); if (!tpl) return;
  msgBody.replaceChildren(tpl.content.cloneNode(true));
  msg.setAttribute("aria-label", msgBody.querySelector("h2").textContent);
  msg.hidden = false; msg.classList.remove("pop"); void msg.offsetWidth; msg.classList.add("pop");
  dialogApp = app; document.body.classList.add("talking"); paintBoards();
  const first = msgBody.querySelector("a"); if (first) first.focus({ preventScroll: true });
}
function closeDialog() {
  if (!dialogApp) return;
  dialogApp = null; msg.hidden = true; document.body.classList.remove("talking"); paintBoards();
  if (opener && msg.contains(document.activeElement) || opener && document.activeElement === document.body) opener.focus({ preventScroll: true });
  opener = null;
}
// 鍵盤:Tab 到島的按鈕 → 對應的名稱牌亮起;Enter 打開對話框,關掉後焦點回到按鈕
document.querySelectorAll(".keys [data-open]").forEach((b) => {
  const nameTarget = () => signs.find((s) => s.app === b.dataset.open).hits[0].userData.target;
  b.addEventListener("focus", () => setHot(nameTarget()));
  b.addEventListener("blur", () => { if (hot === nameTarget()) setHot(null); });
  b.addEventListener("click", () => (dialogApp === b.dataset.open ? closeDialog() : openDialog(b.dataset.open, b)));
});
function act(a) {
  if (a.type === "open") openDialog(a.app);
  else if (a.type === "close") closeDialog();
  else if (a.type === "warp") warp(portalOf(a.app), URLS[a.app][a.page]);
}
msg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) { closeDialog(); return; }
  const a = e.target.closest("a[data-warp]");
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || reduce.matches) return;
  e.preventDefault(); warp(portalOf(a.dataset.warp), a.href);
});

// ---------- 傳送 ----------
// 法術陣先轉快、放大、光柱拉高、地面光環擴散,最後畫面變白,1.6 秒後才換頁(時間軸在 logic.js 的 warpFx,有測試)
let warping = false, warpP = null, warpStart = 0, warpUrl = "", warpGone = false, resetT = 0;
const flash = document.querySelector(".flash");
function warp(p, url = p.url) {
  if (warping) return;
  if (reduce.matches) { location.assign(url); return; }
  warping = true; warpP = p; warpStart = performance.now(); warpUrl = url; warpGone = false;
  closeDialog();
  tmp.setFromMatrixPosition(p.group.matrixWorld).project(camera);
  const rc = canvas.getBoundingClientRect();
  flash.style.setProperty("--fx", (rc.left + (tmp.x + 1) / 2 * rc.width) + "px");
  flash.style.setProperty("--fy", (rc.top + (1 - tmp.y) / 2 * rc.height) + "px");
  warpAim.copy(target).lerp(tmp.setFromMatrixPosition(p.group.matrixWorld), 0.6);
  goal.r = Math.max(rMin, goal.r * 0.45);
  p.hover = 2; document.body.classList.add("warping"); wake();
  setTimeout(leave, WARP_MS + 150);            // 分頁被藏起來、畫面停了也照樣換頁
  clearTimeout(resetT); resetT = setTimeout(resetWarp, WARP_MS + 3000);   // 沒導走時不讓畫面停在全白
}
function leave() { if (warping && !warpGone) { warpGone = true; location.assign(warpUrl); } }
function applyWarp(now) {
  const p = warpP, fx = warpFx(now - warpStart);
  p.outer.scale.setScalar(fx.scale); p.inner.scale.setScalar(fx.scale);
  p.beam.scale.set(1 + 0.6 * fx.beam, fx.lift, 1 + 0.6 * fx.beam); p.beam.position.y = 3 * fx.lift;
  p.beamMat.opacity = Math.min(1, 0.4 + fx.beam * 0.6);
  p.motes.material.size = 0.12 * (1 + fx.beam * 1.5);
  p.ring.visible = fx.ring > 0; p.ring.scale.setScalar(p.radius * (1 + fx.ring * 3)); p.ring.material.opacity = (1 - fx.ring) * 0.9;
  flash.style.opacity = fx.flash;
  if (fx.go) leave();
  return fx.spin;
}
function resetWarp() {
  clearTimeout(resetT);
  if (warpP) {
    const p = warpP;
    p.beam.scale.set(1, 1, 1); p.beam.position.y = 3; p.motes.material.size = 0.12; p.ring.visible = false; p.inner.scale.setScalar(1);
  }
  warping = false; warpP = null; flash.style.opacity = 0; document.body.classList.remove("warping");
  portals.forEach((q) => q.hover = 0);
  goHome(); Object.assign(cam, home); syncTouchAction(); wake();   // 回來時鏡頭直接回全景
}
addEventListener("pageshow", (e) => { if (e.persisted || warping) { closeDialog(); resetWarp(); } });

// ---------- 迴圈 ----------
const stats = document.getElementById("stats"); if (showStats) stats.classList.add("on");
let frames = 0, fpsT = last, first = true, firstMs = 0, drawMs = 0, doneMs = 0, viewShift = 0, floatT = 0;
function tick(now) {
  if (!ready || document.hidden) { running = false; return; }
  const dt = frameStep(now, last), t = floatT += dt, still = reduce.matches; last = now;

  const k = 1 - Math.pow(0.0015, dt);
  cam.r += (goal.r - cam.r) * k; cam.theta += (goal.theta - cam.theta) * k; cam.phi += (goal.phi - cam.phi) * k;
  if (warping) target.lerp(warpAim, k);          // 跟遠近用同一個速度,鏡頭走直線;直接移過去畫面會跳一格
  let settling = Math.abs(goal.r - cam.r) + Math.abs(goal.theta - cam.theta) + Math.abs(goal.phi - cam.phi) > 1e-3;
  applyCamera();
  // 對話框蓋到選中的島時,用 view offset 把畫面往上推(不動使用者的視角;關掉就推回來)
  let shiftGoal = 0;
  if (dialogApp) {
    const sat = SAT[dialogApp], sr = stage.getBoundingClientRect();
    tmp.set(sat.x, sat.y + world.position.y, sat.z).project(camera);
    const islandY = (1 - tmp.y) / 2 * sr.height + viewShift;       // 換回「沒推時」的位置
    shiftGoal = dialogShift({ islandY, dialogTop: msg.getBoundingClientRect().top - sr.top, stageH: sr.height });
  }
  viewShift += (shiftGoal - viewShift) * k;
  const shifting = Math.abs(shiftGoal - viewShift) > 0.5;
  if (viewShift > 0.5) camera.setViewOffset(stage.clientWidth, stage.clientHeight, 0, viewShift, stage.clientWidth, stage.clientHeight);
  else if (camera.view && camera.view.enabled) { viewShift = 0; camera.clearViewOffset(); }

  if (!still) {
    world.position.y = Math.sin(t * 0.6) * 0.25;
    for (const p of portals) {
      const spin = p === warpP ? applyWarp(now) : 1;
      p.ang += dt * spin;
      p.outer.rotation.z = p.ang * 0.25; p.inner.rotation.z = -p.ang * 0.5;
      if (p !== warpP) p.beamMat.opacity = 0.32 + Math.sin(t * 2.4) * 0.1 + p.hover * 0.25;
      p.arrow.position.y = 4.2 + Math.sin(t * 3) * 0.18; p.arrow.rotation.y = t;
      const pos = p.motes.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) { let y = pos.getY(i) + dt * 0.9 * spin; if (y > 4.5) y = 0; pos.setY(i, y); }
      pos.needsUpdate = true;
    }
    for (const c of chibis) c.position.y = Math.max(0, Math.sin(t * 2.2 + c.userData.phase)) * 0.12;
    for (let i = 0; i < PETALS; i++) {                // 往下飄、左右擺、順風往右
      const v = petalV[i], o = i * 3;
      petalPos[o] += (0.35 + Math.sin(t * v.sway * 2 + v.ph) * 0.55) * dt;
      petalPos[o + 1] -= v.fall * dt;
      petalPos[o + 2] += Math.cos(t * v.sway * 1.6 + v.ph) * 0.3 * dt;
      if (petalPos[o + 1] < -8) spawnPetal(i, false);
    }
    petalGeo.attributes.position.needsUpdate = true;
    for (const c of clouds) { c.position.x += dt * c.userData.speed; if (c.position.x > 48) c.position.x = -48; }
    fallTex.offset.y = flowDown(fallTex.offset.y, dt);
  }
  for (const p of portals) if (p !== warpP) p.outer.scale.setScalar(1 + p.hover * 0.06);
  for (const s of signs) {
    s.group.getWorldPosition(tmp);
    s.group.rotation.y = Math.atan2(camera.position.x - tmp.x, camera.position.z - tmp.z);   // 牌面轉向鏡頭
    // 名稱牌在螢幕上多高(px):拉遠時放大立牌,讓字維持讀得到的大小;拉近到真實大小以後就不再縮
    // 用距離算(不用投影高度):從上往下看時牌子投影變扁,用投影會把牌子放得太大
    tmp.y += 3.15;
    const px1 = 0.78 * stage.clientHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(tmp));
    const k = Math.min(3, Math.max(signFloor, signGoal / (px1 || 1)));
    s.group.scale.setScalar(k); s.px = px1 * k;
    const show = signDetail(s.px, s.shown, zoomed());
    if (show !== s.shown) { s.shown = show; s.sub.visible = show; if (hot && !show && hot.kind !== "name" && hot.app === s.app) setHot(null); }
  }
  // 陰影圖:第一幀,之後每 4 幀一次(小人跳動);島與橋跟光一起在 world 裡移動,不必每幀重算
  if (first || (!still && (shadowTick++ % 4 === 0))) renderer.shadowMap.needsUpdate = true;
  if (shifting) settling = true;
  const r0 = first ? performance.now() : 0;
  renderer.render(scene, camera);
  if (first) { drawMs = Math.round(performance.now() - r0); doneMs = Math.round(performance.now()); }   // 第一張還要編陰影那一支、建立繪製狀態,比後面的慢
  if (first) { first = false; firstMs = Math.round(now); stage.classList.remove("fail"); stage.classList.add("live"); }   // 慢慢載完也要清掉「失敗」狀態,操作鈕才會回來

  frames++;
  if (showStats && now - fpsT > 500) {
    const i = renderer.info.render;
    const heap = performance.memory ? ` · heap ${Math.round(performance.memory.usedJSHeapSize / 1048576)}MB` : "";
    stats.textContent = `fps ${Math.round(frames * 1000 / (now - fpsT))} · calls ${i.calls} · tris ${i.triangles} · geo ${renderer.info.memory.geometries} · tex ${renderer.info.memory.textures} · js ${T_JS} · built ${T_BUILT} · ready ${readyText} · draw1 ${drawMs} · done ${doneMs} · first ${firstMs}ms · dpr ${renderer.getPixelRatio()}${heap}`;
    frames = 0; fpsT = now;
  }
  if (shouldStop({ now, lastInput, warping, visible, settling }) || (still && !settling && !warping)) { running = false; return; }
  requestAnimationFrame(tick);
}
syncTouchAction();
wake();

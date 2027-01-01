// 3D-Szene: das Homelab als Flotte. Docker-Hosts sind Schiffe, Proxmox-Hosts Bohrinseln,
// Speicher sind Tanklager, Kleingeräte schwimmen auf Bojen.
import * as T from './three.js';
import { furnish, themeOf } from './interior.js';
import { createGlobe } from './globe.js';
import { PORT, createHarbour, restartFlag } from './harbour.js';
import { createFerry, createTracker, createWorld, expect, finalPass, hostFx } from './effects.js';

const W = 2.15, D = 2.6;
const CYAN = new T.Color('#1fc4dc'), HOT = new T.Color('#ff7a24');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

const metal = new T.MeshStandardMaterial({ color: '#39434a', roughness: 0.5, metalness: 0.55 });
const dark = new T.MeshStandardMaterial({ color: '#161d21', roughness: 0.65, metalness: 0.4 });
const mid = new T.MeshStandardMaterial({ color: '#56626a', roughness: 0.42, metalness: 0.6 });
const pale = new T.MeshStandardMaterial({ color: '#8f9da3', roughness: 0.5, metalness: 0.35 });
const glass = new T.MeshStandardMaterial({ color: '#5f7f88', transparent: true, opacity: 0.2, roughness: 0.1, depthWrite: false });
// Punktlichter kosten nur dort Rechenzeit, wo sie hinreichen.
T.ShaderChunk.lights_fragment_begin = T.ShaderChunk.lights_fragment_begin.replace(/(getPointLightInfo\([^;]*;[\s\S]*?)(RE_Direct\([^;]*;)/, '$1if ( directLight.visible ) { $2 }');
const lamp = new T.MeshBasicMaterial({ color: '#d9e08e' });
// Eigene Shader wandeln Farben wie die übrigen Materialien um, wenn ohne Nachbearbeitung gezeichnet wird.
const shader = (p) => new T.ShaderMaterial({ ...p, fragmentShader: p.fragmentShader.replace(/\}\s*$/, '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}') });

function box(w, h, d, m, x, y, z, r = 0.04) {
  const g = r ? new T.RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 3, h / 3, d / 3)) : new T.BoxGeometry(w, h, d);
  const o = new T.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
}

// Ein Gerät als Gruppe. fans und leds werden in jedem Bild bewegt.
function device(d) {
  const g = new T.Group(), fans = [], leds = [];
  const spots = [], led = (x, y, z, s = 0.05) => spots.push([x, y, z, s]);
  const fan = (x, y, z, r) => {
    const ring = new T.Mesh(new T.TorusGeometry(r, 0.03, 6, 28), pale); ring.rotation.x = Math.PI / 2; ring.position.set(x, y, z); g.add(ring);
    const f = new T.Group(); f.position.set(x, y, z);
    for (let i = 0; i < 5; i++) { const b = box(r * 0.85, 0.015, r * 0.3, mid, r * 0.42, 0, 0, 0); b.rotation.x = 0.4; const p = new T.Group(); p.rotation.y = i * Math.PI * 0.4; p.add(b); f.add(p); }
    f.userData.dyn = 1; fans.push(f); g.add(f);
  };
  if (d.kind === 'mini') {
    g.add(box(W, 0.18, D, metal, 0, 0.09, 0));
    g.add(box(1.35, 0.42, 1.35, mid, 0, 0.42, 0.1, 0.14)); g.add(box(1.0, 0.03, 1.0, dark, 0, 0.64, 0.1, 0.1));
    fan(0, 0.67, 0.1, 0.3); led(-0.45, 0.42, 0.79); led(-0.3, 0.42, 0.79);
    g.add(box(0.05, 0.7, 0.05, pale, 0.85, 0.5, -0.9)); g.add(box(W, d.h, D, glass, 0, d.h / 2, 0));
  }
  if (d.kind === 'pi') {
    g.add(box(W, 0.18, D, metal, 0, 0.09, 0));
    g.add(box(1.5, 0.05, 1.05, new T.MeshStandardMaterial({ color: '#2f5a4c', roughness: 0.7 }), 0, 0.24, 0, 0.02));
    g.add(box(0.36, 0.09, 0.36, pale, -0.15, 0.31, 0.05, 0.02));
    [0, 1, 2].forEach((i) => g.add(box(0.36, 0.24, 0.27, mid, 0.62, 0.38, -0.34 + i * 0.34, 0.02)));
    g.add(box(0.95, 0.09, 0.09, dark, -0.15, 0.31, -0.44, 0)); led(-0.62, 0.3, 0.42); led(-0.5, 0.3, 0.42);
  }
  if (d.kind === 'printer') {
    g.add(box(W, 0.26, D - 0.3, metal, 0, 0.13, 0));
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach((p) => g.add(box(0.1, d.h, 0.1, pale, p[0] * 0.95, d.h / 2, p[1] * 1.05)));
    [-1, 1].forEach((s) => { g.add(box(W - 0.2, 0.1, 0.1, pale, 0, d.h, s * 1.05)); g.add(box(0.1, 0.1, 2.1, pale, s * 0.95, d.h, 0)); });
    g.add(box(1.35, 0.06, 1.35, dark, 0, 0.32, 0));
    const part = new T.Mesh(new T.CylinderGeometry(0.3, 0.38, 0.62, 6), new T.MeshStandardMaterial({ color: '#b9bf7c', roughness: 0.7 })); part.position.y = 0.66; part.userData.dyn = 1; g.add(part); g.userData.part = part; const gh = new T.Mesh(new T.CylinderGeometry(0.31, 0.39, 0.62, 6, 6), new T.MeshBasicMaterial({ color: '#4fd3e4', wireframe: true, transparent: true, opacity: 0.35 })); gh.position.y = 0.66; gh.userData.dyn = 1; g.add(gh); g.userData.ghost = gh;
    const head = new T.Group(); head.add(box(1.85, 0.06, 0.08, mid, 0, 0, 0, 0)); const noz = box(0.26, 0.3, 0.26, mid, 0, -0.08, 0.05); head.add(noz); head.position.y = 1.24; head.userData.dyn = 1; g.add(head);
    g.userData.head = head; g.userData.noz = noz; led(0.8, 0.15, 1.16);
  }
  if (d.kind === 'tower') {
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach((p) => g.add(box(0.12, d.h, 0.12, pale, p[0] * 1.2, d.h / 2, p[1] * 0.75)));
    [0.06, d.h].forEach((y) => g.add(box(2.6, 0.12, 1.7, metal, 0, y, 0)));
    [0.55, 1.05, 1.55, 2.25, 2.9].forEach((y, i) => {
      g.add(box(2.2, i === 3 ? 0.7 : 0.36, 1.45, i % 2 ? dark : metal, 0, y, 0));
      if (i < 3) for (let k = 0; k < 12; k++) { g.add(box(0.11, 0.1, 0.03, dark, -0.92 + k * 0.155, y - 0.05, 0.74, 0)); led(-0.92 + k * 0.155, y + 0.08, 0.745, 0.04); }
    });
    [-0.8, -0.3, 0.25, 0.7].forEach((x, i) => {
      const c = new T.CatmullRomCurve3([new T.Vector3(x, 1.5, 0.75), new T.Vector3(x + 0.08, 1.25, 1.02 + i * 0.03), new T.Vector3(x - 0.05, 0.8, 1.0), new T.Vector3(x + 0.1, 0.5, 0.75)]);
      g.add(new T.Mesh(new T.TubeGeometry(c, 16, 0.025, 6), i === 2 ? new T.MeshStandardMaterial({ color: '#b8602f', roughness: 0.6 }) : pale));
    });
    g.add(box(0.05, 1.7, 0.05, pale, -0.8, d.h + 0.85, 0)); g.add(box(0.75, 0.05, 0.05, pale, -0.8, d.h + 1.2, 0));
    const dish = new T.Mesh(new T.CylinderGeometry(0.42, 0.42, 0.09, 28), pale); dish.position.set(0.5, d.h + 0.13, 0); g.add(dish);
  }
  if (spots.length) {
    const im = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial(), spots.length), mx = new T.Matrix4(), co = new T.Color('#d9e08e'); im.material.userData.own = 1; im.userData.dyn = 1; g.add(im);
    spots.forEach(([x, y, z, s], i) => { im.setMatrixAt(i, mx.makeScale(s, s, 0.03).setPosition(x, y, z)); im.setColorAt(i, co); let was = ''; leds.push({ material: { color: { set(c) { if (c !== was) { was = c; im.setColorAt(i, co.set(c)); im.instanceColor.needsUpdate = true; } } } } }); });
  }
  g.userData.fans = fans; g.userData.leds = leds;
  return g;
}

// Leuchtendes Gitter über einem Gerät. uCut lässt es von unten nach oben erscheinen.
function gridMat() {
  return shader({
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    uniforms: { uC: { value: CYAN.clone() }, uA: { value: 0 }, uF: { value: 0 }, uCut: { value: 0 }, uH: { value: 1 } },
    vertexShader: 'varying vec3 p; varying vec3 n; void main(){ p=position; n=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 p; varying vec3 n; uniform vec3 uC; uniform float uA,uF,uCut,uH;
      float ln(float v,float s){ float f=abs(fract(v/s-.5)-.5)*s; return 1.0-smoothstep(0.0,fwidth(v)*1.3,f); }
      void main(){ vec3 a=abs(n); vec2 q=a.x>.5?p.zy:(a.y>.5?p.xz:p.xy);
        float g=max(ln(q.x,.27),ln(q.y,.23)); float y=(p.y/uH+.5); if(y>uCut) discard;
        float edge=smoothstep(.12,0.0,uCut-y)*step(uCut,.999);
        float shade=a.y>.5?1.0:(a.x>.5?.75:.5);
        gl_FragColor=vec4(uC*(g*.75+uF*shade+.07+edge*1.6),uA*clamp(g*.8+uF+.12+edge,0.0,1.0)); }`
  });
}

// ---------- Bausteine der Flotte
// Im Winter liegt auf allem, was nach oben zeigt, Schnee. Ein Wert steuert ihn für alle Farben.
export const SNOW = { value: 0 }; const snowy = (s) => { s.uniforms.uSnow = SNOW; s.fragmentShader = s.fragmentShader.replace('#include <common>', 'uniform float uSnow;\n#include <common>').replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif(uSnow>0.0){ float sn=uSnow*smoothstep(.62,.95,dot(normal,(viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.66,.75,.82),sn); metalnessFactor*=1.0-sn; roughnessFactor=mix(roughnessFactor,.9,sn); }'); };
const paint = (c, r = 0.62, m = 0.35) => { const x = new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m }); x.onBeforeCompile = snowy; return x; };
const HULL = paint('#1c262b', 0.55, 0.5), DECK = paint('#2b373d'), WHITE = paint('#a9b6ba', 0.55, 0.2), RUST = paint('#7a3f2c'), OFF = paint('#20282c', 0.85, 0.1);
const CARGO = ['#4a7280', '#7d8f94', '#3d5a66', '#8a8462', '#56786f', '#5c6a78', '#93705a'].map((c) => paint(c));
const VMC = paint('#6d7d84', 0.45, 0.5), WIN = new T.MeshBasicMaterial({ color: '#cfd58a' }), BLUE = new T.MeshBasicMaterial({ color: '#7fe6ee' });
const CORE = new T.MeshStandardMaterial({ color: '#2fc4da', emissive: '#138fa6', emissiveIntensity: 0.9, roughness: 0.3, flatShading: true });
const hash = (t) => { let h = 7; for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const cyl = (r1, r2, h, m, x, y, z, n = 20) => { const o = new T.Mesh(new T.CylinderGeometry(r1, r2, h, n), m); o.position.set(x, y, z); return o; };
// Strebe zwischen zwei Punkten
function strut(a, b, r, m) { const p = new T.Vector3(...a), q = new T.Vector3(...b), o = new T.Mesh(new T.CylinderGeometry(r, r, p.distanceTo(q), 6), m); o.position.copy(p).add(q).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), q.sub(p).normalize()); return o; }

// Fasst alle unbeweglichen Teile je Material zusammen, das spart Zeichenaufrufe.
function bake(g) {
  g.updateMatrixWorld(true); const inv = g.matrixWorld.clone().invert(), by = new Map(), gone = [];
  const walk = (o) => { if (o.userData.dyn) return; if (o.isMesh) { const q = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); q.applyMatrix4(inv.clone().multiply(o.matrixWorld)); if (!by.has(o.material)) by.set(o.material, []); by.get(o.material).push(q); gone.push(o); } o.children.forEach(walk); };
  walk(g); gone.forEach((o) => { o.removeFromParent(); o.geometry.dispose(); });
  by.forEach((l, m) => { const o = new T.Mesh(T.mergeGeometries(l), m); g.add(o); l.forEach((q) => q.dispose()); });
  return g;
}

const cache = {};
// Container mit gewellten Wänden
function cargoGeo(w, h, l) {
  const k = [w, h, l].join(); if (cache[k]) return cache[k];
  const s = new T.Shape(), a = w / 2, b = l / 2, d = 0.035, n = Math.round(l / 0.16), p = [];
  for (let i = 0; i <= n; i++) { const z = -b + (i / n) * l, o = i % 2 ? d : 0; p.push([a - o, z]); if (i < n) p.push([a - o, z + l / n * 0.6]); }
  p.push([a, b]); const q = p.map((v) => [-v[0], v[1]]).reverse(); [...p, ...q].forEach((v, i) => (i ? s.lineTo(v[0], v[1]) : s.moveTo(v[0], v[1]))); s.closePath();
  const g = new T.ExtrudeGeometry(s, { depth: h - 0.04, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, 0.02, 0); return (cache[k] = g);
}
function frameGeo(w, h, l) {
  const k = 'f' + [w, h, l].join(); if (cache[k]) return cache[k];
  const g = new T.Group(), t = 0.055;
  [-1, 1].forEach((x) => { [-1, 1].forEach((z) => g.add(box(t, h, t, mid, x * w / 2, h / 2, z * l / 2, 0))); [0.02, h].forEach((y) => g.add(box(t, t, l, mid, x * w / 2, y, 0, 0))); });
  [-1, 1].forEach((z) => { [0.02, h].forEach((y) => g.add(box(w, t, t, mid, 0, y, z * l / 2, 0))); [-0.28, -0.12, 0.12, 0.28].forEach((x) => g.add(box(0.025, h * 0.85, 0.03, mid, x * w, h / 2, z * (l / 2 + 0.02), 0))); });
  bake(g); return (cache[k] = g.children[0].geometry);
}
function vmGeo(w, h, l) {
  const k = 'v' + [w, h, l].join(); if (cache[k]) return cache[k];
  const g = new T.Group(); g.add(box(w, h - 0.12, l, VMC, 0, h / 2 - 0.06, 0, 0.06), box(w * 0.55, 0.14, l * 0.4, VMC, 0, h - 0.07, -l * 0.18, 0.03));
  for (const x of [-1, 1]) g.add(box(0.03, 0.05, l * 0.94, VMC, x * w / 2, h * 0.2, 0, 0)); bake(g); return (cache[k] = g.children[0].geometry);
}
// Alle Namen eines Hosts stehen wie Reederei-Aufschriften auf einer gemeinsamen Textur.
const CELL = [320, 68];
function labels(units) {
  const rows = Math.max(1, Math.ceil(units.length / 4)), c = document.createElement('canvas'); c.width = CELL[0] * 4; c.height = CELL[1] * rows; const x = c.getContext('2d'); x.fillStyle = '#f2f6f4'; x.textAlign = 'center'; x.textBaseline = 'middle';
  units.forEach((u, i) => { let f = 46; do { x.font = `600 ${f}px Outfit,sans-serif`; f -= 3; } while (x.measureText(u.n).width > CELL[0] - 16 && f > 16); x.fillText(u.n, (i % 4 + 0.5) * CELL[0], (Math.floor(i / 4) + 0.53) * CELL[1], CELL[0] - 12); });
  const m = new T.CanvasTexture(c); m.colorSpace = T.SRGBColorSpace; m.anisotropy = 4; const mat = new T.MeshStandardMaterial({ map: m, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, emissive: '#ffffff', emissiveMap: m, emissiveIntensity: 0.22 }); mat.userData.own = 1;
  return { mat, plane(i, w, h) { const g = new T.PlaneGeometry(w, h), uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, (i % 4 + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + 1 - uv.getY(k)) / rows); return g; } };
}
const SIZE = { ct: [0.96, 0.96, 2.2], vm: [1.3, 1.3, 2.1], lxc: [1.1, 0.8, 2.1], disk: [1.7, 1.75, 1.7], body: [2.3, 1.2, 2.7] };

// Eine Last: Container, VM, CT oder Platte
function cargo(u, x, y, z, lab, no) {
  const [w, h, l] = SIZE[u.k], g = new T.Group(); g.position.set(x, y, z); const o = { u, g, w, h, l, y, shell: null, lift: 0, open: 0 };
  const skin = u.k === 'vm' ? VMC : u.k === 'disk' ? WHITE : CARGO[hash(u.n) % CARGO.length]; o.skin = skin; o.shut = new T.Group(); g.add(o.shut);
  if (u.k === 'disk') { const t = new T.Group(); t.add(cyl(0.82, 0.82, h - 0.3, skin, 0, h / 2 - 0.12, 0, 36), cyl(0.3, 0.82, 0.22, skin, 0, h - 0.17, 0, 36), cyl(0.86, 0.86, 0.06, mid, 0, h - 0.32, 0, 36), cyl(0.86, 0.86, 0.06, mid, 0, 0.25, 0, 36)); t.add(box(0.05, 1.1, 0.2, dark, 0.82, 0.8, 0, 0)); bake(t); o.shut.add(t); o.main = t.children[0]; const f = 1.04 * (u.fill || 60) / 100; o.shut.add(box(0.05, f, 0.12, WIN, 0.84, 0.28 + f / 2, 0, 0)); }
  else {
    o.main = new T.Mesh(u.k === 'vm' ? vmGeo(w, h, l) : cargoGeo(w, h, l), skin); o.shut.add(o.main);
    if (u.k === 'vm') { o.win = new T.Mesh(cache.win || (cache.win = (() => { const q = new T.Group(); [-1, 1].forEach((sx) => { for (let i = 0; i < 6; i++) q.add(box(0.03, 0.16, 0.2, WIN, sx * w / 2, h * 0.7, -0.8 + i * 0.32, 0)); }); bake(q); return q.children[0].geometry; })()), WIN); o.shut.add(o.win); } else o.shut.add(new T.Mesh(frameGeo(w, h, l), mid));
    const lw = l * 0.86, lh = lw * CELL[1] / CELL[0], vm = u.k === 'vm', top = lab.plane(no, lw * (vm ? 0.8 : 1), lh * (vm ? 0.8 : 1)); top.rotateX(-Math.PI / 2); top.rotateY(Math.PI / 2); top.translate(vm ? w * 0.36 : 0, h + (vm ? -0.1 : 0.03), 0);
    const all = T.mergeGeometries([...[1, -1].map((q) => { const p = lab.plane(no, lw, lh); p.rotateY(q * Math.PI / 2); p.translate(q * (w / 2 + 0.03), vm ? h * 0.36 : h * 0.55, 0); return p; }), top]), m = new T.Mesh(all, lab.mat); m.renderOrder = 2; o.shut.add(m);
  }
  const m = gridMat(); m.uniforms.uH.value = h + 0.06; o.m = m; o.s = new T.Mesh(new T.BoxGeometry(w + 0.07, h + 0.06, l + 0.07), m); o.s.position.y = h / 2; o.s.renderOrder = 3; o.s.userData.o = o; g.add(o.s);
  Object.assign(o, { a: 0, f: 0, cut: 0, hot: 0 }); return o;
}

// Aufgeklappte Fassung: Vorderwand klappt weg, innen drehen Kern, Speicherriegel und Datenträger.
function openUp(o) {
  const { w, h, l, u } = o, g = new T.Group(), t = 0.045, q = { g, spin: [] }, dim = new T.MeshBasicMaterial({ color: '#29424a' });
  if (u.k === 'disk') {
    g.add(new T.Mesh(new T.CylinderGeometry(0.82, 0.82, h, 40, 1, true), glass)); g.add(cyl(0.86, 0.86, 0.08, mid, 0, 0.04, 0, 40)); q.roof = cyl(0.86, 0.86, 0.08, mid, 0, h, 0, 40); g.add(q.roof);
    const s = new T.Group(); for (let i = 0; i < 4; i++) { s.add(cyl(0.66, 0.66, 0.05, pale, 0, 0.35 + i * 0.32, 0, 48)); s.add(box(0.5, 0.012, 0.03, BLUE, 0.34, 0.385 + i * 0.32, 0, 0)); } s.add(cyl(0.1, 0.1, 1.4, mid, 0, 0.8, 0)); g.add(s); q.spin.push([s, 5]);
    return q;
  }
  const s = o.skin; g.add(box(w, t, l, mid, 0, t / 2, 0, 0), box(t, h, l, s, -w / 2, h / 2, 0, 0), box(w, h, t, s, 0, h / 2, -l / 2, 0), box(w, h, t, s, 0, h / 2, l / 2, 0));
  q.roof = box(w, t, l, s, 0, h, 0, 0); g.add(q.roof); const door = new T.Group(); door.position.set(w / 2, 0.02, 0); door.add(box(t, h, l, s, 0, h / 2, 0, 0)); for (let i = 0; i < 12; i++) door.add(box(0.03, h * 0.9, 0.06, mid, 0.03, h / 2, -l * 0.45 + i * l * 0.082, 0)); g.add(door); q.door = door;
  q.inner = furnish(themeOf(u), u, { T, box, cyl, device, build, units: q.units = openUp.units?.(u.n), M: { mid, pale, dark, glass, WIN, BLUE, WHITE, RUST } });
  if (q.inner) { const k = Math.min(h / 0.96, l / 2.1); q.inner.g.scale.setScalar(k); q.inner.g.rotation.y = Math.PI / 2; q.inner.g.position.set(-0.04, t, -0.3 * k); g.add(q.inner.g); }
  // RAM-Riegel links, sonst Kern in der Mitte und Datenträger rechts
  q.ram = []; for (let i = 0; i < 8; i++) { const b = box(w * 0.4, h * 0.46, 0.03, dim.clone(), -0.12, h * 0.36, l * 0.455 - i * 0.052, 0); q.ram.push(b); g.add(b); }
  if (!q.inner) { const c = new T.Group(); c.position.set(0, h * 0.47, -0.02 * l); c.add(new T.Mesh(new T.IcosahedronGeometry(h * 0.17, 0), CORE)); g.add(c); q.spin.push([c, 1]); q.core = c;
  [0.27, 0.34].forEach((r, i) => { const e = new T.Mesh(new T.TorusGeometry(h * r, 0.013, 6, 48), i ? pale : BLUE); const p = new T.Group(); p.rotation.set(0.5 + i, 0, 0.6 - i); p.add(e); c.add(p); q.spin.push([p, 1.6 + i]); });
  const vol = Math.max(1, u.vol || 1); for (let i = 0; i < Math.min(3, vol); i++) { const d = cyl(0.17, 0.17, 0.15, pale, 0, h * 0.18 + i * 0.22, -l * 0.33, 28); g.add(d, cyl(0.175, 0.175, 0.025, WIN, 0, h * 0.18 + i * 0.22, -l * 0.33, 28)); } }
  q.leds = []; for (let i = 0; i < 10; i++) { const b = box(0.02, 0.035, 0.07, lamp.clone(), w * 0.44, 0.07, -l * 0.42 + i * l * 0.093, 0); q.leds.push(b); g.add(b); }
  const li = new T.Object3D(); li.intensity = 0; li.position.set(w * 0.2, h * 0.8, 0); g.add(li); q.light = li; return q;
}

function hullGeo(L, B, D, bow) {
  const s = new T.Shape(), a = B / 2, z0 = -L / 2, z1 = L / 2; s.moveTo(-a + 0.25, z0); s.lineTo(a - 0.25, z0); s.quadraticCurveTo(a, z0, a, z0 + 0.6); s.lineTo(a, z1 - bow); s.quadraticCurveTo(a * 0.94, z1 - bow * 0.35, 0, z1); s.quadraticCurveTo(-a * 0.94, z1 - bow * 0.35, -a, z1 - bow); s.lineTo(-a, z0 + 0.6); s.quadraticCurveTo(-a, z0, -a + 0.25, z0);
  const g = new T.ExtrudeGeometry(s, { depth: D, steps: 3, bevelEnabled: false, curveSegments: 14 }); g.rotateX(Math.PI / 2);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = -p.getY(i) / D, z = p.getZ(i); p.setX(i, p.getX(i) * (1 - 0.22 * k * k)); if (z > z1 - bow) p.setZ(i, z - (z - z1 + bow) * 0.38 * k); } g.computeVertexNormals(); return g;
}

// Baut einen Host mit allem, was er trägt. Rückgabe enthält Maße für Kamera, Schatten und Klickfläche.
function build(h) {
  const g = new T.Group(), st = new T.Group(), units = [], spin = [], lab = h.units?.some((u) => u.k !== 'disk') ? labels(h.units) : null, put = (u, x, y, z) => { const o = cargo(u, x, y, z, lab, h.units.indexOf(u)); units.push(o); g.add(o.g); }; g.userData.units = units;
  let o = { g, units, spin, fans: [], leds: [], y: 0, foam: h.type === 'docker' ? 1 : h.type === 'storage' ? 3 : 2, bob: 1 }; const U = h.units || [], n = U.length;
  const rail = (x, z1, z2, y) => { const c = Math.max(2, Math.round(Math.abs(z2 - z1) / 1.1)); st.add(box(0.03, 0.03, Math.abs(z2 - z1), pale, x, y + 0.36, (z1 + z2) / 2, 0)); for (let i = 0; i <= c; i++) st.add(box(0.03, 0.36, 0.03, pale, x, y + 0.18, z1 + (z2 - z1) * i / c, 0)); };
  if (h.type === 'docker') {
    const bays = Math.min(8, Math.max(3, Math.ceil(n / 5))), P = 2.34, L = bays * P + 5.6, B = 3.7, z0 = -L / 2, c0 = z0 + 3.1;
    st.add(new T.Mesh(hullGeo(L, B, 1.9, 2.9), HULL)); const s2 = new T.Mesh(hullGeo(L + 0.06, B + 0.05, 0.12, 2.93), RUST); s2.position.y = -0.95; st.add(s2); const dk = new T.Mesh(hullGeo(L - 0.25, B - 0.25, 0.05, 2.8), DECK); dk.position.y = 0.06; st.add(dk);
    rail(-1.76, z0 + 0.4, L / 2 - 2.8, 0.05); rail(1.76, z0 + 0.4, L / 2 - 2.8, 0.05);
    for (let i = 0; i <= bays; i++) st.add(box(3.3, 0.16, 0.07, mid, 0, 0.12, c0 + i * P - 0.02, 0));
    // Ladelinie und Tiefgangsmarken: Je voller der Speicher, desto weniger davon ist zu sehen.
    for (const x of [-1, 1]) { st.add(box(0.03, 0.05, L * 0.56, WHITE, x * 1.86, -0.42, z0 + L * 0.34, 0)); for (let i = 0; i < 6; i++) st.add(box(0.03, 0.045, i % 2 ? 0.22 : 0.42, WHITE, x * 1.86, -0.24 - i * 0.17, z0 + L * 0.66, 0)); }
    // Brücke am Heck
    st.add(box(3.1, 1.5, 1.7, WHITE, 0, 0.8, z0 + 1.5), box(2.8, 1.2, 1.4, WHITE, 0, 2.1, z0 + 1.45), box(3.7, 0.75, 1.05, WHITE, 0, 3.05, z0 + 1.6), box(3.85, 0.08, 1.25, mid, 0, 3.47, z0 + 1.6));
    st.add(box(3.5, 0.3, 0.05, WIN, 0, 3.12, z0 + 2.12, 0)); [-1, 1].forEach((x) => { st.add(box(0.05, 0.3, 0.8, WIN, x * 1.86, 3.12, z0 + 1.6, 0)); for (let y = 0; y < 3; y++) for (let k = 0; k < 4; k++) st.add(box(0.04, 0.14, 0.16, (k + y * 3 + (x > 0 ? 1 : 0)) % 4 ? WIN : dark, x * (y < 1 ? 1.56 : 1.41), 0.9 + y * 0.6, z0 + 1 + k * 0.32, 0)); });
    for (let k = 0; k < 6; k++) st.add(box(0.2, 0.14, 0.04, k % 3 ? WIN : dark, -1.1 + k * 0.44, 2.35, z0 + 2.17, 0));
    st.add(cyl(0.3, 0.36, 1.3, RUST, -0.7, 3.9, z0 + 1.1), cyl(0.31, 0.31, 0.18, dark, -0.7, 4.5, z0 + 1.1), cyl(0.04, 0.06, 1.9, pale, 0.6, 4.4, z0 + 1.6, 8), box(0.8, 0.04, 0.04, pale, 0.6, 4.9, z0 + 1.6, 0));
    const rd = new T.Group(); rd.position.set(0.6, 5.4, z0 + 1.6); rd.userData.dyn = 1; rd.add(box(0.95, 0.12, 0.08, pale, 0, 0, 0)); g.add(rd); spin.push([rd, 1.6]);
    st.add(cyl(0.03, 0.05, 1.5, pale, 0, 0.8, L / 2 - 1.1, 8), box(0.7, 0.2, 0.5, mid, 0, 0.17, L / 2 - 1.7)); [-1, 1].forEach((x) => st.add(cyl(0.13, 0.13, 0.35, mid, x * 0.7, 0.24, L / 2 - 2.2, 12)));
    U.forEach((u, i) => { const row = Math.floor(i / (bays * 3)), r = i % (bays * 3); put(u, (r % 3 - 1) * 1.04, 0.2 + row * 0.99, c0 + (Math.floor(r / 3) + 0.5) * P); });
    const tiers = Math.ceil(n / (bays * 3)); Object.assign(o, { y: 0.35, hx: B / 2, hz: L / 2, top: 0.2 + tiers * 0.99, mz: (c0 + bays * P / 2), tag: 5.9, tz: z0 + 1.6, view: 10 + L * 0.86, mx: 0 });
  } else if (h.type === 'proxmox') {
    const col = 3, rows = Math.min(4, Math.max(2, Math.ceil(n / col))), P = 2.5, L = rows * P + 3.9, B = 6.2, Y = 3.1, z0 = -L / 2, c0 = L / 2 - rows * P - 0.25;
    [-1, 1].forEach((x) => { [-1, 1].forEach((z) => { const X = x * (B / 2 - 0.75), Z = z * (L / 2 - 1); st.add(cyl(0.42, 0.5, 6, HULL, X, 0.1, Z, 24), cyl(0.56, 0.56, 0.35, RUST, X, -0.55, Z, 24), cyl(0.5, 0.42, 0.4, pale, X, Y - 0.6, Z, 24)); }); st.add(box(1.15, 0.7, L, HULL, x * (B / 2 - 0.75), -1.6, 0, 0.2)); const X = x * (B / 2 - 0.75), Z = L / 2 - 1; st.add(strut([X, -0.6, -Z], [X, Y - 0.5, Z], 0.09, mid), strut([X, -0.6, Z], [X, Y - 0.5, -Z], 0.09, mid)); });
    [-1, 1].forEach((z) => { const X = B / 2 - 0.75, Z = z * (L / 2 - 1); st.add(strut([-X, -0.4, Z], [X, Y - 0.5, Z], 0.09, mid), strut([X, -0.4, Z], [-X, Y - 0.5, Z], 0.09, mid)); });
    st.add(box(B, 0.28, L, HULL, 0, Y - 0.16, 0), box(B - 0.5, 0.4, L - 0.5, dark, 0, Y - 0.5, 0), box(B - 0.15, 0.04, L - 0.15, DECK, 0, Y, 0, 0)); for (let i = 0; i < 9; i++) st.add(box(0.05, 0.08, 0.12, WIN, B / 2 + 0.01, Y - 0.16, z0 + 0.6 + i * (L - 1.2) / 8, 0));
    rail(-B / 2 + 0.05, z0, L / 2, Y); rail(B / 2 - 0.05, z0, L / 2, Y);
    // Bohrturm
    const dz = z0 + 1.7, H = 5.4, bx = -1.2; const at = (k, x, z) => [bx + x * (1.15 - k * 0.9), Y + 0.5 + k * H, dz + z * (1.15 - k * 0.9)]; const cr = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; st.add(box(2.7, 0.5, 2.7, mid, bx, Y + 0.25, dz));
    cr.forEach((c, i) => { const d = cr[(i + 1) % 4]; st.add(strut(at(0, ...c), at(1, ...c), 0.06, pale)); for (let k = 0; k < 6; k++) { st.add(strut(at(k / 6, ...c), at((k + 1) / 6, ...d), 0.03, pale)); st.add(strut(at((k + 1) / 6, ...c), at((k + 1) / 6, ...d), 0.03, pale)); } }); st.add(box(0.6, 0.35, 0.6, RUST, bx, Y + 0.6 + H, dz), cyl(0.05, 0.05, H, RUST, bx, Y + H / 2 + 0.4, dz, 8));
    const top = box(0.16, 0.16, 0.16, new T.MeshBasicMaterial({ color: '#ff8f4d' }), bx, Y + H + 0.95, dz); top.userData.dyn = 1; g.add(top); o.beacon = top; const pump = box(0.5, 0.3, 0.5, WHITE, bx, Y + 2, dz); pump.userData.dyn = 1; g.add(pump); o.pump = pump; o.pumpY = Y + 2.2;
    // Hubschrauberdeck und Kran
    st.add(cyl(1.55, 1.55, 0.12, DECK, 1.9, Y + 1.3, z0 + 0.9, 8), cyl(0.25, 0.3, 1.3, mid, 1.9, Y + 0.65, z0 + 0.9), box(0.12, 0.02, 0.9, WHITE, 1.6, Y + 1.38, z0 + 0.9, 0), box(0.12, 0.02, 0.9, WHITE, 2.2, Y + 1.38, z0 + 0.9, 0), box(0.6, 0.02, 0.12, WHITE, 1.9, Y + 1.38, z0 + 0.9, 0)); const ring = new T.Mesh(new T.TorusGeometry(1.2, 0.03, 4, 40), WIN); ring.rotation.x = Math.PI / 2; ring.position.set(1.9, Y + 1.38, z0 + 0.9); st.add(ring);
    const cr2 = new T.Group(); cr2.position.set(-B / 2 + 0.1, Y, c0 + 0.1); cr2.userData.dyn = 1; const arm = new T.Group(); arm.add(cyl(0.16, 0.2, 2.4, RUST, 0, 1.2, 0), box(0.6, 0.5, 0.6, WHITE, 0, 2.5, 0), strut([0, 2.6, 0], [0, 4, 3.4], 0.05, RUST), strut([0.2, 2.5, 0], [0, 4, 3.4], 0.04, RUST), strut([0, 3.9, 0], [0, 4, 3.4], 0.02, pale), strut([0, 2.6, 0], [0, 3.9, 0], 0.04, RUST), strut([0, 4, 3.4], [0, 2.4, 3.4], 0.015, pale)); bake(arm); cr2.add(arm); g.add(cr2); o.crane = cr2;
    // Fackel
    st.add(strut([-B / 2, Y - 0.1, z0 + 0.5], [-B / 2 - 3, Y + 1.8, z0 - 0.9], 0.07, pale), strut([-B / 2, Y - 0.1, z0 + 1.2], [-B / 2 - 3, Y + 1.8, z0 - 0.9], 0.04, pale)); const fl = new T.Mesh(new T.ConeGeometry(0.2, 0.9, 10), new T.MeshBasicMaterial({ color: '#ffb35c' })); fl.position.set(-B / 2 - 3, Y + 2.3, z0 - 0.9); fl.userData.dyn = 1; g.add(fl); o.flame = fl;
    U.forEach((u, i) => { const row = Math.floor(i / (rows * col)), r = i % (rows * col); put(u, (r % col - 1) * 1.85, Y + 0.05 + row * 1.36, c0 + (Math.floor(r / col) + 0.5) * P); });
    Object.assign(o, { hx: B / 2, hz: L / 2, top: Y + 0.05 + Math.max(1, Math.ceil(n / (rows * col))) * 1.36, mz: c0 + rows * P / 2, tag: Y + H + 1.6, tz: dz, tx: bx, view: 15 + L * 0.62, foam: 0, bob: 0, mx: 0 });
  } else if (h.type === 'storage') {
    const rows = Math.max(2, Math.ceil(n / 2)), P = 2.05, L = rows * P + 2.3, B = 4.9; const hl = new T.Mesh(new T.RoundedBoxGeometry(B, 1.9, L, 3, 0.35), HULL); hl.position.y = -0.95; st.add(hl); st.add(box(B - 0.5, 0.04, L - 0.5, DECK, 0, 0.02, 0, 0)); rail(-B / 2 + 0.2, -L / 2 + 0.3, L / 2 - 0.3, 0); rail(B / 2 - 0.2, -L / 2 + 0.3, L / 2 - 0.3, 0);
    st.add(box(B - 1, 1.1, 1.1, WHITE, 0, 0.55, -L / 2 + 0.95)); for (let i = 0; i < 6; i++) st.add(box(0.3, 0.18, 0.04, i % 4 ? WIN : dark, -1.5 + i * 0.6, 0.7, -L / 2 + 1.52, 0)); st.add(cyl(0.03, 0.05, 1.6, pale, 1.4, 1.8, -L / 2 + 0.9, 8)); st.add(box(0.12, 0.12, rows * P, pale, 0, 0.16, 0.75, 0), box(0.12, 0.12, rows * P, RUST, 0.2, 0.16, 0.75, 0));
    U.forEach((u, i) => { const z = -L / 2 + 2 + (Math.floor(i / 2) + 0.5) * P, x = (i % 2 ? 1 : -1) * 1.12; put(u, x, 0.05, z); st.add(box(0.5, 0.09, 0.09, pale, x * 0.25, 0.16, z, 0)); });
    Object.assign(o, { y: 0, hx: B / 2, hz: L / 2, top: 1.9, mz: 0.7, tag: 3.1, tz: 0, view: 19, mx: 0 });
  } else if (h.type === 'network' && h.kind === 'router') {
    const rk = new T.IcosahedronGeometry(2.3, 2), p = rk.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.16 * Math.sin(p.getX(i) * 3.1 + p.getZ(i) * 2.3) * Math.cos(p.getY(i) * 2.7); p.setXYZ(i, p.getX(i) * k, p.getY(i) * 0.42 * k, p.getZ(i) * k); } rk.computeVertexNormals(); const rock = new T.Mesh(rk, new T.MeshStandardMaterial({ color: '#39464b', roughness: 0.95, flatShading: true })); rock.position.y = -0.75; st.add(rock);
    for (let i = 0; i < 5; i++) { const a = 0.78 - i * 0.07; st.add(cyl(a - 0.07, a, 0.72, i % 2 ? RUST : WHITE, 0, 0.55 + i * 0.72, 0, 36)); } [1, 2, 3].forEach((i) => st.add(box(0.05, 0.22, 0.14, WIN, 0.71 - i * 0.07, 0.6 + i * 0.75, 0, 0))); st.add(cyl(0.72, 0.6, 0.1, DECK, 0, 3.85, 0, 36), cyl(0.36, 0.36, 0.5, glass, 0, 4.15, 0, 24), cyl(0.05, 0.46, 0.34, RUST, 0, 4.58, 0, 24), cyl(0.02, 0.02, 0.5, pale, 0, 4.95, 0, 6)); const rr = new T.Mesh(new T.TorusGeometry(0.7, 0.018, 6, 40), pale); rr.rotation.x = Math.PI / 2; rr.position.y = 4.15; st.add(rr); st.add(box(1, 0.6, 0.8, WHITE, 1.15, 0.4, 0.5), box(1.1, 0.1, 0.9, RUST, 1.15, 0.74, 0.5), box(0.3, 0.2, 0.03, WIN, 1.15, 0.42, 0.91, 0));
    const lampG = new T.Group(); lampG.position.y = 4.15; lampG.userData.dyn = 1; lampG.add(new T.Mesh(new T.SphereGeometry(0.17, 16, 12), new T.MeshBasicMaterial({ color: '#fff3c4' }))); [0, 1].forEach((i) => { const cg = new T.ConeGeometry(1.1, 11, 24, 1, true); cg.translate(0, -5.5, 0); cg.rotateX(i ? Math.PI / 2 : -Math.PI / 2); lampG.add(new T.Mesh(cg, shader({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, vertexShader: 'varying float k; void main(){ k=abs(position.z)/11.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float k; void main(){ gl_FragColor=vec4(1.0,.93,.66,.2*pow(1.0-k,1.6)); }' }))); }); g.add(lampG); spin.push([lampG, 0.7]);
    Object.assign(o, { hx: 2.1, hz: 2.1, top: 3.6, mz: 0, tag: 5.6, tz: 0, view: 18, mx: 0, bob: 0 });
  } else {
    const net = h.type === 'network', r = net ? 2.7 : 2.1, d = device({ kind: net ? 'tower' : h.kind || 'mini', h: net ? 3.5 : h.kind === 'printer' ? 1.7 : h.kind === 'pi' ? 0.5 : 0.95 });
    st.add(cyl(r, r * 0.86, 1.2, HULL, 0, -0.62, 0, 40), cyl(r - 0.15, r - 0.15, 0.05, DECK, 0, 0, 0, 40)); const f = new T.Mesh(new T.TorusGeometry(r, 0.16, 8, 48), RUST); f.rotation.x = Math.PI / 2; f.position.y = -0.15; st.add(f); o.fans = d.userData.fans; o.leds = d.userData.leds; o.head = d.userData.head; o.noz = d.userData.noz; o.part = d.userData.part; o.ghost = d.userData.ghost; [...d.children].forEach((c) => (c.userData.dyn ? g : st).add(c));
    Object.assign(o, { hx: r, hz: r, top: net ? 3.6 : 1.7, mz: 0, tag: net ? 6 : 2.7, tz: 0, view: net ? 16 : 9.5, mx: 0, y: 0.1 });
  }
  g.add(bake(st)); const wl = new T.PointLight('#e6e39a', 0, 1); o.wl = wl; const low = h.type === 'proxmox' ? 0 : -0.6, bh = Math.max(o.top, 2.2) + (h.type === 'docker' ? 0.6 : h.type === 'proxmox' ? 0.6 : 0) - low;
  const pick = new T.Mesh(new T.BoxGeometry(o.hx * 2, bh, o.hz * 2), new T.MeshBasicMaterial()); pick.visible = false; pick.position.y = low + bh / 2; pick.userData.host = h.id; g.add(pick); o.picks = [pick];
  if (h.type === 'docker' || h.type === 'proxmox') { const q = new T.Mesh(h.type === 'docker' ? new T.BoxGeometry(3.6, 5.6, 2.2) : new T.BoxGeometry(2.4, 6.4, 2.4), pick.material); q.visible = false; q.position.set(o.tx || 0, h.type === 'docker' ? 2.7 : 6.2, o.tz); q.userData.host = h.id; g.add(q); o.picks.push(q); }
  const m = gridMat(); m.uniforms.uH.value = bh; if (!n) { o.body = { m, s: new T.Mesh(new T.BoxGeometry(o.hx * 2, bh, o.hz * 2), m), a: 0, f: 0, cut: 0, hot: 0, u: null }; o.body.s.position.copy(pick.position); o.body.s.renderOrder = 3; g.add(o.body.s); }
  const eg = h.type === 'docker' ? hullGeo(o.hz * 2, 3.7, 1.9, 2.9) : new T.BoxGeometry(o.hx * 2, h.type === 'proxmox' ? 0.3 : 1, o.hz * 2); o.edge = new T.LineSegments(new T.EdgesGeometry(eg, 35), new T.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })); o.edge.position.y = h.type === 'proxmox' ? 2.94 : h.type === 'docker' ? 0 : -0.5; g.add(o.edge); return o;
}
// Solange kein Container geöffnet wird, zeichnet ein zusammengefasstes Objekt die ganze Ladung.
function pack(o, on) {
  if (on && (!o.pack || o.stale)) {
    if (o.pack) toss(o.pack, true); const by = new Map(), inv = new T.Matrix4(); o.stale = false; o.pack = new T.Group(); o.g.add(o.pack);
    o.units.forEach((c) => { const walk = (q, m) => { q.updateMatrix(); const w = m.clone().multiply(q.matrix); if (q.isMesh) { if (q.visible) { const e = q.geometry.index ? q.geometry.toNonIndexed() : q.geometry.clone(); e.applyMatrix4(w); if (!by.has(q.material)) by.set(q.material, []); by.get(q.material).push(e); } } q.children.forEach((k) => walk(k, w)); }; walk(c.shut, inv.clone().makeTranslation(c.g.position.x, c.y, c.g.position.z)); });
    by.forEach((l, m) => { const q = new T.Mesh(T.mergeGeometries(l), m); q.renderOrder = m.transparent ? 2 : 0; o.pack.add(q); l.forEach((e) => e.dispose()); });
  }
  if (o.pack) o.pack.visible = on; if (o.packed !== on) { o.packed = on; o.units.forEach((c) => (on ? c.shut.removeFromParent() : c.g.add(c.shut))); }
}
function toss(g, keep) { g.userData.units?.forEach((c) => { if (!c.shut.parent) c.g.add(c.shut); }); if (keep) { g.children.forEach((q) => q.geometry.dispose()); g.removeFromParent(); return; } g.traverse((q) => { if (q.isMesh || q.isLineSegments || q.isPoints) { if (!q.geometry.userData.keep && !Object.values(cache).includes(q.geometry)) q.geometry.dispose(); if (q.material.isShaderMaterial || q.material.userData.own) { q.material.map?.dispose(); q.material.dispose(); } } }); g.removeFromParent(); }

// Liegeplätze: u nach rechts, v zum Betrachter hin
const SLOT = [[-11, 9], [10, 11], [-17, -9], [14, -10], [0, -3], [-5, -21], [3, -14], [-8, -7], [8, 1], [-1, 10], [-28, 2], [27, 1], [-1, 24], [31, -14], [-34, -14], [16, -26], [-20, -28], [2, 24], [38, 6], [-38, 14], [34, -28], [-38, -24]];
const AZ = 0.72, rx = [Math.cos(AZ), -Math.sin(AZ)], fx = [Math.sin(AZ), Math.cos(AZ)];
// ---------- Abstand: Jeder Host ist von oben ein gedrehtes Rechteck { x, z, rot, hx, hz }.
const corners = (o) => { const s = Math.sin(o.rot), c = Math.cos(o.rot); return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [o.x + a * o.hx * c + b * o.hz * s, o.z - a * o.hx * s + b * o.hz * c]); };
/** Freies Wasser zwischen zwei Hosts, 0 bei Berührung */
export function gapOf(a, b) {
  const near = (o, l) => { const s = Math.sin(o.rot), c = Math.cos(o.rot); return Math.min(...l.map(([x, z]) => Math.hypot(Math.max(0, Math.abs((x - o.x) * c - (z - o.z) * s) - o.hx), Math.max(0, Math.abs((x - o.x) * s + (z - o.z) * c) - o.hz)))); };
  const A = corners(a), B = corners(b), axes = [a.rot, a.rot + Math.PI / 2, b.rot, b.rot + Math.PI / 2], apart = axes.some((r) => { const s = Math.sin(r), c = Math.cos(r), p = A.map(([x, z]) => x * s + z * c), q = B.map(([x, z]) => x * s + z * c); return Math.max(...p) < Math.min(...q) || Math.max(...q) < Math.min(...p); });
  return apart ? Math.min(near(a, B), near(b, A)) : 0;
}
/** Setzt jeden aus list auf den freien Platz, der seinem Wunschplatz am nächsten liegt. set steht schon und bleibt stehen. */
export function spread(list, set = [], gap = 5) {
  const put = [...set], wide = (o) => Math.hypot(o.hx, o.hz); for (const o of [...list].sort((a, b) => b.hx * b.hz - a.hx * a.hz)) {
    const free = (x, z) => { const p = { ...o, x, z }; return put.every((q) => { const d = Math.hypot(x - q.x, z - q.z); return d >= wide(o) + wide(q) + gap || (d >= Math.min(o.hx, o.hz) + Math.min(q.hx, q.hz) + gap && gapOf(p, q) >= gap); }); }; let best = [o.x, o.z];
    look: for (let r = 0; r < 160; r++) { const n = r ? Math.ceil(r * 6.3) : 1; for (let i = 0; i < n; i++) { const w = i / n * 2 * Math.PI, x = o.x + Math.cos(w) * r, z = o.z + Math.sin(w) * r; if (free(x, z)) { best = [x, z]; break look; } } }
    [o.x, o.z] = best; put.push(o);
  } return list;
}
/** Platzbedarf samt Schwimmdock, Gerüst und Rettungsboot, damit später nichts verrücken muss */
export const footOf = (o, type, x, z, rot) => ({ x, z, rot, hx: o.hx + (type === 'docker' ? 1.4 : type === 'proxmox' ? 2 : 0.4), hz: o.hz + (type === 'proxmox' ? 1.6 : 0.3) });
const TURN = { docker: -0.42, proxmox: -0.12, storage: -0.3, network: 0.1, device: -0.1 };

// Grafikstufen: Bildpunkte, Kantenglättung, Leuchten und Abstand zwischen zwei Bildern (bewegt, in Ruhe) in ms
export const LEVELS = ['hoch', 'mittel', 'sparsam', 'minimal'], QUAL = { hoch: { px: 3.4e6, aa: 4, oc: 5, act: 16, idle: 33 }, mittel: { px: 1.9e6, aa: 2, oc: 4, act: 16, idle: 33 }, sparsam: { px: 1.1e6, oc: 4, act: 24, idle: 50 }, minimal: { px: 0.4e6, oc: 3, act: 40, idle: 100 } };

// Dünung: dieselbe Formel hebt das Wasser im Grafikchip und die schwimmenden Hosts hier im Programm.
const SWELL = `uniform float t,uAmp; uniform vec2 uOff,uC0; float swell(vec2 a){ vec2 p=a+uOff,c=a-uC0; return uAmp*exp(-dot(c,c)*.0004)*(.15*sin(p.y*.42+p.x*.13+t*.95)+.10*sin(p.x*.61-p.y*.27+t*1.2)+.055*sin(p.y*1.15+p.x*.8-t*1.7)); }`;
export const MAX = 24, swell = (u, x, z) => { const cx = x - u.uC0.value.x, cz = z - u.uC0.value.y, t = u.t.value; x += u.uOff.value.x; z += u.uOff.value.y; return u.uAmp.value * Math.exp(-(cx * cx + cz * cz) * 0.0004) * (0.15 * Math.sin(z * 0.42 + x * 0.13 + t * 0.95) + 0.1 * Math.sin(x * 0.61 - z * 0.27 + t * 1.2)); };
// Höhe und Neigung eines schwimmenden Hosts aus der Dünung an Bug, Heck und beiden Seiten
export function float(o, u, x, z, rot, k = 1) {
  const s = Math.sin(rot), c = Math.cos(rot), l = o.hz * 0.7, a = swell(u, x + s * l, z + c * l), b = swell(u, x - s * l, z - c * l), d = swell(u, x + c * o.hx, z - s * o.hx), e = swell(u, x - c * o.hx, z + s * o.hx);
  o.g.position.set(x, o.y + (a + b + d + e) * 0.22 * k, z); o.g.rotation.set(-(a - b) / (l * 2) * 0.8 * k, rot, (d - e) / (o.hx * 2) * 0.45 * k, 'YXZ');
}
// Feines Netz in der Mitte, grobes am Rand
export function seaMesh(mat, far, n = 140) { const g = new T.PlaneGeometry(2, 2, n, n), p = g.attributes.position, f = (v) => Math.sign(v) * (Math.abs(v) * 45 + Math.abs(v) ** 6 * (far - 45)); for (let i = 0; i < p.count; i++) p.setXY(i, f(p.getX(i)), f(p.getY(i))); const m = new T.Mesh(g, mat); m.rotation.x = -Math.PI / 2; m.position.y = -0.9; m.renderOrder = 1; m.frustumCulled = false; return m; }
export const makeSea = (uS, uD, fogC) => shader({
    uniforms: { uOc: { value: 5 }, t: { value: 0 }, uHot: { value: 0 }, uHP: { value: new T.Vector2() }, fog: { value: fogC }, uDen: { value: 0.012 }, uK: { value: 1 }, uC0: { value: new T.Vector2() }, uS: { value: uS }, uD: { value: uD }, uN: { value: 0 }, uOff: { value: new T.Vector2() }, uAmp: { value: 0 }, uFl: { value: 0 }, uWl: { value: 1 }, uGl: { value: 0 }, uGP: { value: new T.Vector2(0, 2) }, uDim: { value: 1 }, uSun: { value: new T.Vector3(-0.75, 0.42, -0.55) }, uSunC: { value: new T.Color(0.5, 0.66, 0.7) }, uDeep: { value: new T.Color(0.006, 0.022, 0.032) }, uUp: { value: new T.Color(0.07, 0.145, 0.17) } },
    vertexShader: 'varying vec3 w;' + SWELL + 'void main(){ vec4 q=modelMatrix*vec4(position,1.0); w=q.xyz; q.y+=swell(w.xz); gl_Position=projectionMatrix*viewMatrix*q; }',
    fragmentShader: `varying vec3 w; uniform float t,uHot,uDen,uK,uFl,uWl,uGl,uDim; uniform vec3 fog,uSun,uSunC,uDeep,uUp; uniform vec2 uHP,uC0,uOff,uGP; uniform vec4 uS[${MAX}]; uniform vec4 uD[${MAX}]; uniform int uN;
      uniform int uOc;
      float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
      // Rauschen mit Steigung: ein Durchgang liefert Wellenhöhe und Neigung zugleich.
      vec3 ns(vec2 p){ vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.0-15.0)+10.0); float a=h2(i),b=h2(i+vec2(1,0))-a,c=h2(i+vec2(0,1))-a,k=h2(i+vec2(1,1))-a-b-c; return vec3(a+b*u.x+c*u.y+k*u.x*u.y,30.0*f*f*(f-1.0)*(f-1.0)*(vec2(b,c)+k*u.yx)); }
      vec3 wv(vec2 p){ vec3 a=vec3(0.0); float s=.5,d=1.0; mat2 m=mat2(.8,-.6,.6,.8)*2.03,A=mat2(1.0); for(int i=0;i<5;i++){ if(i>=uOc) break; vec3 q=ns(p+t*(.22+float(i)*.12)); a.x+=s*q.x; a.yz+=s*d*(q.yz*A); p=m*p; A=m*A; s*=.5; d*=.7; } return a; }
      // Schaumfäden: verwirbeltes Rauschen, davon nur die Grate.
      float lace(vec2 p){ if(uOc<5) return smoothstep(.55,.95,1.0-abs(ns(p*1.2+t*.2).x-.5)*3.0)*.8; vec2 e=vec2(ns(p*.55+t*.16).x,ns(p.yx*.6-t*.13+7.0).x)-.5; p=mat2(.82,-.57,.57,.82)*p+e*2.6; float a=ns(p*1.25+t*.2).x*.6+ns(mat2(.6,.8,-.8,.6)*p*2.7-t*.28).x*.4; return smoothstep(.62,.98,1.0-abs(a-.5)*3.2); }
      // Abstand zur Wasserlinie: 0 Beine einer Bohrinsel, 1 Schiffsrumpf mit Bug, 2 rund, 3 abgerundeter Kasten.
      float shore(vec2 k,vec2 h,float f){ if(f<.5) return length(abs(k)-h+vec2(.75,1.0))-.5; if(f>1.5&&f<2.5) return length(k)-h.x; float x=f<1.5?h.x*sqrt(clamp((h.y+.1-k.y)/2.9,0.0,1.0)):h.x; vec2 b=abs(k)-vec2(x,h.y)+.4; return length(max(b,0.0))+min(max(b.x,b.y),0.0)-.4; }
      void main(){ vec2 p=(w.xz+uOff)*vec2(.62,.95); float D=length(cameraPosition-w); float far=1.0/(1.0+D*.022); vec3 wq=wv(p); float c=wq.x; vec3 n=normalize(vec3(-wq.y*1.8*far,2.6,-wq.z*1.8*far));
        vec3 v=normalize(cameraPosition-w), h=normalize(normalize(uSun)+v); vec2 q=(w.xz-uC0)/uK;
        float fr=pow(1.0-max(dot(n,v),0.0),3.0), sp=pow(max(dot(n,h),0.0),56.0), left=smoothstep(9.0,-20.0,q.x+q.y*.25);
        vec3 col=mix(uDeep,uUp,fr*.75+c*.07); col+=uSunC*sp*(.03+left*.42);
        for(int i=0;i<${MAX};i++){ if(i>=uN) break; vec2 d=w.xz-uS[i].xy; bool ship=uD[i].z>.5&&uD[i].z<1.5; float near=dot(d,d); if(near>uD[i].w&&(!ship||uWl<=0.0)) continue; vec2 k=vec2(d.x*uD[i].x-d.y*uD[i].y,d.x*uD[i].y+d.y*uD[i].x); if(uS[i].z<0.0) continue;
          // Kielwasser und Bugwellen. Die Muster ziehen mit der Strömung am Rumpf entlang.
          if(ship&&uWl>0.0){ float hx=uS[i].z,hz=uS[i].w,b=hz-k.y,x=abs(k.x),bl=b/uWl; if(b>-2.0&&bl<85.0&&x<hx*.3+b*.42+2.2){ vec2 z=vec2(k.x,k.y+uFl); float m=ns(z*vec2(.5,.3)+t*.2).x-.5,l=lace(z*vec2(1.6,1.1)),end=smoothstep(85.0,55.0,bl);
            float s=b-hz*2.0+.8,tw=hx*(.75+max(s,0.0)*.02)+m*1.5; col+=vec3(.46,.62,.66)*smoothstep(tw,tw*.1,x)*smoothstep(-.6,1.2,s)*exp(-s/uWl*.05)*end*(.2+1.15*l)*.85;
            float e=x-hx*.3-b*.27+m*1.1,wd=.3+b*.05; col+=vec3(.42,.6,.64)*exp(-e*e/(wd*wd))*smoothstep(-.6,1.8,b)*exp(-bl*.055)*end*(.22+.8*l)*.8;
            float r=.5+.5*sin(b*1.05-x*1.5+m*3.0-t*.6); col+=vec3(.05,.1,.115)*r*r*smoothstep(1.5,-1.5,e)*smoothstep(0.0,5.0,b)*exp(-bl*.035)*end*.5; } }
          if(near>uD[i].w) continue; float o=shore(k,uS[i].zw,uD[i].z);
          float e=ns(k*.7+vec2(t*.22,-t*.17)).x-.5; if(uD[i].z<.5){ vec2 b=abs(k)-uS[i].zw; col*=mix(.62,1.0,smoothstep(-2.0,2.5,max(b.x,b.y)+e)); }
          if(o>3.6) continue; float g=max(o+e*.9,0.0), lap=.5+.5*sin(g*3.4-t*1.25+e*7.0);
          col*=mix(.45,1.0,1.0-exp(-max(o,0.0)*1.15)); col+=vec3(.35,.5,.54)*(exp(-g*1.5)*.16+lace(k*1.5)*(exp(-g*1.5)*.5+exp(-g*.85)*lap*lap*.32))*smoothstep(3.6,2.2,o)*.62; }
        if(uGl>0.0) col+=vec3(.10,.55,.66)*uGl*(exp(-length((w.xz-uGP)*vec2(1.0,.42))*.2)*(.12+c*.45));
        if(uHot>0.0) col+=vec3(1.0,.28,.05)*uHot*.13*exp(-length(w.xz-uHP)*.32)*(.5+c);
        float f=1.0-exp(-pow(D*uDen,2.0)); gl_FragColor=vec4(mix(col*uDim,fog*(1.0+left*1.6*(1.0-smoothstep(1.0,2.6,D*uDen))),f),1.0); }`
  });

export { bake, box, build, cyl, hullGeo, pack, paint, shader, strut, toss };

// ---------- Wetter und Notlicht. Das Wetter kommt aus Home Assistant, das Notlicht geht an, wenn eine USV auf Akku läuft.
const SKY = { rainy: { rain: 0.55, haze: 0.35, dim: 0.2 }, pouring: { rain: 1, haze: 0.55, dim: 0.35, wind: 0.3 }, 'lightning-rainy': { rain: 0.9, haze: 0.5, dim: 0.4, wind: 0.4, bolt: 1 }, lightning: { haze: 0.3, dim: 0.35, wind: 0.3, bolt: 1 }, hail: { rain: 0.8, haze: 0.4, dim: 0.25 }, flurry: { snow: 0.28 }, snowy: { snow: 0.9, haze: 0.45, dim: 0.05 }, 'snowy-rainy': { snow: 0.45, rain: 0.35, haze: 0.45, dim: 0.15 }, fog: { haze: 1.2 }, cloudy: { haze: 0.12, dim: 0.12 }, windy: { wind: 0.45 }, 'windy-variant': { wind: 0.45, haze: 0.12, dim: 0.1 } }, KEYS = ['rain', 'snow', 'haze', 'dim', 'wind', 'dark'];
// Tageszeit: Farben je Sonnenhöhe in Grad. sky färbt Himmel und Dunst, deep und up das Wasser, key das Hauptlicht.
const HOURS = [[-14, '#0a1a24', 0.62, '#9db9dc', '#05121a', '#223f4c'], [-5, '#1b2f3d', 0.8, '#c3a99c', '#0a1c26', '#3a5763'], [1, '#4f403f', 0.95, '#ffab70', '#10232b', '#8a6f64'], [9, '#2f4f60', 1.08, '#ffdcb4', '#10323f', '#6d8f98'], [30, '#2f6275', 1.2, '#fff3df', '#0f3a4a', '#6d98a5']].map(([el, sky, light, key, deep, up]) => ({ el, light, sky: new T.Color(sky), key: new T.Color(key), deep: new T.Color(deep), up: new T.Color(up) }));
/** Sonnenstand aus Datum und Uhrzeit. Der Ort ist unbekannt: Die Länge folgt aus der Zeitzone, die Breite ist angenommen. */
export function sunAt(at = Date.now()) {
  const d = new Date(at), y = d.getFullYear(), a = -new Date(y, 0, 1).getTimezoneOffset(), b = -new Date(y, 6, 1).getTimezoneOffset(), day = (at - new Date(y, 0, 1)) / 864e5, lat = (a > b ? -35 : 48) * Math.PI / 180, dec = -0.409 * Math.cos((day + 10) * 2 * Math.PI / 365), h = ((d.getUTCHours() + d.getUTCMinutes() / 60 + Math.min(a, b) / 60 + 24) % 24 - 12) * Math.PI / 12;
  return { el: Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h)) * 180 / Math.PI, az: 180 + h * 180 / Math.PI };
}
/** Sturmstärke 0 bis 1 aus den offenen Ausfällen */
export const stormOf = (n) => (n ? Math.min(1, 0.55 + n * 0.15) : 0);
export function atmosphere(scene, sea, fogC, lights) {
  const keyL = lights[1], su0 = sea.uniforms, DEF = { sky: fogC.clone(), light: 1, key: keyL.color.clone(), deep: su0.uDeep.value.clone(), up: su0.uUp.value.clone(), dir: su0.uSun.value.clone(), pos: keyL.position.clone(), sun: su0.uSunC.value.clone() }, tone = { ...DEF, sky: DEF.sky.clone(), key: DEF.key.clone(), deep: DEF.deep.clone(), up: DEF.up.clone(), dir: DEF.dir.clone().normalize() }, aim = { ...tone, sky: tone.sky.clone(), key: tone.key.clone(), deep: tone.deep.clone(), up: tone.up.clone(), dir: tone.dir.clone() };
  function hour(sun) {
    if (!sun) { aim.sky.copy(DEF.sky); aim.key.copy(DEF.key); aim.deep.copy(DEF.deep); aim.up.copy(DEF.up); aim.dir.copy(DEF.dir).normalize(); aim.light = 1; return; } const i = Math.max(1, HOURS.findIndex((h) => sun.el < h.el)), j = sun.el >= HOURS.at(-1).el ? HOURS.length - 1 : i, a = HOURS[j - 1], b = HOURS[j], k = clamp((sun.el - a.el) / (b.el - a.el), 0, 1);
    for (const c of ['sky', 'key', 'deep', 'up']) aim[c].copy(a[c]).lerp(b[c], k); aim.light = a.light + (b.light - a.light) * k;
    // Die Sonne wandert immer im Blickfeld hinter der Flotte, nachts steht dort der Mond.
    const up = sun.el > -5, w = Math.atan2(-0.75, -0.55) - (up ? clamp((sun.az - 180) / 100, -1, 1) * 0.95 : 0.2), e = up ? clamp(sun.el, 5, 55) * Math.PI / 180 : 0.6; aim.dir.set(Math.sin(w) * Math.cos(e), Math.sin(e), Math.cos(w) * Math.cos(e));
  }
  const L = lights.map((l) => [l, l.intensity]), now = Object.fromEntries(KEYS.map((k) => [k, 0])); let want = {}, flash = 0, next = 4, first = true;
  const add = (o) => { o.frustumCulled = false; o.visible = false; o.renderOrder = 4; scene.add(o); return o; }, B = 'vec3(80.0,40.0,80.0)', wrap = `vec3 q=mod(position*${B}+uV*t-cameraPosition,${B})-${B}*.5+cameraPosition;`, fx = (vs, fs, u = {}) => shader({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, uA: { value: 0 }, uV: { value: new T.Vector3() }, ...u }, vertexShader: 'uniform float t,uA; uniform vec3 uV; varying float k; ' + vs, fragmentShader: 'uniform float uA; varying float k; ' + fs });
  const N = 2200, P = new Float32Array(N * 6), E = new Float32Array(N * 2); for (let i = 0; i < N; i++) { const p = [Math.random(), Math.random(), Math.random()]; P.set(p, i * 6); P.set(p, i * 6 + 3); E[i * 2 + 1] = 1; }
  const rg = new T.BufferGeometry(); rg.setAttribute('position', new T.BufferAttribute(P, 3)); rg.setAttribute('e', new T.BufferAttribute(E, 1)); const rain = add(new T.LineSegments(rg, fx(`attribute float e; void main(){ ${wrap} q-=normalize(uV)*e*1.1; k=(1.0-e)*smoothstep(44.0,14.0,distance(q,cameraPosition)); gl_Position=projectionMatrix*viewMatrix*vec4(q,1.0); }`, 'void main(){ gl_FragColor=vec4(.62,.78,.84,k*uA*.5); }')));
  const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.BufferAttribute(new Float32Array(N * 3).map(() => Math.random()), 3)); const snow = add(new T.Points(sg, fx(`uniform float px; void main(){ ${wrap} q.xz+=sin(t*.8+position.zx*40.0)*.5; float d=distance(q,cameraPosition); k=smoothstep(46.0,24.0,d)*smoothstep(1.0,5.0,d); gl_Position=projectionMatrix*viewMatrix*vec4(q,1.0); gl_PointSize=clamp(px*.2/d,3.0,10.0); }`, 'void main(){ float r=length(gl_PointCoord-.5); gl_FragColor=vec4(.9,.96,.98,k*uA*smoothstep(.5,.15,r)); }', { px: { value: 900 } })));
  const lp = new Float32Array(MAX * 3), lg = new T.BufferGeometry(), la = new T.BufferAttribute(lp, 3); lg.setAttribute('position', la); const lamps = add(new T.Points(lg, fx('uniform float px; void main(){ vec4 m=viewMatrix*vec4(position,1.0); k=.72+.28*sin(t*2.1+position.x); gl_Position=projectionMatrix*m; gl_PointSize=clamp(px*3.4/-m.z,14.0,190.0); }', 'void main(){ float r=length(gl_PointCoord-.5)*2.0; gl_FragColor=vec4(vec3(1.0,.36,.12)*(exp(-r*r*5.0)*.55+smoothstep(.13,.05,r)*1.6)*k*uA*smoothstep(1.0,.7,r),1.0); }', { px: { value: 900 } }))); lamps.material.blending = T.AdditiveBlending; const v = new T.Vector3();
  return {
    now, tone, /** more: sun {el, az} oder leer für das feste Licht, storm 0 bis 1 */
    set(st, power, { sun = null, storm: s = 0 } = {}) { want = { ...SKY[st], dark: power ? 1 : 0 }; if (s) { for (const [k, v] of [['rain', 0.75], ['haze', 0.35], ['dim', 0.42], ['wind', 0.75]]) want[k] = Math.max(want[k] || 0, v * s); want.bolt = 1; } hour(sun); },
    /** objs: gebaute Hosts, calm: reduzierte Bewegung, low: schwaches Gerät */
    update(dt, time, objs, H, calm, low) {
      const e = calm || first ? 1 : 1 - Math.exp(-dt * 0.9); first = false; for (const k of KEYS) { now[k] += ((want[k] || 0) - now[k]) * e; if (now[k] < 0.004 && !want[k]) now[k] = 0; }
      flash = Math.max(0, flash - dt * 1.6); if (want.bolt && !calm && time > next) { flash = 0.8; next = time + 9 + Math.random() * 14; } if (next > time + 30) next = time + 5;
      for (const c of ['sky', 'key', 'deep', 'up']) tone[c].lerp(aim[c], e); tone.dir.lerp(aim.dir, e).normalize(); tone.light += (aim.light - tone.light) * e; keyL.color.copy(tone.key); keyL.position.copy(tone.dir).multiplyScalar(15); su0.uSun.value.copy(tone.dir); su0.uDeep.value.copy(tone.deep); su0.uUp.value.copy(tone.up); su0.uSunC.value.copy(DEF.sun).multiply(tone.key).multiplyScalar(1.25 * (1 - 0.7 * now.dim));
      const day = tone.light * (1 - 0.7 * now.dark) * (1 - 0.45 * now.dim); L.forEach(([l, i]) => { l.intensity = i * (day + flash * 0.9); }); fogC.copy(tone.sky).multiplyScalar((1 - 0.55 * now.dark) * (1 + now.haze * 0.22 - now.dim * 0.2 + flash * 0.7)); sea.uniforms.uDim.value = (1 - 0.6 * now.dark) * (1 - 0.3 * now.dim) + flash * 0.5;
      const drop = !calm && !low; [[rain, now.rain, -3 - now.wind * 14, -30], [snow, now.snow, -1.2, -2.3]].forEach(([o, a, x, y]) => { o.visible = drop && a > 0.01; if (!o.visible) return; const u = o.material.uniforms; u.t.value = time; u.uA.value = a; u.uV.value.set(x, y, 1); if (u.px) u.px.value = H; });
      lamps.visible = now.dark > 0.02; if (lamps.visible) { let n = 0; for (const o of objs) { if (n >= MAX || !o.g.visible) continue; v.set(0, o.tag * 0.86, o.tz || 0).applyMatrix4(o.g.matrixWorld).toArray(lp, n++ * 3); } lg.setDrawRange(0, n); la.needsUpdate = true; const u = lamps.material.uniforms; u.t.value = calm ? 0 : time; u.uA.value = now.dark; u.px.value = H; }
      return 1 + now.haze * 0.55;
    }
  };
}

// ---------- Wartung: Um den Host liegt ein gelb-schwarzes Absperrband auf Bojen, darüber dreht sich ein gelbes Warnlicht.
const YELLOW = new T.Color('#ffcf33'), YEL = paint('#d9a81c', 0.6, 0.1), SIGN = new T.MeshBasicMaterial({ color: '#ffd23f' });
const TAPE = shader({ side: T.DoubleSide, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec2 v; void main(){ float s=step(.5,fract(v.x*1.5+v.y*.5)); gl_FragColor=vec4(mix(vec3(.012,.012,.012),vec3(1.0,.62,.03),s),1.0); }' });
export function cordon(o, on) {
  if (!on) { if (o.tape) o.tape.g.visible = false; return; } if (o.tape) { o.tape.g.visible = true; return; }
  const g = new T.Group(), st = new T.Group(), a = o.hx + 1.5, b = o.hz + 1.5, P = []; for (const [x0, z0, x1, z1] of [[-a, -b, a, -b], [a, -b, a, b], [a, b, -a, b], [-a, b, -a, -b]]) { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 4.2)); for (let i = 0; i < n; i++) P.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]); }
  const pos = [], uv = [], idx = []; let run = 0; P.forEach(([x, z], i) => { st.add(cyl(0.3, 0.36, 0.5, YEL, x, 0.02, z, 14), cyl(0.05, 0.05, 1, dark, x, 0.7, z, 8), cyl(0.31, 0.31, 0.1, dark, x, 0.1, z, 14)); const [x1, z1] = P[(i + 1) % P.length], L = Math.hypot(x1 - x, z1 - z), M = 6; for (let k = 0; k < M; k++) { const at = (q) => [x + (x1 - x) * q, 1.05 - Math.sin(q * Math.PI) * 0.17, z + (z1 - z) * q], p = at(k / M), q = at((k + 1) / M), v = pos.length / 3; pos.push(p[0], p[1], p[2], q[0], q[1], q[2], q[0], q[1] - 0.26, q[2], p[0], p[1] - 0.26, p[2]); uv.push(run + L * k / M, 1, run + L * (k + 1) / M, 1, run + L * (k + 1) / M, 0, run + L * k / M, 0); idx.push(v, v + 1, v + 2, v, v + 2, v + 3); } run += L; });
  const tg = new T.BufferGeometry(); tg.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); tg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); tg.setIndex(idx); g.add(bake(st), new T.Mesh(tg, TAPE)); const tips = P.map(([x, z]) => { const m = new T.Mesh(new T.SphereGeometry(0.13, 10, 8), SIGN); m.position.set(x, 1.28, z); g.add(m); return m; });
  // Warnlicht mit zwei umlaufenden Lichtkegeln
  const y = o.tag + 0.5, sp = new T.Group(); sp.position.set(o.tx || 0, y, o.tz); sp.add(new T.Mesh(new T.SphereGeometry(0.24, 16, 12), SIGN)); for (const s of [0, 1]) { const c = new T.ConeGeometry(0.75, 4.6, 20, 1, true); c.translate(0, -2.3, 0); c.rotateX(s ? Math.PI / 2 : -Math.PI / 2); sp.add(new T.Mesh(c, shader({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, vertexShader: 'varying float k; void main(){ k=abs(position.z)/4.6; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float k; void main(){ gl_FragColor=vec4(1.0,.68,.08,.42*pow(1.0-k,1.5)); }' }))); } g.add(sp);
  o.g.add(g); o.tape = { g, sp, tips };
}
export function cordonTick(o, time, still) { const c = o.tape; if (!c?.g.visible) return; c.sp.rotation.y = still ? 0.6 : time * 2.4; c.tips.forEach((m, i) => { m.visible = still || (time * 1.6 + i / c.tips.length) % 1 < 0.55; }); }

// ---------- Sicherung: Gesicherte Hosts tragen ein Rettungsboot, ungeschützte eine Warnflagge.
const RAFT = new T.MeshStandardMaterial({ color: '#ff7a2c', roughness: 0.5, emissive: '#ff5a10', emissiveIntensity: 0.22 }), PENNANT = shader({ side: T.DoubleSide, uniforms: { t: { value: 0 }, c: { value: YELLOW } }, vertexShader: 'varying vec2 v; varying float s; uniform float t; void main(){ v=uv; vec3 p=position; float k=uv.x; p.z+=sin(k*5.5-t*4.6)*.17*k; p.y+=sin(k*4.0-t*3.6)*.05*k; s=cos(k*5.5-t*4.6)*k; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }', fragmentShader: 'varying vec2 v; varying float s; uniform vec3 c; void main(){ if(abs(v.y-.5)*2.0>1.0-v.x*.82) discard; float b=step(.16,abs(v.y-.5)); gl_FragColor=vec4(mix(vec3(.02),c,b)*(.78+s*.25),1.0); }' });
const signOf = (h) => (h.type !== 'docker' && h.type !== 'proxmox' ? '' : h.bk === 'ok' ? 'boat' : h.bk ? 'flag' : '');
// Unsichtbare Fläche um eine Flagge, damit sie sich mit der Maus leicht treffen lässt
const CLEAR = new T.MeshBasicMaterial();
export function flagSpot(g, o, kind, x, y, z) { const m = new T.Mesh(new T.SphereGeometry(1.25, 8, 6), CLEAR); m.visible = false; m.position.set(x, y, z); m.userData = { host: o.h.id, flag: kind }; g.add(m); g.userData.spot = m; }
export function badge(o) {
  const k = signOf(o.h); if ((o.sign || '') === k) return; if (o.badge) { toss(o.badge); o.badge = null; } o.sign = k; if (!k) return; const g = new T.Group(), rig = o.h.type === 'proxmox', Y = rig ? 3.1 : 0.05;
  if (k === 'boat') {
    // Freifallboot auf der Rampe am Heck, geschlossen und leuchtend orange
    const b = new T.Group(), body = new T.Mesh(new T.CapsuleGeometry(0.34, 1.05, 6, 16), RAFT); body.rotation.x = Math.PI / 2; body.scale.set(1, 1, 0.86); b.add(body, box(0.42, 0.24, 0.5, RAFT, 0, 0.32, -0.3), box(0.44, 0.1, 0.34, WIN, 0, 0.36, -0.2, 0), box(0.7, 0.05, 1.5, WHITE, 0, 0.0, 0, 0));
    b.position.set(rig ? o.hx + 0.62 : 2.12, Y + (rig ? 0.75 : 1.45), rig ? -o.hz + 2.9 : -o.hz + 1.5); g.add(b); const x = b.position.x, y = b.position.y, z = b.position.z; for (const s of [-0.62, 0.62]) g.add(strut([x - 0.8, y - 0.75, z + s], [x - 0.55, y + 0.85, z + s], 0.05, pale), strut([x - 0.55, y + 0.85, z + s], [x + 0.02, y + 0.95, z + s], 0.05, pale), strut([x, y + 0.95, z + s], [x, y + 0.2, z + s * 0.7], 0.014, pale)); bake(g);
  } else { const x = rig ? o.hx - 0.35 : 0, z = rig ? o.hz - 0.35 : o.hz - 1.1, H = rig ? 3.4 : 3; const st = new T.Group(); st.add(cyl(0.035, 0.055, H, pale, x, Y + H / 2, z, 8), cyl(0.08, 0.08, 0.08, YEL, x, Y + H, z, 10)); g.add(bake(st)); const f = new T.Mesh(cache.flag ||= new T.PlaneGeometry(1.7, 0.95, 14, 1).translate(0.85, 0, 0), PENNANT); f.position.set(x, Y + H - 0.55, z); f.rotation.y = 0.5; g.add(f); flagSpot(g, o, 'backup', x + 0.75, Y + H - 0.55, z - 0.35); }
  o.badge = g; o.g.add(g);
}
export const signTick = (time) => { PENNANT.uniforms.t.value = time; };

// ---------- Schlafender Host: Alle festen Teile bekommen dunkle Farben, Fenster und Lampen gehen aus.
const NIGHT = paint('#10171a', 0.8, 0.2), GONE = new T.MeshBasicMaterial({ color: '#0a1013' });
export function sleeper(o, on) {
  if (!!o.dark === on) return; o.dark = on; const own = new Set([...o.units.map((c) => c.g), ...(o.picks || []), o.edge, o.body?.s, o.pack, o.tape?.g, o.badge, o.fx?.dock?.g, o.fx?.chain]);
  const walk = (q) => { if (own.has(q)) return; if (q.isMesh && !q.material.isShaderMaterial) { if (on) { q.userData.day = q.material; q.material = q.material.isMeshBasicMaterial ? GONE : NIGHT; } else if (q.userData.day) { q.material = q.userData.day; delete q.userData.day; } } else if (q.isMesh) q.visible = !on; q.children.forEach(walk); }; o.g.children.forEach(walk);
}

// ---------- Neue Container: Ein Portalkran steigt neben dem Host auf und setzt sie nacheinander ab.
const KRAN = new T.MeshStandardMaterial({ color: '#e8b021', roughness: 0.55, emissive: '#c98a08', emissiveIntensity: 0.3 }), LIFT = 4.4, calmer = matchMedia('(prefers-reduced-motion: reduce)');
export function arrivals(o, before) { if (!before || calmer.matches) return; const l = o.units.filter((c) => c.u.k !== 'disk' && !before.has(c.u.n)).slice(0, 4); if (!l.length || l.length === o.units.length) return; o.hoist = { l, t: -0.6, g: null }; l.forEach((c) => { c.air = 1; c.g.visible = false; }); }
/** Liefert true, solange etwas am Haken hängt. */
export function hoistTick(o, dt) {
  const q = o.hoist; if (!q) return false; const B = o.hx + 1.1, top = o.top + 3.1;
  if (!q.g) { const st = new T.Group(); for (const s of [-1, 1]) for (const z of [-0.95, 0.95]) st.add(box(0.24, top + 3, 0.24, KRAN, s * B, (top - 3) / 2, z)); for (const s of [-1, 1]) st.add(box(0.2, 0.2, 1.9, KRAN, s * B, 0.9, 0), strut([s * B, 1, -0.9], [s * B, top - 0.4, 0.9], 0.06, KRAN)); for (const z of [-0.95, 0.95]) st.add(box(B * 2 + 0.6, 0.34, 0.2, KRAN, 0, top, z)); q.g = new T.Group(); q.g.add(bake(st)); q.cat = new T.Group(); q.cat.add(box(1, 0.4, 2.1, dark, 0, top + 0.3, 0), box(0.3, 0.12, 0.3, SIGN, 0, top + 0.56, 0, 0)); q.rope = box(0.035, 1, 0.035, pale, 0, 0, 0, 0); q.bar = box(0.95, 0.12, 1.7, KRAN, 0, 0, 0); q.cat.add(q.rope, q.bar); q.g.add(q.cat); o.g.add(q.g); o.stale = true; }
  q.t += dt; const n = q.l.length, i = clamp(Math.floor(q.t / LIFT), 0, n - 1), c = q.l[i], end = n * LIFT, k = clamp(q.t / LIFT - i, 0, 1), rise = q.t < 0 ? ease(clamp((q.t + 1.6) / 1.6, 0, 1)) : q.t > end ? 1 - ease(clamp((q.t - end) / 1.8, 0, 1)) : 1;
  const was = q.l[Math.max(0, i - 1)], z = was.g.position.z + (c.g.position.z - was.g.position.z) * ease(clamp(k / 0.22, 0, 1)); q.g.position.set(0, (rise - 1) * (top + 4), z); q.cat.position.x = c.g.position.x * ease(clamp((k - 0.05) / 0.3, 0, 1));
  const low2 = ease(clamp((k - 0.34) / 0.36, 0, 1)), high = top - 1.9 - c.h, y = q.t < 0 ? high : high + (c.y - high) * low2, up = q.t > end ? 1 : ease(clamp((k - 0.76) / 0.22, 0, 1)), hook = (q.t > end ? high : y + (high - y) * up) + c.h + 0.08;
  q.l.forEach((x, j) => { x.g.visible = j < i || q.t > end || (j === i && q.t > -0.4 && k > 0.02); x.air = j < i || q.t > end ? 0 : 1; }); if (c.air) { c.g.position.y = y; c.sway = Math.sin(q.t * 2.6) * 0.05 * (1 - low2); c.g.rotation.x = c.sway; if (k > 0.71) { c.air = 0; c.g.rotation.x = 0; } }
  q.bar.position.y = hook; q.rope.position.y = (hook + top) / 2; q.rope.scale.y = Math.max(0.05, top - hook);
  if (q.t > end + 1.8) { q.l.forEach((x) => { x.air = 0; x.g.visible = true; x.g.position.y = x.y; x.g.rotation.x = 0; }); toss(q.g); o.hoist = null; o.stale = true; } return true;
}

// ---------- Laufende Sicherung: Ein Frachter mit Datenträgern an Deck fährt zum Speicher.
export function createFreighter(scene) {
  const g = new T.Group(), st = new T.Group(); st.add(new T.Mesh(hullGeo(6.4, 1.7, 0.95, 1.5), HULL)); const s2 = new T.Mesh(hullGeo(6.43, 1.73, 0.1, 1.5), RAFT); s2.position.y = -0.34; st.add(s2); const dk = new T.Mesh(hullGeo(6.25, 1.55, 0.04, 1.45), DECK); dk.position.y = 0.04; st.add(dk);
  st.add(box(1.4, 0.8, 0.9, WHITE, 0, 0.42, -2.5), box(1.55, 0.4, 0.62, WHITE, 0, 1.02, -2.45), box(1.45, 0.16, 0.03, WIN, 0, 1.06, -2.13, 0), cyl(0.13, 0.16, 0.6, RUST, 0, 1.45, -2.75, 14), cyl(0.02, 0.03, 0.8, pale, 0.45, 1.55, -2.4, 6)); for (let i = 0; i < 3; i++) st.add(cyl(0.52, 0.52, 0.62, pale, 0, 0.38, -1.15 + i * 1.32, 28), cyl(0.54, 0.54, 0.06, mid, 0, 0.2, -1.15 + i * 1.32, 28), cyl(0.54, 0.54, 0.06, mid, 0, 0.55, -1.15 + i * 1.32, 28), cyl(0.2, 0.2, 0.05, BLUE, 0, 0.71, -1.15 + i * 1.32, 20)); g.add(bake(st));
  const wg = new T.PlaneGeometry(4.4, 11); wg.rotateX(-Math.PI / 2); wg.translate(0, 0.06, -5.4); const wake = new T.Mesh(wg, shader({ transparent: true, depthWrite: false, uniforms: { a: { value: 1 } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec2 v; uniform float a; void main(){ float d=v.y,x=abs(v.x-.5)*2.0,w=.2+d*.72; float q=(smoothstep(.13,.0,abs(x-w))*.7+smoothstep(w*.7,.0,x)*.4)*pow(1.0-d,1.5)*smoothstep(0.0,.05,d); gl_FragColor=vec4(.72,.86,.9,q*.7*a); }' })); wake.renderOrder = 2; g.add(wake); g.visible = false; scene.add(g);
  return { g, put(x, y, z, ry, k, tilt = 0) { g.visible = k > 0.02; g.position.set(x, y, z); g.rotation.set(tilt, ry, 0, 'YXZ'); g.scale.setScalar(Math.max(0.02, k)); wake.material.uniforms.a.value = k; } };
}

// ---------- Datenverkehr als Boote. bytes je Sekunde: ab 10 KB ein Boot, je Zehnfaches kommen zwei dazu.
export const boatsFor = (b) => (b >= 1e4 ? Math.min(9, 1 + Math.floor(Math.log10(b / 1e4) * 2)) : 0), flowOf = (n) => (!n ? [0, 0] : n.sum != null ? [n.sum / 2, n.sum / 2] : [n.rx || 0, n.tx || 0]);
export function createBoats(scene, max = 90) {
  const s = new T.Shape(); s.moveTo(-0.24, -0.62); s.lineTo(0.24, -0.62); s.quadraticCurveTo(0.3, 0.2, 0, 0.78); s.quadraticCurveTo(-0.3, 0.2, -0.24, -0.62); const hull = new T.ExtrudeGeometry(s, { depth: 0.26, bevelEnabled: false }); hull.rotateX(Math.PI / 2); hull.translate(0, 0.14, 0); const parts = [hull, new T.BoxGeometry(0.3, 0.24, 0.42).translate(0, 0.24, -0.16), new T.BoxGeometry(0.31, 0.09, 0.05).translate(0, 0.27, 0.06), new T.BoxGeometry(0.04, 0.3, 0.04).translate(0, 0.48, -0.22)], cols = ['#e4e9e6', '#c9d2d2', '#1d3037', '#8f9da3'].map((c) => new T.Color(c));
  const geo = T.mergeGeometries(parts.map((p, i) => { const q = p.index ? p.toNonIndexed() : p, n = q.attributes.position.count, c = new Float32Array(n * 3); for (let k = 0; k < n; k++) cols[i].toArray(c, k * 3); q.setAttribute('color', new T.BufferAttribute(c, 3)); return q; })), im = new T.InstancedMesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), max);
  // Heckwelle: ein Keil, der nach hinten ausläuft. Lampe: heller Punkt in der Farbe der Richtung.
  const wg = new T.PlaneGeometry(1.5, 3.6); wg.rotateX(-Math.PI / 2); wg.translate(0, 0.03, -2.1); const wk = new T.InstancedMesh(wg, shader({ transparent: true, depthWrite: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec2 v; void main(){ float d=v.y,x=abs(v.x-.5)*2.0,w=.18+d*.75; float a=(smoothstep(.16,.0,abs(x-w))*.8+smoothstep(w,.0,x)*.35)*pow(1.0-d,1.4)*smoothstep(0.0,.04,d); gl_FragColor=vec4(.72,.86,.9,a*.75); }' }), max); wk.renderOrder = 2;
  const lm = new T.InstancedMesh(new T.SphereGeometry(0.085, 8, 6).translate(0, 0.66, -0.22), new T.MeshBasicMaterial(), max), q = new T.Object3D(), IN = new T.Color('#4fd3e4'), OUT = new T.Color('#dfe6a4'); let n = 0; for (const m of [im, wk, lm]) { m.frustumCulled = false; m.count = 0; scene.add(m); }
  return { begin() { n = 0; }, add(x, y, z, ry, k, out, tilt = 0) { if (n >= max || k < 0.02) return; q.position.set(x, y, z); q.rotation.set(tilt, ry, 0, 'YXZ'); q.scale.setScalar(k * 1.15); q.updateMatrix(); im.setMatrixAt(n, q.matrix); wk.setMatrixAt(n, q.matrix); lm.setMatrixAt(n, q.matrix); lm.setColorAt(n, out ? OUT : IN); n++; }, end() { for (const m of [im, wk, lm]) { m.count = n; m.instanceMatrix.needsUpdate = true; } if (lm.instanceColor) lm.instanceColor.needsUpdate = true; }, get count() { return n; } };
}

export function createScene(canvas, opt) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const R = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.25;
  const scene = new T.Scene(), fogC = new T.Color('#0d222c'); scene.background = fogC; scene.fog = new T.FogExp2(fogC, 0.012);
  const cam = new T.PerspectiveCamera(32, 1, 0.3, 420);
  const hemi = new T.HemisphereLight('#9fc6d2', '#0a1418', 1.5); scene.add(hemi);
  const key = new T.DirectionalLight('#cfe6ec', 2.6); key.position.set(-9, 12, -4); scene.add(key); const fill = new T.DirectionalLight('#6fb0bd', 1.3); fill.position.set(10, 6, 12); scene.add(fill);
  const glow = new T.PointLight('#ff7a2a', 0, 16, 1.5), inside = new T.PointLight('#9feef6', 0, 5, 1.6); scene.add(glow, inside);
  const uS = Array.from({ length: MAX }, () => new T.Vector4()), uD = Array.from({ length: MAX }, () => new T.Vector4()), sea = makeSea(uS, uD, fogC), STREAM = [Math.sin(TURN.docker), Math.cos(TURN.docker)];
  const air = atmosphere(scene, sea, fogC, [hemi, key, fill]), water = seaMesh(sea, 450), flat = new T.PlaneGeometry(900, 900), wavy = water.geometry; scene.add(water); let off = 0, sail = 0, boatsOn = false, routes = []; const boats = createBoats(scene);

  const world = createWorld(scene, sea), moved = createTracker(), ferries = [], rides = []; let mood = {}, trip = null; const port = createHarbour(scene, AZ); let dock = null;
  const items = new Map(); let lines = [], list = [];
  const HOME = { az: AZ, el: 0.52, r: 60, x: 0, y: 0, z: 0 }, view = { ...HOME }, goal = { ...HOME }; let framed, fly = null, loc = { h: '', u: '' }, w = 2, h = 2, narrow = false;
  // Die Weltkugel steht weit hinter der Flotte über dem Wasser. Sie entsteht erst beim ersten Besuch.
  const GX = -Math.sin(AZ) * 190, GZ = -Math.cos(AZ) * 190, GLOBE = { az: AZ, el: 0.09, r: 34, x: GX, y: 6.6, z: GZ }; let ball = null, net = false, turn = -0.95;
  // Abstand so, dass die Kugel samt Ring zwischen die Karten links und rechts passt
  const fitBall = () => { GLOBE.r = narrow || w < 1000 ? 34 : clamp(25.7 * h / Math.max(200, w - 48 - 2 * clamp(w * 0.26, 290, 380)), 32, 58); };
  const taken = () => new Set([...items.values()].map((o) => o.slot));
  function frameAll() {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9; items.forEach((o) => { if (o.out) return; const u = o.x * rx[0] + o.z * rx[1], v = o.x * fx[0] + o.z * fx[1], q = Math.max(o.hx, Math.abs(Math.sin(o.rot - AZ)) * o.hz + Math.abs(Math.cos(o.rot - AZ)) * o.hx); a = Math.min(a, u - q); b = Math.max(b, u + q); c = Math.min(c, v); d = Math.max(d, v); }); if (a > b) { a = b = c = d = 0; }
    const u = (a + b) / 2, v = (c + d) / 2 + 1; HOME.x = u * rx[0] + v * fx[0]; HOME.z = u * rx[1] + v * fx[1]; HOME.y = 1; HOME.r = clamp(Math.max((b - a + 9) / (0.573 * clamp(w / h, 1.15, 2)), (d - c) * 1.05 + 30), 40, 190);
    // Genau einpassen: Alle Hosts samt Namen sollen zwischen Kopfzeile, Karten und Leiste liegen.
    const f = opt.free?.(), l = [...items.values()].filter((o) => !o.out); framed = opt.tight?.(); if (!f || !l.length || w < 50 || f.r - f.l < 80 || f.b - f.t < 80) return; const eye = new T.PerspectiveCamera(cam.fov, w / h, 0.3, 700), dx = opt.side?.() || 0, dy = opt.lift?.() || 0, p = new T.Vector3(), P = l.flatMap((o) => [...corners(o).map(([x, z]) => [x, -0.6, z]), [o.x + (o.tz || 0) * Math.sin(o.rot), o.tag + 1, o.z + (o.tz || 0) * Math.cos(o.rot)]]).concat(port.frame());
    for (let i = 0; i < 14; i++) { eye.position.copy(camAt(HOME)); eye.lookAt(HOME.x, HOME.y, HOME.z); eye.updateMatrixWorld(); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const q of P) { p.set(...q).project(eye); const x = (p.x + 1) / 2 * w - dx, y = (1 - p.y) / 2 * h - dy; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } const k = 2 * Math.tan(cam.fov * Math.PI / 360) * eye.position.distanceTo(p.set(HOME.x, HOME.y, HOME.z)) / h, mx = ((x0 + x1) - (f.l + f.r)) / 2 * k * 0.8, my = ((y0 + y1) - (f.t + f.b)) / 2 * k / Math.sin(HOME.el) * 0.8; HOME.x += mx * rx[0] + my * fx[0]; HOME.z += mx * rx[1] + my * fx[1]; HOME.r = clamp(HOME.r * Math.max((x1 - x0) / (f.r - f.l), (y1 - y0) / (f.b - f.t)) ** 0.8, 42, 190); }
  }
  // Wer schon liegt, bleibt liegen. Neue Hosts und solche, die zu groß geworden sind, suchen sich freies Wasser.
  function settle() {
    const all = [...items.values()].filter((o) => !o.out), foot = (o) => Object.assign(footOf(o, o.h.type, o.x, o.z, o.rot), { o }), put = [], go = []; all.filter((o) => o.set).sort((a, b) => b.hx * b.hz - a.hx * a.hz).forEach((o) => { const f = foot(o); (put.every((q) => gapOf(f, q) >= 3) ? put : go).push(f); });
    spread([...go, ...all.filter((o) => !o.set).map(foot)], put).forEach((f) => { f.o.x = f.x; f.o.z = f.z; f.o.g.position.set(f.x, f.o.y, f.z); }); all.forEach((o) => { o.set = true; });
  }
  // Der Hafen liegt hinter der Flotte: so nah, wie die Hosts davor es zulassen, und mittig zu ihr.
  function berth() {
    if (!port.on) return; const l = [...items.values()].filter((o) => !o.out), uv = (x, z) => [x * rx[0] + z * rx[1], x * fx[0] + z * fx[1]], P = l.flatMap((o) => corners(footOf(o, o.h.type, o.x, o.z, o.rot)).map(([x, z]) => uv(x, z))); const us = P.map((p) => p[0]), u = P.length ? (Math.min(...us) + Math.max(...us)) / 2 : 0, v = Math.min(8, ...P.filter((p) => Math.abs(p[0] - u) < port.wide + 3).map((p) => p[1])) - 14;
    port.place(u * rx[0] + v * fx[0], u * rx[1] + v * fx[1]);
  }
  /** Stand von Patchhaven, null ohne Hafen */
  function setPort(d) { const moved = port.set(d); items.forEach((o) => { o.quay = d ? d.at.get(o.h.id) || {} : null; }); if (!d && dock !== null) { dock = null; go(HOME, 1.4); } if (moved) { berth(); frameAll(); if (dock === null && !loc.h && !trip && !run && !net) go(HOME, 1.6); } wake(); }
  openUp.units = (n) => items.get(n)?.h.units;
  function setHosts(hs, spawn, quiet) {
    const trek = moved(hs, quiet || still.matches);
    const keep = new Set(hs.map((x) => x.id)); items.forEach((o, id) => { if (!keep.has(id) && !o.out) { o.out = 0.001; if (still.matches) { toss(o.g); items.delete(id); } } });
    hs.slice(0, 20).forEach((x, i) => {
      const sig = JSON.stringify([x.type, x.kind, (x.units || []).map((u) => [u.n, u.k])]); let o = items.get(x.id); if (o && o.sig === sig && !o.out) { o.h = x; o.units.forEach((q, j) => { q.u = x.units[j]; }); return; }
      const old = o ? o.slot : -1, was = o && !o.out ? [o.x, o.z] : null, had = o && !o.out && o.h.type === x.type && o.h.online !== false && o.units.length ? new Set(o.units.map((c) => c.u.n)) : null; if (o) { toss(o.g); items.delete(x.id); }
      o = build(x); const t = taken(); o.slot = old >= 0 && !t.has(old) ? old : x.slot != null && !t.has(x.slot) ? x.slot : SLOT.findIndex((_, k) => !t.has(k)); o.h = x; o.sig = sig; const [u, v] = SLOT[o.slot]; o.x = u * rx[0] + v * fx[0]; o.z = u * rx[1] + v * fx[1]; o.set = !!was; if (was) [o.x, o.z] = was; o.rot = TURN[x.type] ?? 0; o.sp = spawn === x.id && !still.matches ? 0 : 1; o.ph = i * 1.7;
      o.g.rotation.y = o.rot; o.g.position.set(o.x, o.y, o.z); o.g.visible = o.sp > 0; scene.add(o.g); items.set(x.id, o); if (!run && !net && !quiet && !trek.has(x.id)) arrivals(o, had);
    });
    settle(); berth(); if (port.on) items.forEach((o) => { o.quay = port.data.at.get(o.h.id) || {}; });
    if (!run && !net) trek.forEach((l, id) => { const o = items.get(id), from = items.get(l[0].from); if (!o || !from || from.out) return; const d = Math.hypot(o.x - from.x, o.z - from.z), dur = 6 + d * 0.17; if (expect(o, l, dur)) rides.push({ o, from, t: 0, dur }); });
    list = hs.map((x) => x.id).filter((id) => items.has(id)); frameAll(); cables(); if (trip) trip.old = true; else if (!loc.h && dock === null && !run && !net) go(HOME, 1.6); wake();
  }
  // Neue Messwerte übernehmen, ohne die Kamera zu bewegen
  function refresh(hs) { hs.forEach((x) => { const o = items.get(x.id); if (o && !o.out) { o.h = x; o.units.forEach((q) => { q.u = (x.units || []).find((u) => u.n === q.u.n) || q.u; }); } }); if (needSig(hs) !== needK) cables(); wake(); }
  let needK = ''; const needSig = (hs) => JSON.stringify(hs.map((x) => (x.needs || []).map((n) => n.id))), freight = [];
  // Leuchtende Verbindungen auf dem Wasser
  function cables() {
    lines.forEach((l) => { l.o.geometry.dispose(); l.o.material.dispose(); l.o.removeFromParent(); }); lines = []; needK = needSig([...items.values()].filter((o) => !o.out).map((o) => o.h)); const hub = [...items.values()].filter((o) => o.h.type === 'network' && !o.out).sort((a, b) => (a.h.kind === 'router') - (b.h.kind === 'router'))[0];
    routes = []; const add = (a, b, kind) => { const p = new T.Vector3(a.x, -0.84, a.z), q = new T.Vector3(b.x, -0.84, b.z), m = p.clone().add(q).multiplyScalar(0.5); const bow = kind === 'need' ? -0.17 : 0.12; m.x += (q.z - p.z) * bow; m.z -= (q.x - p.x) * bow; m.y = -0.84; const curve = new T.QuadraticBezierCurve3(p, m, q); if (kind !== 'mount' && kind !== 'need' && !routes.some((r) => r.o === b)) routes.push({ o: b, a, curve, len: curve.getLength() }); const g = new T.TubeGeometry(curve, 48, 0.055, 5), mt = shader({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { tl: { value: 0 }, t: sea.uniforms.t, uAmp: sea.uniforms.uAmp, uOff: sea.uniforms.uOff, uC0: sea.uniforms.uC0, c: { value: new T.Color(kind === 'net' ? '#2fb7cc' : kind === 'need' ? '#a98ff0' : '#c9cf86') }, L: { value: p.distanceTo(q) }, a: { value: 1 } }, vertexShader: 'varying float k;' + SWELL + 'void main(){ k=uv.x; vec3 q=position; q.y+=swell(q.xz)+.05*uAmp; gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.0); }', fragmentShader: 'varying float k; uniform float tl,L,a; uniform vec3 c; void main(){ float f=fract(k*L*.16-tl*.55); float p=smoothstep(.80,.985,f)*step(f,.99); gl_FragColor=vec4(c*(.42+p*3.0),a*(.5+p*.5)); }' }); const o = new T.Mesh(g, mt); o.renderOrder = 1; scene.add(o); lines.push({ o, a, b, kind, base: mt.uniforms.c.value.clone() }); };
    items.forEach((o) => { if (o.out) return; if (hub && o !== hub) add(hub, o, 'net'); const p = o.h.on && items.get(o.h.on); if (p && !p.out) add(p, o, 'on'); const s = o.h.mount && items.get(o.h.mount); if (s && !s.out) add(s, o, 'mount'); (o.h.needs || []).forEach((n) => { const z = items.get(n.id); if (z && !z.out && z !== o && n.id !== o.h.on) add(z, o, 'need'); }); });
    // Hosts ohne Leitung bekommen ihre Boote vom offenen Meer.
    items.forEach((o) => { if (o.out || o === hub || routes.some((r) => r.o === o)) return; const p = new T.Vector3(o.x - 34, 0, o.z - 30), q = new T.Vector3(o.x, 0, o.z), curve = new T.QuadraticBezierCurve3(p, new T.Vector3(o.x - 6, 0, o.z - 24), q); routes.push({ o, a: null, curve, len: curve.getLength() }); });
  }

  // Boote fahren auf den Leitungen, rechts der Mitte: eingehend zum Host, ausgehend zurück.
  const bp = new T.Vector3(), bt = new T.Vector3(), edge = (o) => (o ? Math.max(o.hx, o.hz * 0.8) + (o.h.type === 'docker' && o.fx?.dock ? 2.2 : 1.2) : 0);
  // Weg übers Wasser: von mehreren Bögen der, der den übrigen Hosts am besten ausweicht und nicht unter der unteren Leiste verschwindet
  function lane(p, q, from, to) {
    const d = p.distanceTo(q), nx = (q.z - p.z) / d, nz = -(q.x - p.x) / d, fwd = (x, z) => x * Math.sin(AZ) + z * Math.cos(AZ), l = [...items.values()], rim = Math.max(...l.map((o) => fwd(o.x, o.z))) + 2; let top = -1e9, best;
    for (const s of [0.2, -0.2, 0.45, -0.45, 0.8, -0.8, 1.2, -1.2]) { const c = new T.QuadraticBezierCurve3(p, p.clone().add(q).multiplyScalar(0.5).add(new T.Vector3(nx * d * s, 0, nz * d * s)), q); let m = 3; for (let i = 1; i < 24; i++) { c.getPoint(i / 24, bp); for (const o of l) if (o !== to && o !== from) m = Math.min(m, Math.hypot(bp.x - o.x, bp.z - o.z) - edge(o) - 1.5); m = Math.min(m, 3 - Math.max(0, fwd(bp.x, bp.z) - rim) * 1.5); } m -= Math.abs(s) * 1.5; if (m > top) { top = m; best = c; } } return best;
  }
  function haul(low) {
    let n = 0; const l = still.matches || loc.u || net ? [] : [...items.values()].filter((o) => o.h.saving !== undefined && !o.out && o.sp >= 1).slice(0, 4);
    for (const o of l) {
      const to = items.get(o.h.saving), f = freight[n] || (freight[n] = createFreighter(scene)), key = o.h.id + '>' + (to?.h.id || '') + items.size + !!o.fx?.dock; if (f.key !== key || !f.c) { f.key = key; f.k = 0; const p = new T.Vector3(o.x, 0, o.z), q = to && to !== o && !to.out ? new T.Vector3(to.x, 0, to.z) : new T.Vector3(o.x + rx[0] * 46 + fx[0] * 8, 0, o.z + rx[1] * 46 + fx[1] * 8); f.c = lane(p, q, o, to); f.len = f.c.getLength(); f.a = Math.min(0.42, (edge(o) + 2.4) / f.len); f.b = 1 - (to ? Math.min(0.42, (edge(to) + 2.4) / f.len) : 0); }
      f.k = (f.k + (sail - (f.at ?? sail)) * 1.9 / (f.len * (f.b - f.a))) % 1; f.at = sail; const u = f.a + (f.b - f.a) * f.k; f.c.getPoint(u, bp); f.c.getTangent(u, bt); const hid = Math.max(o.dip || 0, to?.dip || 0) > 0.3; f.put(bp.x, -0.62 + (low ? 0 : swell(sea.uniforms, bp.x, bp.z)), bp.z, Math.atan2(bt.x, bt.z), hid ? 0 : Math.min(1, f.k * 7, (1 - f.k) * 7), low ? 0 : Math.sin(sail * 1.3) * 0.02); n++;
    } for (let i = n; i < freight.length; i++) { freight[i].g.visible = false; freight[i].at = undefined; }
  }
  // Umzug: Der Prahm fährt vom alten zum neuen Host, dort wartet schon der Kran.
  function ferry(dt) {
    for (let i = rides.length - 1; i >= 0; i--) { const r = rides[i]; r.t += dt; if (r.t > r.dur + 2.5 || r.o.out || r.from.out) rides.splice(i, 1); } rides.slice(0, 3).forEach((r, i) => { const f = ferries[i] || (ferries[i] = createFerry(scene, hullGeo)); if (!r.c) { const p = new T.Vector3(r.from.x, 0, r.from.z), q = new T.Vector3(r.o.x, 0, r.o.z), d = p.distanceTo(q); r.c = lane(p, q, r.from, r.o); r.a = Math.min(0.4, (edge(r.from) + 1.6) / d); r.b = 1 - Math.min(0.4, (edge(r.o) + 1.6) / d); }
      const k = clamp(r.t / r.dur, 0, 1), u = r.a + (r.b - r.a) * (k < 0.12 ? k * k / 0.24 / 0.94 : k > 0.88 ? 1 - (1 - k) ** 2 / 0.24 / 0.94 : (k - 0.06) / 0.88 * 0.99 + 0.005); r.c.getPoint(clamp(u, r.a, r.b), bp); r.c.getTangent(clamp(u, 0, 1), bt); f.put(bp.x, -0.66 + swell(sea.uniforms, bp.x, bp.z), bp.z, Math.atan2(bt.x, bt.z), net ? 0 : Math.min(1, r.t * 1.6, (r.dur + 2.4 - r.t) * 0.9)); });
    for (let i = Math.min(3, rides.length); i < ferries.length; i++) ferries[i].g.visible = false;
  }
  function traffic(low) {
    boats.begin(); if (boatsOn && !still.matches && !loc.u) { const cut = low ? 0.4 : 1; for (const r of routes) { if (r.o.out || r.o.sp < 1 || r.o.dip > 0.3 || r.a?.dip > 0.3 || r.o.h.online === false) continue; const [rx, tx] = flowOf(r.o.h.net), a = edge(r.a) / r.len, b = 1 - edge(r.o) / r.len; if (b - a < 0.1) continue;
      [[rx, 0], [tx, 1]].forEach(([v, back]) => { const n = Math.ceil(boatsFor(v) * cut), span = (b - a) * r.len; for (let i = 0; i < n; i++) { const k = ((sail * 1.7 / span + i / n + r.o.ph * 0.13 + back * 0.5 / n) % 1 + 1) % 1, u = a + (b - a) * (back ? 1 - k : k); r.curve.getPoint(u, bp); r.curve.getTangent(u, bt); const s = back ? -1 : 1, dx = bt.x * s, dz = bt.z * s, x = bp.x - dz * 0.62, z = bp.z + dx * 0.62; boats.add(x, -0.86 + swell(sea.uniforms, x, z), z, Math.atan2(dx, dz), Math.min(1, k * 9, (1 - k) * 9), !!back, Math.sin(sail * 2 + i) * 0.04); } }); } } boats.end();
  }

  const probes = [0, 1].map((i) => {
    const g = new T.Group(); g.add(new T.Mesh(new T.SphereGeometry(0.2, 20, 14), pale)); const eye = new T.Mesh(new T.SphereGeometry(0.09, 14, 10), new T.MeshBasicMaterial({ color: '#bdf4fa' })); eye.position.y = -0.16; g.add(eye);
    const r1 = new T.Mesh(new T.TorusGeometry(0.34, 0.022, 8, 44), mid), r2 = new T.Mesh(new T.TorusGeometry(0.27, 0.012, 6, 40), pale); r1.rotation.x = r2.rotation.x = Math.PI / 2; g.add(r1, r2); g.scale.setScalar(1.7);
    const cg = new T.ConeGeometry(3, 1, 4, 1, true); cg.translate(0, -0.5, 0); cg.rotateY(Math.PI / 4); cg.rotateX(-Math.PI / 2);
    const cone = new T.Mesh(cg, shader({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { a: { value: 0.1 } }, vertexShader: 'varying float k; void main(){ k=clamp(position.z,0.0,1.0); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float k; uniform float a; void main(){ gl_FragColor=vec4(.45,.85,.92,a*(1.0-k*.75)); }' }));
    scene.add(g, cone); return { g, r2, cone, tgt: new T.Vector3(), aim: new T.Vector3(i ? 9 : -9, 0, 0) };
  });
  // DNS-Anfragen, die über das Wasser zur Pi-hole-Boje laufen. Werbung prallt an der Kuppel ab.
  const DN = 110, dns = new T.InstancedMesh(new T.BoxGeometry(0.055, 0.055, 0.2), new T.MeshBasicMaterial(), DN), dome = new T.Mesh(new T.SphereGeometry(2.5, 32, 14, 0, 6.2832, 0, 1.5708), new T.MeshBasicMaterial({ color: '#2fc4da', wireframe: true, transparent: true, opacity: 0.09, blending: T.AdditiveBlending, depthWrite: false })), dq = new T.Object3D(), dc = new T.Color(); dns.frustumCulled = false; dns.visible = dome.visible = false; scene.add(dns, dome);
  const waves = [0, 1, 2, 3].map(() => { const m = new T.Mesh(new T.TorusGeometry(1, 0.012, 6, 64), new T.MeshBasicMaterial({ color: '#4fd3e4', transparent: true, blending: T.AdditiveBlending, depthWrite: false })); m.rotation.x = Math.PI / 2; m.visible = false; scene.add(m); return m; });
  function extras() {
    const o = items.get(loc.h), pi = !!o && o.h.kind === 'pi', net = !!o && o.h.type === 'network'; dns.visible = dome.visible = pi;
    if (pi) { dome.position.set(o.x, 0, o.z); for (let i = 0; i < DN; i++) { const a = i * 2.399, k = (time * (0.12 + (i % 7) * 0.012) + i * 0.137) % 1, bad = i % 6 === 0 && !(opt.unfiltered && opt.unfiltered()); let r, y; if (bad) { r = k < 0.55 ? 8 - k * 10 : 2.5 + (k - 0.55) * 7; y = k < 0.55 ? 0.7 : 0.7 + Math.sin((k - 0.55) * 7) * 1.1; } else { r = 8 * (1 - k) + 0.3; y = 0.55 + Math.sin(k * 3.14) * 0.9; } dq.position.set(o.x + Math.cos(a) * r, y, o.z + Math.sin(a) * r); dq.lookAt(o.x, y, o.z); dq.updateMatrix(); dns.setMatrixAt(i, dq.matrix); dns.setColorAt(i, dc.set(bad ? '#ff5a30' : '#6fe0ec')); } dns.instanceMatrix.needsUpdate = true; dns.instanceColor.needsUpdate = true; }
    waves.forEach((m, i) => { m.visible = net; if (net) { const k = (time * 0.22 + i / 4) % 1; m.position.set(o.x, o.h.kind === 'router' ? 4.2 : 5, o.z); m.scale.setScalar(1 + k * 8); m.material.opacity = (1 - k) * 0.55; } });
  }
  const beam = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ color: '#2fd0e6', transparent: true, opacity: 0.09, blending: T.AdditiveBlending, depthWrite: false })); beam.visible = false; beam.renderOrder = 2; scene.add(beam);

  // Nachbearbeitung in einem Zug: Szene geglättet zeichnen, Leuchten in halber Größe rechnen, beides beim Ausgeben zusammenfügen.
  const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4, resolveDepthBuffer: false }), bloom = new T.UnrealBloomPass(new T.Vector2(4, 4), 0.5, 0.55, 0.68), quad = bloom._fsQuad;
  const out = finalPass(rt.texture, bloom.renderTargetsHorizontal[0].texture);
  const DX = new T.Vector2(1, 0), DY = new T.Vector2(0, 1), pass = (m, to) => { quad.material = m; R.setRenderTarget(to); quad.render(R); };
  function post() {
    R.setRenderTarget(rt); R.render(scene, cam); bloom.highPassUniforms.tDiffuse.value = rt.texture; bloom.highPassUniforms.luminosityThreshold.value = bloom.threshold; pass(bloom.materialHighPassFilter, bloom.renderTargetBright); let from = bloom.renderTargetBright;
    bloom.separableBlurMaterials.forEach((m, i) => { const u = m.uniforms, x = bloom.renderTargetsHorizontal[i], y = bloom.renderTargetsVertical[i]; u.colorTexture.value = from.texture; u.direction.value = DX; pass(m, x); u.colorTexture.value = x.texture; u.direction.value = DY; pass(m, y); from = y; });
    const c = bloom.compositeMaterial.uniforms; c.bloomStrength.value = bloom.strength; c.bloomRadius.value = bloom.radius; pass(bloom.compositeMaterial, bloom.renderTargetsHorizontal[0]); pass(out, null);
  }
  const gx = R.getContext(), gpu = String(gx.getParameter(gx.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || gx.RENDERER)), soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);
  let level = '', auto = true, q = null, dpr = 1, xray = false, run = null, slow = 0, seen = 0, last = 0, side = 0, lift = 0, force = true, mov = false, busy = 0;
  function use(l) { level = l; q = QUAL[l]; slow = seen = 0; sea.uniforms.uOc.value = q.oc; if (q.aa && rt.samples !== q.aa) { rt.samples = q.aa; rt.dispose(); } size(); wake(); }
  function setQuality(l) { auto = !QUAL[l]; use(auto ? (soft && !still.matches ? 'minimal' : narrow ? 'mittel' : 'hoch') : l); }
  function size() { const b = canvas.parentElement.getBoundingClientRect(); w = Math.max(2, b.width); h = Math.max(2, b.height); narrow = w < 900; force = true; dpr = Math.min(1.75, devicePixelRatio || 1, Math.sqrt(q.px / (w * h))); R.setPixelRatio(dpr); R.setSize(w, h, false); if (q.aa) { const x = Math.floor(w * dpr), y = Math.floor(h * dpr); rt.setSize(x, y); bloom.setSize(x, y); } ball?.size(Math.floor(h * dpr)); fitBall(); if (net && !fly) goal.r = GLOBE.r; cam.aspect = w / h; if (items.size) { frameAll(); if (!loc.h && !fly && !net) Object.assign(goal, HOME); } }
  new ResizeObserver(() => { size(); wake(); }).observe(canvas.parentElement);

  const v = new T.Vector3();
  function project(id, un, flag) {
    const o = items.get(id), spot = flag && o && (flag === 'restart' ? o.blue : o.badge)?.userData.spot; if (flag && !spot) return { x: -999, y: -999 }; if (spot) { spot.getWorldPosition(v); v.y += 0.9; } else if (id === PORT && port.on) v.set(...port.label(un)); else if (!o) return { x: -999, y: -999 }; else if (un) { const c = o.units.find((q) => q.u.n === un); if (!c) return { x: -999, y: -999 }; v.set(0, c.h + 0.12, 0).applyMatrix4(c.g.matrixWorld); } else v.set(o.tx || 0, o.tag, o.tz).applyMatrix4(o.g.matrixWorld);
    v.project(cam); return v.z < 1 ? { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h } : { x: -999, y: -999 };
  }
  // Kamerafahrt mit weichem Anfang und Ende
  function go(to, dur) { const g = { ...to }; g.az = view.az + Math.atan2(Math.sin(g.az - view.az), Math.cos(g.az - view.az)); Object.assign(goal, g); if (still.matches) { Object.assign(view, g); fly = null; } else { const d = Math.hypot(view.x - g.x, view.z - g.z); fly = { t: 0, dur, from: { ...view }, up: Math.min(16, d * 0.3) }; } wake(); }
  const wpos = (o, x, y, z) => { const c = Math.cos(o.rot), s = Math.sin(o.rot); return { x: o.x + x * c + z * s, y: o.y + y, z: o.z - x * s + z * c }; };
  // Rundflug: Die Kamera zieht in einem Bogen an den Hosts vorbei und endet dort, wo sie sonst steht.
  const camAt = (g) => { const tight = cam.aspect < 1.15 ? Math.min(2.1, 1.3 / cam.aspect) : 1, r = g.r * tight; return new T.Vector3(g.x + Math.sin(g.az) * Math.cos(g.el) * r, g.y + Math.sin(g.el) * r, g.z + Math.cos(g.az) * Math.cos(g.el) * r); };
  // Mit loop ist der Weg ein geschlossener Ring: Die Runde geht ohne Ruck in die nächste über, bis jemand stoppt.
  function tour(on, loop = false) {
    if (!on) { if (trip) { trip = null; opt.onTour?.(1); go(HOME, 1.6); } return; } if (run || net || still.matches || !items.size) return false; dock = null; loc = { h: '', u: '' }; hov = { h: '', u: '' }; fly = null;
    const rank = { docker: 0, proxmox: 1, storage: 2 }, l = [...items.values()].filter((o) => !o.out).sort((a, b) => (rank[a.h.type] ?? 3) - (rank[b.h.type] ?? 3)).slice(0, 7), P = [], L = [], ang = (o) => { const a = Math.atan2(o.x - HOME.x, o.z - HOME.z) - AZ; return Math.atan2(Math.sin(a), Math.cos(a)); };
    const top = { ...HOME, az: AZ - 0.9, el: 0.62, r: HOME.r * 1.08 }; P.push(camAt(top)); L.push(new T.Vector3(HOME.x, HOME.y, HOME.z)); l.sort((a, b) => ang(a) - ang(b)).forEach((o, i) => { let dx = o.x - HOME.x, dz = o.z - HOME.z; const d = Math.hypot(dx, dz); if (d < 5) { dx = Math.sin(AZ); dz = Math.cos(AZ); } else { dx /= d; dz /= d; } const r = o.view * 0.62 + 3, s = i % 2 ? 0.35 : -0.35, x = dx * Math.cos(s) - dz * Math.sin(s), z = dx * Math.sin(s) + dz * Math.cos(s); P.push(new T.Vector3(o.x + x * r, o.top + (i % 2 ? 3.4 : 6.2), o.z + z * r)); L.push(new T.Vector3(o.x, o.top * 0.6, o.z)); });
    P.push(camAt({ ...HOME, az: AZ + 0.75, el: 0.34, r: HOME.r * 0.8 }), camAt(HOME)); L.push(new T.Vector3(HOME.x, HOME.y, HOME.z), new T.Vector3(HOME.x, HOME.y, HOME.z)); trip = { t: 0, age: 0, loop, dur: loop ? 3.6 * P.length : 3.6 * (P.length - 1) + 1, p: new T.CatmullRomCurve3(P, loop, 'centripetal'), l: new T.CatmullRomCurve3(L, loop, 'centripetal'), a: new T.Vector3(), b: new T.Vector3() }; const v0 = { ...view }; trip.from = v0; busy = performance.now(); wake(); return true;
  }
  function voyage(dt) {
    trip.t += dt; trip.age += dt; if (trip.loop && trip.t >= trip.dur) { trip.t -= trip.dur; if (trip.old && !tour(true, true)) return tour(false); } const k = clamp(trip.t / trip.dur, 0, 1), e = trip.loop ? k : k * k * (3 - 2 * k) * 0.45 + k * 0.55; trip.p.getPoint(e, trip.a); trip.l.getPoint(e, trip.b); let low = 2.2; for (const o of items.values()) { const s = clamp((edge(o) + 9 - Math.hypot(trip.a.x - o.x, trip.a.z - o.z)) / 7, 0, 1); low = Math.max(low, (o.top + 4.5) * s * s * (3 - 2 * s)); } trip.a.y = Math.max(trip.a.y, low); const d = trip.a.clone().sub(trip.b), r = d.length(), tight = cam.aspect < 1.15 ? Math.min(2.1, 1.3 / cam.aspect) : 1; let az = Math.atan2(d.x, d.z); az = view.az + Math.atan2(Math.sin(az - view.az), Math.cos(az - view.az)); const to = { x: trip.b.x, y: trip.b.y, z: trip.b.z, r: r / tight, el: Math.asin(clamp(d.y / r, -1, 1)), az }, w0 = ease(clamp(trip.age / 1.6, 0, 1)); for (const q in to) view[q] += (to[q] - view[q]) * (w0 >= 1 ? 1 : 1 - Math.exp(-dt * (2 + w0 * 14))); Object.assign(goal, view); opt.onTour?.(k); if (k >= 1) { trip = null; Object.assign(goal, HOME, { az: view.az + Math.atan2(Math.sin(HOME.az - view.az), Math.cos(HOME.az - view.az)) }); }
  }
  // Blick auf die Piers, oder näher an einen Stapel
  function quayside() { const s = dock && port.pos.get(dock), p = port.world(s ? s[0] * 0.85 : 0, 1, s ? 4 : 3), f = w < 1000 ? 1 : 0.55, tight = cam.aspect < 1.15 ? Math.min(2.1, 1.3 / cam.aspect) : 1; return { x: p[0], y: p[1], z: p[2], az: AZ, el: 0.5, r: clamp((s ? 21 : port.wide * 1.55) / (0.573 * (w / h) * f) / tight, 26, 120) }; }
  function visit(hid, un) {
    if (trip) { trip = null; opt.onTour?.(1); }
    if (run) { const r = run; run = null; opt.onProgress(1); if (!r.found) opt.onFound(); } const was = loc; net = false; dock = hid === PORT && port.on ? un || '' : null; if (dock !== null) { loc = { h: '', u: '' }; hov = { h: '', u: '' }; go(quayside(), 2.2); return; } loc = { h: hid || '', u: un || '' }; const o = items.get(hid); if (!o) { loc = { h: '', u: '' }; go(HOME, 1.9); return; }
    const c = un && o.units.find((q) => q.u.n === un); if (c) { c.up = o.top + 1.15 - c.y; const p = wpos(o, c.g.position.x, c.y + c.up + c.h * 0.42, c.g.position.z); go({ ...p, az: o.rot + 1.22, el: 0.3, r: 8.6 }, 1.9); } else { const p = wpos(o, 0, o.top * 0.55, o.mz * 0.6); go({ ...p, az: o.rot + 1.02, el: 0.4, r: o.view }, was.h === hid ? 1.4 : 2.3); }
  }

  // Steht ein anderer Host zwischen Kamera und Ziel, taucht er solange ab.
  function blocks(id, o) {
    if (dock === null && (!loc.h || id === loc.h || !items.get(loc.h))) return false; const r = goal.r * Math.cos(goal.el) * (cam.aspect < 1.15 ? Math.min(2.1, 1.3 / cam.aspect) : 1), dx = Math.sin(goal.az) * r, dz = Math.cos(goal.az) * r, ox = o.x - goal.x, oz = o.z - goal.z, t = (ox * dx + oz * dz) / (r * r);
    if (dock !== null) return t > 0.05 && t < 1.3 && Math.hypot(ox - t * dx, oz - t * dz) < Math.max(o.hx, o.hz) + (dock ? 5 : port.wide * 0.8) && t * Math.sin(goal.el) * r / Math.cos(goal.el) < o.tag + 3;
    return t > 0.12 && t < 1.3 && Math.hypot(ox - t * dx, oz - t * dz) < Math.max(o.hx, o.hz) + 0.8;
  }
  const LEN = 9.8;
  function scan(intro) {
    if (still.matches) { opt.onProgress(1); opt.onFound(); opt.onDone(); return; } if (run && !run.found) opt.onFound(); run = { t: 0, intro, found: false }; net = false; dock = null; loc = { h: '', u: '' };
    if (intro) { const o = items.get(list[0]); if (o) { const p = wpos(o, 0, 1.6, o.mz); Object.assign(view, { ...p, az: o.rot + 0.35, el: 0.16, r: 19 }); } go(HOME, 5.2); fly.up = 0; } else go(HOME, 1.8);
    items.forEach((o) => [...o.units, o.body].forEach((c) => { if (c) { c.cut = c.a = c.f = 0; } })); wake();
  }
  // Zur Weltkugel und zurück. quick springt, wenn die Szene danach ohnehin verdeckt ist.
  function network(on, quick) {
    if (on === net) return; net = on; dock = null; hov = { h: '', u: '' };
    if (on) { if (run) { const r = run; run = null; opt.onProgress(1); if (!r.found) opt.onFound(); opt.onDone(); } if (!ball) { ball = createGlobe(shader); ball.g.position.x = GX; ball.g.position.z = GZ; ball.g.rotation.y = AZ; scene.add(ball.g); ball.size(Math.floor(h * dpr)); } go(GLOBE, 3); return; }
    const l = loc; loc = { h: '', u: '' }; if (quick) { Object.assign(view, HOME); go(HOME, 0.1); } if (l.h) visit(l.h, l.u); else if (!quick) go(HOME, 2.6);
  }
  let raf = 0, T0 = performance.now(), time = 4;
  function frame(now) {
    raf = 0; if (document.hidden) return; const S = still.matches; if (!force && opt.sleep?.()) { last = 0; return; }
    const gap = trip || fly || run || dr || mov || now < busy ? q.act : q.idle; if (!S && !force && now - T0 < gap - 4) { wake(); return; }
    const dt = S ? 0.05 : Math.min(0.1, Math.max(0, now - T0) / 1000); T0 = now; force = mov = false; let li = null; if (!S) time += dt; if (time > 2e4) time = 4; if (off > 4e3) off = 0; let lead = '';
    if (run) { run.t += dt; const n = list.length || 1, per = 5.7 / n; const i = Math.floor((run.t - 0.7) / per); lead = i >= 0 && i < n ? list[i] : ''; run.per = per; opt.onProgress(clamp(run.t / 7, 0, 1), lead); if (!run.found && run.t > 6.8) { run.found = true; opt.onFound(); } if (run.t > LEN) { run = null; opt.onDone(); } }
    if (trip) voyage(dt); else if (fly) { fly.t += dt / fly.dur; const k = ease(Math.min(1, fly.t)); for (const q in view) view[q] = fly.from[q] + (goal[q] - fly.from[q]) * k; view.r += Math.sin(Math.PI * k) * fly.up; if (fly.t >= 1) fly = null; } else { const k = S ? 1 : 1 - Math.exp(-dt * 4); for (const q in view) view[q] += (goal[q] - view[q]) * k; }
    const az = view.az + (S || trip ? 0 : Math.sin(time * 0.17) * 0.02), tight = cam.aspect < 1.15 ? Math.min(2.1, 1.3 / cam.aspect) : 1, rr = view.r * tight; cam.position.set(view.x + Math.sin(az) * Math.cos(view.el) * rr, Math.max(0.2, view.y + Math.sin(view.el) * rr), view.z + Math.cos(az) * Math.cos(view.el) * rr); cam.lookAt(view.x, view.y, view.z);
    // Kommt die Problemkarte dazu oder verschwindet sie, rückt die Flotte passend zurecht.
    if (items.size && !loc.h && dock === null && !trip && !net && !fly && opt.tight && opt.tight() !== framed) { const own = Math.abs(goal.r - HOME.r) < 0.01 && goal.x === HOME.x; frameAll(); if (own) go(HOME, 1.4); }
    const e4 = S ? 1 : 1 - Math.exp(-dt * 3.5); side += ((opt.side && !trip ? opt.side() : 0) - side) * e4; lift += ((opt.lift && !trip ? opt.lift() : 0) - lift) * e4; cam.setViewOffset(w, h, side, lift, w, h); cam.updateMatrixWorld();
    const den = clamp(0.62 / rr, 0.0035, 0.021) * air.update(dt, time, [...items.values()], h, S, level === 'minimal'); scene.fog.density = den; const su = sea.uniforms; su.t.value = time; su.uDen.value = den; su.uK.value = Math.max(0.6, view.r / 29.5); su.uC0.value.set(view.x, view.z);
    // Die Hosts liegen vor Anker, das Wasser strömt in Fahrtrichtung der Schiffe an ihnen vorbei.
    const low = level === 'minimal' || S; off += low ? 0 : dt * 2.2; water.geometry = low ? flat : wavy; su.uAmp.value = low ? 0 : 0.75 * (1 + air.now.wind); su.uFl.value = off; su.uOff.value.set(STREAM[0] * off, STREAM[1] * off); su.uWl.value = 0.42; water.position.x = view.x; water.position.z = view.z;
    // Unterwegs bleibt die Kugel sichtbar, bis die Kamera wieder bei der Flotte ist.
    if (ball) { const d = Math.hypot(view.x - GX, view.z - GZ), k = clamp(1.5 - d / 80, 0, 1); ball.g.visible = net || d < 170; if (!S) turn += dt * 0.035; if (ball.g.visible) ball.places(opt.geo?.()); ball.tick(time, turn, S, opt.open?.(), cam); su.uGl.value = k; su.uGP.value.set(GX + Math.sin(AZ) * 2, GZ + Math.cos(AZ) * 2); }
    const px = h * dpr, light = air.tone.light * (1 - 0.6 * air.now.dark), sn = Math.max((mood.ice || 0) * 0.55, air.now.snow * 0.9), fc = { time, H: px, calm: S, low, light, yard: mood.yard, lights: mood.lights, port: port.on }; SNOW.value += (sn - SNOW.value) * (S ? 1 : 1 - Math.exp(-dt * 0.4)); if (Math.abs(sn - SNOW.value) < 0.004) SNOW.value = sn;
    let n = 0, hotO = null; beam.visible = false;
    if (!S) sail = (sail + dt) % 1e5;
    items.forEach((o, id) => {
      if (o.sp < 1 || o.out) mov = true; if (o.sp < 1) o.sp = Math.min(1, o.sp + dt / 4.2); if (o.out) { o.out += dt / 2.6; if (o.out >= 1) { toss(o.g); items.delete(id); return; } }
      const p = o.out ? 1 - o.out * o.out : 1 - Math.pow(1 - o.sp, 3), far = 1 - p, bk = blocks(id, o) ? 1 : 0; o.dip = S ? bk : (o.dip || 0) + (bk - (o.dip || 0)) * (1 - Math.exp(-dt * 2.4)); o.g.visible = o.dip < 0.97; let px = o.x, pz = o.z, py = o.y - o.dip * 26; if (o.h.type === 'docker') { const s = o.out ? far * 60 : -far * 60; px += Math.sin(o.rot) * s; pz += Math.cos(o.rot) * s; } else py -= far * (o.h.type === 'proxmox' ? 12 : 6);
      o.calm = (o.calm ?? 1) + ((loc.h === id ? (loc.u ? 0.2 : 0.6) : 1) - (o.calm ?? 1)) * (1 - Math.exp(-dt * 2)); if (o.bob && !S && !low) { float(o, su, px, pz, o.rot, o.calm); o.g.position.y += py - o.y; } else { o.g.position.set(px, py + (o.bob && low && !S ? Math.sin(time * 0.9 + o.ph) * 0.07 : 0), pz); o.g.rotation.set(0, o.rot, 0); } o.g.updateMatrixWorld(true);
      if (n < MAX) { uS[n].set(px, pz, o.hx, o.hz); uD[n].set(Math.cos(o.rot), Math.sin(o.rot), o.foam, 0); if (o.h.type !== 'docker' && p < 0.6) uS[n].z = -9; uD[n].w = Math.min(400, (Math.hypot(Math.max(0, uS[n].z), o.hz) + 3.7) ** 2); n++; }
      hostFx(o, dt, fc); const hostHot = opt.hot(id), hi = list.indexOf(id), cells = o.body ? [o.body] : o.units; if (hostHot) hotO = o; let eMax = 0;
      cells.forEach((c, j) => {
        const sel = loc.h === id && c.u && loc.u === c.u.n, isHot = (!run || run.found) && (hostHot || (c.u && opt.hot(id, c.u))), hov2 = hov.h === id && c.u && hov.u === c.u.n && loc.h === id;
        let a = xray ? 1 : 0, f = 0, cut = a ? 1.01 : 0; if (run) { const k = run.t - 0.7 - hi * run.per - Math.min(0.5, j * 0.035); if (k > 0 && run.t < 8.2) { a = 1; cut = 1.01; f = k < 0.75 ? 0.6 : 0.04; } else if (k <= 0) { a = 0; cut = 0; } }
        if (isHot) { a = 1; cut = 1.01; f = (hostHot ? 0.6 : 0.36) + (S ? 0 : Math.sin(time * 2.4 + j) * 0.1); } else if (hov2 && !sel) { a = 0.8; cut = 1.01; f = 0.12; } else if (c.u?.maint && !sel) { a = 0.75; cut = 1.01; f = 0.2; } c.mt = !isHot && !!c.u?.maint; const busy = c.u && c.u.st === 'restart'; if (busy && !isHot) { a = 1; cut = 1.01; f = 0.25 + Math.sin(time * 9) * 0.2; }
        if (sel || c.open > 0.02) { a *= 1 - c.open; }
        const e = S ? 1 : 1 - Math.exp(-dt * 6); c.a += (a - c.a) * e; c.f += (f - c.f) * e; c.cut = cut > c.cut ? Math.min(cut, c.cut + (S ? 2 : dt * 2.6)) : c.a < 0.02 ? 0 : c.cut; c.hot += ((isHot ? 1 : 0) - c.hot) * e; const u = c.m.uniforms; u.uA.value = c.a; u.uF.value = c.f; u.uCut.value = c.cut; u.uC.value.copy(c.mt ? YELLOW : CYAN).lerp(HOT, c.hot); c.s.visible = c.a > 0.01; if (!isHot) eMax = Math.max(eMax, c.a);
        if (c.u) {
          const off = c.u.st === 'stop'; if (c.off !== off) { c.off = off; o.stale = true; c.main.material = off ? OFF : c.skin; if (c.win) c.win.visible = !off; }
          const tl = sel ? 1 : 0, sp = S ? 1 : dt * 0.8; c.lift = clamp(c.lift + clamp(tl - c.lift, -sp * 1.3, c.open > 0 && !sel ? 0 : sp), 0, 1); const to = sel && c.lift > 0.85 ? 1 : 0; c.open = clamp(c.open + clamp(to - c.open, -sp * 2, sp * 1.4), 0, 1);
          const L = ease(c.lift); if (!c.air) c.g.position.y = c.y + L * (c.up || 0); if (c.lift > 0.02 && c.lift <= 1) { beam.visible = true; const q = L * (c.up || 0); beam.scale.set(c.w, Math.max(0.01, q), c.l); beam.position.set(0, -q / 2, 0).applyMatrix4(c.g.matrixWorld); beam.quaternion.setFromAxisAngle(new T.Vector3(0, 1, 0), o.rot); }
          if (sel && c.open > 0.45 && !c.in) { c.in = 1; if (!dr) { const q = wpos(o, c.g.position.x + 0.1, c.y + c.up + c.h * 0.46, c.g.position.z); go({ ...q, az: goal.az + 0.12, el: 0.17, r: c.u.k === 'disk' ? 7 : 5.3 * Math.max(1, c.h) }, 1.7); if (fly) fly.up = 0; } } if (!sel) c.in = 0;
          if (c.open > 0.001 && !c.shell) { c.shell = openUp(c); c.g.add(c.shell.g); } if (c.shell) { const q = c.shell, k = ease(c.open); c.shut.visible = false; if (q.door) q.door.rotation.z = -k * 1.95; q.roof.position.y = c.h + k * (q.door ? 0.4 : 0.55); if (q.light) { q.light.intensity = off ? 0 : k * 1.5; if (!li || q.light.intensity > li.intensity) li = q.light; } const cp = off ? 0 : busy ? 60 : c.u.cpu ?? 10; q.spin.forEach(([m, r]) => { m.rotation.y += dt * r * (off ? 0 : 0.5 + cp * 0.05); }); if (q.inner) q.inner.tick(time, S ? 0 : dt, cp, off); if (q.core) q.core.scale.setScalar(off ? 0.6 : 0.9 + cp * 0.006 + Math.sin(time * 4) * 0.03); if (q.ram) q.ram.forEach((b, i) => b.material.color.set(!off && i < Math.round((c.u.ram ?? 30) / 12.5) ? (i > 6 ? '#ffb84d' : '#2aa9bf') : '#1d3037')); if (q.leds) q.leds.forEach((b, i) => b.material.color.set(!off && Math.sin(time * (3 + i % 4) + i * 2) > 0 ? '#d9e08e' : '#3c4a40')); if (c.open <= 0.001) { toss(q.g); c.shell = null; c.shut.visible = true; } }
        }
      });
      if (o.units.length) { const open = (loc.h === id && loc.u) || o.units.some((c) => c.lift > 0 || c.open > 0) || !!o.hoist; if (o.units.some((c) => (c.lift > 0 && c.lift < 1) || (c.open > 0 && c.open < 1))) mov = true; pack(o, !open); }
      o.edge.material.opacity = (hostHot ? 0.9 : eMax * (run || xray ? 0.6 : 0)) + (hov.h === id && !loc.h ? 0.7 : 0); o.edge.material.color.copy(hostHot ? HOT : CYAN);
      restartFlag(o, !!o.quay?.reboot && o.h.online !== false && !o.out); badge(o); sleeper(o, !!o.h.asleep); if (hoistTick(o, dt)) mov = true; cordon(o, !!o.h.maint && !hostHot); cordonTick(o, time, S);
      if (!S && !o.h.asleep) { const dead = hostHot; o.fans.forEach((q, i) => { q.rotation.y += dt * (9 + i * 2); }); o.spin.forEach(([q, r]) => { q.rotation.y += dt * r; }); o.leds.forEach((q, i) => { q.material.color.set(!dead && Math.sin(time * (2 + (i * 7 % 5)) + i * 1.9) > -0.35 ? '#d9e08e' : '#3c4a40'); });
        if (o.part) { const q = clamp((opt.print ? opt.print() : 68) / 100, 0.03, 1); o.part.scale.y = q; o.part.position.y = 0.35 + 0.31 * q; o.head.position.y = 0.35 + 0.62 * q + 0.25; o.ghost.visible = loc.h === id; } if (o.head && !(opt.paused && opt.paused())) { o.head.position.z = Math.sin(time * 1.7) * 0.35; o.noz.position.x = Math.sin(time * 3.1) * 0.35; } if (o.crane) o.crane.rotation.y = 2.6 + Math.sin(time * 0.16 + o.ph) * 0.7; if (o.pump) o.pump.position.y = o.pumpY + Math.sin(time * 1.1 + o.ph) * 1.1; if (o.beacon) o.beacon.visible = Math.sin(time * 2.6 + o.ph) > -0.2; if (o.flame) o.flame.scale.set(1, 0.85 + Math.sin(time * 13 + o.ph) * 0.13 + Math.sin(time * 7) * 0.1, 1).multiplyScalar(1 + (o.fx?.a || 0) * 0.9); }
    });
    if (port.on) { const wet = (x, z, hx, hz, rot, foam) => { if (n < MAX) { uS[n].set(x, z, hx, hz); uD[n].set(Math.cos(rot), Math.sin(rot), foam, Math.min(400, (Math.hypot(hx, hz) + 3.7) ** 2)); n++; } }; port.tick({ time, dt, calm: S, light, hosts: items, lane, edge, swell: (x, z) => (low ? 0 : swell(su, x, z)) }).forEach((b) => wet(b.x, b.z, b.hx, b.hz, b.a, 1)); port.feet().forEach((f, i) => i !== port.data.quays.length && wet(f.x, f.z, f.o.hx, f.o.hz, AZ, 3)); }
    su.uN.value = n; const ht = hotO && (!run || run.found) ? 1 : 0; su.uHot.value += (ht - su.uHot.value) * (S ? 1 : 1 - Math.exp(-dt * 4)); if (hotO) { su.uHP.value.set(hotO.x, hotO.z); glow.position.set(hotO.x + 1, 3.4, hotO.z + 1); } glow.intensity = su.uHot.value * 90;
    traffic(low); haul(low); ferry(S ? 9 : dt); signTick(time);
    const shown = [...items.values()].filter((o) => !o.out && o.sp >= 1), put = [...shown.map((o) => ({ o, x: o.x, z: o.z })), ...port.feet()]; world.tick({ time, H: px, x: HOME.x, z: HOME.z, span: clamp(HOME.r * 0.62, 26, 70), cx: HOME.x + Math.sin(AZ) * 40, cz: HOME.z + Math.cos(AZ) * 40, put, calm: S, low, light, rough: !!hotO || air.now.wind > 0.15 || air.now.rain > 0.3 || air.now.dark > 0.3, life: mood.life && !net, bad: opt.blocked?.() || 0, ice: mood.ice, fire: net ? 0 : mood.fire, cam, sky: 5.5 }, dt);
    lines.forEach((l) => { const u = l.o.material.uniforms, q = l.kind === 'need' ? (l.b.h.needs || []).some((n) => n.bad && n.id === l.a.h.id) : (l.a === hotO || l.b === hotO) && ht, mt = l.b.h.maint; u.tl.value = (q && l.kind !== 'need') || mt ? 0 : time; u.c.value.copy(q ? HOT : mt ? YELLOW : l.base); u.a.value = (l.b.sp < 1 ? 0 : 1) * (loc.h ? 0.35 : 0.8); });
    probes.forEach((p, i) => { const id = lead || list[(Math.floor(time / 7 + i * 0.5) * 2 + i) % Math.max(1, list.length)], o = items.get(loc.h || id); if (o && !(lead && list.indexOf(lead) % 2 !== i)) p.tgt.set(o.x, 1, o.z); p.aim.lerp(p.tgt, S ? 1 : 1 - Math.exp(-dt * (run ? 2.4 : 0.8))); const s = i ? 1 : -1; p.g.position.set(p.aim.x + rx[0] * s * 8 - fx[0] * 3, 10.5 + Math.sin(time * 0.9 + i * 2) * 0.3 - i, p.aim.z + rx[1] * s * 8 - fx[1] * 3); p.r2.rotation.z = time * 3; p.cone.position.copy(p.g.position); p.cone.lookAt(p.aim); p.cone.scale.set(1, 1, p.g.position.distanceTo(p.aim) * 1.12); const show = !loc.h && !net && dock === null; p.g.visible = p.cone.visible = show; p.cone.material.uniforms.a.value = run ? 0.1 : 0.03; });
    inside.intensity = li ? li.intensity : 0; if (li) li.getWorldPosition(inside.position);
    extras(); if (q.aa) post(); else R.render(scene, cam); if (opt.onFrame) opt.onFrame(project);
// Kommen die Bilder dauerhaft zu spät, geht es eine Stufe tiefer.
    const ms = last ? now - last : 0; last = now; if (ms && ms < 3000 && !S && ++seen > 8) { slow = seen === 9 ? ms / gap : slow * 0.93 + ms / gap * 0.07; if (auto && !trip && seen > 30 && slow > 1.7 && ms * slow > 26) { const l = LEVELS[LEVELS.indexOf(level) + 1]; if (l) use(l); } }
    let moving = false; if (S) items.forEach((o) => o.units.forEach((c) => { const t = loc.h === o.h.id && loc.u === c.u.n ? 1 : 0; if (c.open !== t || c.lift !== t) moving = true; })); if (!S || moving) wake();
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  document.addEventListener('visibilitychange', () => { T0 = performance.now(); wake(); }); still.addEventListener('change', wake);

  // Bedienung
  const ray = new T.Raycaster(), P = new T.Vector2(); let pm = 0, at = null, dr = null, hov = { h: '', u: '' }, lock = 0;
  function hit(e) {
    if (net) return { h: '', u: '' };
    const b = canvas.getBoundingClientRect(); P.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1); ray.setFromCamera(P, cam); const cast = (l) => { const vis = l.map((q) => q.visible); l.forEach((q) => { q.visible = true; }); const r = ray.intersectObjects(l, false)[0]; l.forEach((q, i) => { q.visible = vis[i]; }); return r && r.object; };
    if (dock === null) { const q = cast([...items.values()].filter((o) => !o.out).flatMap((o) => [o.blue?.userData.spot, o.badge?.userData.spot].filter(Boolean))); if (q) return { h: q.userData.host, u: '', f: q.userData.flag }; }
    const cur = items.get(loc.h); if (cur) { const q = cast(cur.units.map((c) => c.s)); if (q) return { h: loc.h, u: q.userData.o.u.n }; } const q = dock !== null ? cast(port.picks.filter((m) => m.userData.port)) || cast(port.picks) : cast([...items.values()].filter((o) => !o.out).flatMap((o) => o.picks).concat(port.on ? port.picks.filter((m) => !m.userData.port) : [])); return q ? { h: q.userData.host, u: q.userData.port || '' } : { h: '', u: '' };
  }
  const range = () => (net ? [18, 60] : loc.u ? [2.6, 16] : loc.h ? [9, 46] : dock !== null ? [14, 120] : [26, 140]);
  function zoom(f) { fly = null; const [a, b] = range(); goal.r = clamp(goal.r * f, a, b); wake(); }
  canvas.addEventListener('pointerdown', (e) => { dr = { x: e.clientX, y: e.clientY, az: 0, el: 0, mv: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (dr) { const dx = e.clientX - dr.x, dy = e.clientY - dr.y; if (!dr.mv && Math.hypot(dx, dy) > 5) { dr.mv = true; fly = null; dr.az = view.az; dr.el = view.el; } if (dr.mv) { if (trip) { trip = null; opt.onTour?.(1); } goal.az = dr.az - dx * 0.006; if (e.pointerType !== 'touch') goal.el = clamp(dr.el + dy * 0.004, 0.1, 1.25); wake(); } return; }
    at = { clientX: e.clientX, clientY: e.clientY }; if (!pm) pm = requestAnimationFrame(() => { pm = 0; if (!at || dr) return; const q = hit(at); if (q.h !== hov.h || q.u !== hov.u || q.f !== hov.f) { hov = q; canvas.style.cursor = q.h && (q.u || q.h !== loc.h) ? 'pointer' : 'grab'; opt.onHover(q.h, q.u, q.f); wake(); } });
  });
  canvas.addEventListener('pointerleave', () => { at = null; if (hov.h) { hov = { h: '', u: '' }; opt.onHover('', ''); } });
  const end = (e) => { if (dr && !dr.mv && e.type === 'pointerup') { const q = hit(e); opt.onPick(q.h, q.u); } dr = null; }; canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  // Mausrad: hineinzoomen betritt den Host unter dem Zeiger, herauszoomen verlässt ihn wieder.
  canvas.addEventListener('wheel', (e) => { if (narrow) return; e.preventDefault(); if (performance.now() < lock) return; const f = 1 + clamp(e.deltaY, -120, 120) * 0.0012; if (net) { zoom(f); return; } const base = loc.u ? 8.6 : loc.h ? items.get(loc.h).view : dock !== null ? quayside().r : HOME.r, r = goal.r * f; if (f < 1 && r < base * 0.72 && hov.h && !loc.u && (hov.u || !loc.h)) { lock = performance.now() + 1300; opt.onPick(hov.h, hov.u); return; } if (f > 1 && (loc.h || dock !== null) && r > base * 1.35) { lock = performance.now() + 1300; opt.onBack(); return; } zoom(f); }, { passive: false });

  ['pointermove', 'pointerdown', 'wheel'].forEach((e) => canvas.addEventListener(e, () => { busy = performance.now() + 700; }, { passive: true }));
  setQuality(opt.quality);
  return { setQuality, info: () => ({ gpu, soft, level, auto, load: slow, size: [Math.round(w * dpr), Math.round(h * dpr)] }), refresh, setHosts, setPort, markPort: (id) => { port.mark(id); wake(); }, get port() { return { on: port.on, dock, boats: port.boats, at: port.at }; }, scan, visit, network, project, wake, zoom, tour, get touring() { return !!trip; }, setSky(st, power, more) { air.set(st, power, more); mood = more?.mood || {}; boatsOn = more?.boats !== false; wake(); }, get boats() { return boats.count; }, setXray(b) { xray = b; wake(); }, isScanning: () => !!run, get count() { return R.info.render.calls; } };
}

// Kleine Einzelansicht in der Gerätekarte
export function createMini(canvas, sleep = () => false, calm = () => false) {
  const R = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); let sw = 0, sh = 0; const s = new T.Scene(), c = new T.PerspectiveCamera(26, 2, 0.1, 120), still = matchMedia('(prefers-reduced-motion: reduce)');
  R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.35; R.setPixelRatio(Math.min(1.5, devicePixelRatio || 1)); s.add(new T.HemisphereLight('#c6dbe0', '#1a2428', 2)); const l = new T.DirectionalLight('#ffffff', 2.4); l.position.set(-4, 7, 5); s.add(l);
  let o = null, raf = 0, t0 = 0, a = 0.9; const wake = () => { if (!raf) raf = requestAnimationFrame(draw); }, draw = (now) => { raf = 0; if (document.hidden || sleep()) return; if (now - t0 < 29 && !still.matches) return wake(); const b = { width: canvas.clientWidth, height: canvas.clientHeight }; if (b.width > 2) { if (sw !== b.width || sh !== b.height) R.setSize(sw = b.width, sh = b.height, false); c.aspect = b.width / b.height; c.updateProjectionMatrix(); const dt = Math.min(0.05, (now - t0) / 1000); t0 = now; if (!still.matches) a += dt * 0.3; if (o) { o.g.rotation.y = a; [...o.spin.map((q) => q[0]), ...o.fans].forEach((f) => { f.rotation.y += dt * 4; }); } R.render(s, c); } if (!still.matches && !calm()) wake(); };
  document.addEventListener('visibilitychange', wake);
  return (h) => { if (!h) return wake(); if (o) toss(o.g); o = build(h); if (o.units.length) pack(o, true); o.units.forEach((q) => { q.s.visible = false; }); if (o.body) o.body.s.visible = false; s.add(o.g); const top = Math.max(o.tag, 2.5), k = Math.max(o.hz * 2.3, o.hx * 2.5, top * 2.1) * 1.32; c.position.set(0, top * 0.35 + k * 0.42, k); c.lookAt(0, top * 0.2, 0); if (!raf) raf = requestAnimationFrame(draw); };
}

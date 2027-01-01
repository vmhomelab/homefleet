// Patchhaven als Hafen: ein Pier je System, ein Kistenstapel je Rechner, zwei Werkstattboote.
import * as T from './three.js';
import { bake, box, cyl, flagSpot, hullGeo, paint, shader, strut, toss } from './scene.js';
import { createFerry } from './effects.js';

/** Kennung des Hafens, wo sonst der Name eines Hosts steht */
export const PORT = '\u2693';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ease = (k) => k * k * (3 - 2 * k), low = (t) => String(t).toLowerCase(), short = (t) => low(t).split('.')[0];
export const ROOM = 8, PILE = 27;
/** Was im Hafen liegt. Gäste zählen zu dem Host, auf dem sie laufen. keep: Dieser Stapel bekommt immer einen Platz. per: so viele Updates stehen für eine Kiste. */
export function berths(svc, hosts, keep = '') {
  const S = svc.filter((v) => v.type === 'patchhaven'); if (!S.length) return null;
  const home = (n) => hosts.find((h) => low(h.id) === low(n)) || hosts.find((h) => short(h.id) === short(n)) || hosts.find((h) => h.units?.some((u) => u.k !== 'disk' && short(u.n) === short(n)));
  const all = S.flatMap((v) => (v.data?.hosts || []).map((h) => ({ id: v.id + '/' + (h.id ?? h.n), n: h.n, q: /windows/i.test(h.os || '') ? 1 : 0, bsd: /bsd/i.test(h.os || ''), ups: h.ups || 0, sec: Math.min(h.sec || 0, h.ups || 0), reboot: !!h.reboot, fixing: !!h.fixing, on: home(h.n)?.id || '' })));
  const quays = [0, 1].map((q) => { const l = all.filter((p) => p.q === q); return { q, n: q ? 'Windows' : l.some((p) => p.bsd) ? 'Linux and BSD' : 'Linux', total: l.length, list: l.sort((a, b) => (b.id === keep) - (a.id === keep) || b.sec - a.sec || b.ups - a.ups || a.n.localeCompare(b.n)).slice(0, ROOM).sort((a, b) => a.n.localeCompare(b.n)) }; }).filter((q) => q.total), top = Math.max(0, ...all.map((p) => p.ups)), need = Math.ceil(top / PILE);
  const at = new Map(); for (const p of all) if (p.on) { const o = at.get(p.on) || { sec: 0, reboot: false, fixing: false }; o.sec += p.sec; o.reboot ||= p.reboot; o.fixing ||= p.fixing; at.set(p.on, o); }
  return { id: S[0].id, name: S.length > 1 ? 'Patchhaven' : S[0].name, ok: S.some((v) => v.ok !== false), fresh: S.some((v) => v.data), all, quays, at, ups: all.reduce((n, p) => n + p.ups, 0), per: [1, 2, 5, 10, 20, 50, 100].find((k) => k >= need) || need };
}
/** Kisten eines Stapels: [alle, davon für die Sicherheit] */
export const crates = (p, per) => { const n = Math.min(PILE, Math.ceil(p.ups / per)); return [n, Math.min(n, Math.ceil(p.sec / per))]; };
/** Liegeplätze der Stapel auf einem Pier: erst eine Reihe zu vier, dann eine zweite */
export const spots = (n) => Array.from({ length: n }, (_, i) => { const two = n > 4, row = two && i >= Math.ceil(n / 2) ? 1 : 0, per = two ? Math.ceil(n / 2) : n, c = row ? n - per : per, j = row ? i - per : i; return [(j - (c - 1) / 2) * (c > 3 ? 3.05 : 4), two ? (row ? 6.9 : 3.5) : 5.1]; });

const FLAG = { value: 0 }; let M = null, flagMat = null;
const glow = (c, k) => { const m = paint(c, 0.7, 0); m.emissive.set(c); m.emissiveIntensity = k; const f = m.onBeforeCompile; m.onBeforeCompile = (s, r) => { f(s, r); s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\ntotalEmissiveRadiance *= vColor.rgb;\n#endif'); }; return m; };
const mats = () => M || (M = { STONE: paint('#4b5a5f', 0.95, 0), TOP: paint('#647479', 0.9, 0), STEEL: paint('#7f939a', 0.6, 0.3), DARK: paint('#26343b', 0.6, 0.3), PALE: paint('#b9c5c7', 0.6, 0.1), CRANE: paint('#c98a2e', 0.5, 0.2), RUST: paint('#8a4630', 0.6, 0.3), GREEN: paint('#3f7d5c', 0.6, 0.3), WOOD: glow('#a98552', 0.16), BAND: paint('#4d3f2c', 0.9, 0), SEC: glow('#f0782c', 0.5), WIN: new T.MeshBasicMaterial({ color: '#ffd98a' }), LAMP: new T.MeshBasicMaterial({ color: '#ffe2a0' }), WARN: new T.MeshBasicMaterial({ color: '#ff7a3a' }), BULB: new T.MeshBasicMaterial({ color: '#fff3c4' }) });
// Blaue Flagge mit weißem Feld: Der Host wartet auf einen Neustart.
export function restartFlag(o, on) {
  if (!on) { if (o.blue) { toss(o.blue); o.blue = null; } return; } if (o.blue) return; const k = mats(), g = new T.Group(), t = o.h.type, [x, y, z, H] = t === 'proxmox' ? [-o.hx + 0.35, 3.1, o.hz - 0.35, 3.8] : t === 'docker' ? [1.5, 3.45, -o.hz + 1.6, 2.6] : t === 'storage' ? [o.hx - 0.45, 0.05, o.hz - 0.45, 3.6] : [o.hx * 0.72, 0, o.hz * 0.3, 3.4];
  flagMat ||= { side: T.DoubleSide, uniforms: { t: FLAG }, vertexShader: 'varying vec2 v; varying float s; uniform float t; void main(){ v=uv; vec3 p=position; float k=uv.x; p.z+=sin(k*5.5-t*4.6)*.17*k; s=cos(k*5.5-t*4.6)*k; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }', fragmentShader: 'varying vec2 v; varying float s; void main(){ vec2 q=abs(v-.5)*2.0; float w=step(max(q.x,q.y),.55); gl_FragColor=vec4(mix(vec3(.03,.16,.5),vec3(.6),w)*(.85+s*.25),1.0); }' };
  const f = new T.Mesh(new T.PlaneGeometry(1.8, 1.15, 14, 1).translate(0.9, 0, 0), shader(flagMat)); g.add(cyl(0.045, 0.065, H, k.STEEL, x, y + H / 2, z, 8), f); f.position.set(x, y + H - 0.65, z); f.rotation.y = 0.5; flagSpot(g, o, 'restart', x + 0.8, y + H - 0.65, z - 0.4); o.blue = g; o.g.add(g);
}

const Y = 0.95;
function sign(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#1d3a44'; x.fillRect(0, 0, 512, 128); x.strokeStyle = '#dfe6a4'; x.lineWidth = 6; x.strokeRect(8, 8, 496, 112); x.fillStyle = '#f2f6e0'; let s = 78; do x.font = `500 ${s}px Outfit, sans-serif`; while (x.measureText(text).width > 450 && (s -= 4) > 30); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 68);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; const m = new T.MeshBasicMaterial({ map: t }); m.userData.own = true; return new T.Mesh(new T.PlaneGeometry(7.2, 1.8), m);
}
function dock(quays) {
  const k = mats(), g = new T.Group(), st = new T.Group(), two = quays.length > 1, PX = two ? [-11, 11] : [0], W = two ? 25 : 14, cranes = [], lights = new T.Group();
  st.add(box(W * 2, 2.6, 8, k.STONE, 0, Y - 1.3, -4, 0.1), box(W * 2 - 0.4, 0.06, 7.6, k.TOP, 0, Y, -4, 0));
  quays.forEach((q, n) => {
    const x = PX[n]; st.add(box(12, 3.4, 4.4, k.PALE, x, Y + 1.7, -4.2, 0.05)); const s = new T.Shape(); s.moveTo(-2.6, 0); s.lineTo(2.6, 0); s.lineTo(0, 1.5); const r = new T.Mesh(new T.ExtrudeGeometry(s, { depth: 12.6, bevelEnabled: false }), k.DARK); r.rotation.y = Math.PI / 2; r.position.set(x - 6.3, Y + 3.4, -4.2); st.add(r);
    for (let i = 0; i < 3; i++) { const X = x + (i - 1) * 3.87; st.add(box(2.7, 2.1, 0.08, k.STEEL, X, Y + 1.05, -1.97, 0)); for (let j = 0; j < 5; j++) st.add(box(2.7, 0.04, 0.03, k.DARK, X, Y + 0.35 + j * 0.4, -1.91, 0)); } for (let i = 0; i < 7; i++) st.add(box(0.6, 0.35, 0.05, k.WIN, x - 5.1 + i * 1.7, Y + 2.55, -1.97, 0));
    const b = sign(q.n); b.position.set(x, Y + 6.1, -2.3); b.rotation.x = -0.25; g.add(b); for (const e of [-1, 1]) st.add(cyl(0.09, 0.09, 2.6, k.STEEL, x + e * 2.8, Y + 4.6, -2.5, 8));
    st.add(box(13, 2.4, 9.4, k.STONE, x, Y - 1.2, 4.2, 0.1), box(12.7, 0.06, 9.6, k.TOP, x, Y, 4, 0)); for (let i = 0; i < 6; i++) { st.add(cyl(0.16, 0.2, 0.4, k.DARK, x - 5.6 + i * 2.24, Y + 0.2, 8.55, 10)); for (const e of [-1, 1]) st.add(box(0.2, 1, 0.5, k.DARK, x + e * 6.55, Y - 0.7, i * 1.6 + 0.3, 0.05)); }
    for (const e of [-1, 1]) st.add(cyl(0.06, 0.09, 4, k.STEEL, x + e * 6.1, Y + 2, 8.2, 8), box(0.7, 0.1, 0.3, k.STEEL, x + e * 5.85, Y + 4, 8.2, 0), box(0.5, 0.06, 0.24, k.LAMP, x + e * 5.8, Y + 3.93, 8.2, 0)); spots(Math.min(ROOM, q.total)).forEach(([a, z]) => st.add(box(2.9, 0.05, 2.9, k.DARK, x + a, Y + 0.04, z, 0)));
    // Portalkran mit fahrender Katze
    const c = new T.Group(); for (const X of [-6, 6]) { for (const z of [-0.9, 0.9]) c.add(box(0.28, 5.6, 0.28, k.CRANE, X, 2.8, z, 0)); c.add(box(0.28, 0.3, 2, k.CRANE, X, 5.3, 0, 0), strut([X, 5.4, -0.9], [X, 0.2, 0.9], 0.06, k.STEEL)); } for (const z of [-0.9, 0.9]) c.add(box(13, 0.36, 0.28, k.CRANE, 0, 5.6, z, 0)); c.position.set(x, Y, 0.7); st.add(c); const t = new T.Group(); t.add(box(1, 0.5, 2.1, k.DARK, 0, 5.95, 0), cyl(0.025, 0.025, 1.6, k.STEEL, 0, 5, 0, 6), box(0.8, 0.16, 0.5, k.CRANE, 0, 4.2, 0)); bake(t); t.position.set(x, Y, 0.7); t.userData.x = x; g.add(t); cranes.push(t);
  });
  // Molen aus Blocksteinen mit je einem Leuchtfeuer
  const E = W - 2.5; for (const s of [-1, 1]) {
    const P = [[s * E, -1], [s * (E + 1.3), 5], [s * (E - 1.5), 10.5]]; for (let i = 0; i < 2; i++) { const [a, b] = P[i], [c, d] = P[i + 1], n = Math.round(Math.hypot(c - a, d - b) / 1.15); for (let j = 0; j < n; j++) for (const e of [-1, 0, 1]) { const q = j / n, h = Math.sin((i * 31 + j * 7 + e * 13 + s) * 12.9) * 0.5, m = box(1.5, 1.5, 1.5, j % 3 ? k.STONE : k.TOP, a + (c - a) * q + e * 0.95, 0.15 - Math.abs(e) * 0.55 + h * 0.3, b + (d - b) * q + h * 0.5, 0); m.rotation.set(h * 0.8, h * 3, h * 0.6); st.add(m); } }
    const x = P[2][0], z = P[2][1], c = s < 0 ? k.RUST : k.GREEN; st.add(cyl(1.5, 1.7, 1.2, k.TOP, x, 0.6, z, 20)); for (let i = 0; i < 4; i++) st.add(cyl(0.62 - i * 0.05, 0.67 - i * 0.05, 0.95, i % 2 ? k.PALE : c, x, 1.65 + i * 0.95, z, 24)); st.add(cyl(0.72, 0.62, 0.12, k.DARK, x, 5.05, z, 24), cyl(0.05, 0.55, 0.4, c, x, 5.95, z, 20));
    const l = new T.Group(); l.position.set(x, 5.4, z); l.add(new T.Mesh(new T.SphereGeometry(0.3, 16, 12), k.BULB)); for (const e of [0, 1]) { const o = new T.ConeGeometry(1.2, 13, 24, 1, true); o.translate(0, -6.5, 0); o.rotateX(e ? Math.PI / 2 : -Math.PI / 2); l.add(new T.Mesh(o, shader({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { a: { value: 0.24 } }, vertexShader: 'varying float k; void main(){ k=abs(position.z)/13.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float k; uniform float a; void main(){ gl_FragColor=vec4(1.0,.9,.6,a*pow(1.0-k,1.6)); }' }))); } lights.add(l);
  }
  g.add(bake(st), lights); return { g, PX, W, cranes, lights };
}

// Markierung des gewählten Stapels: Winkel am Boden, Lichtsäule und Pfeil darüber
function marker() {
  const g = new T.Group(), c = new T.MeshBasicMaterial({ color: '#7df3ff', transparent: true }), frame = new T.Group(), arrow = new T.Group(); [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([a, b]) => frame.add(box(0.95, 0.12, 0.17, c, a * 1.06, 0.12, b * 1.45, 0), box(0.17, 0.12, 0.95, c, a * 1.45, 0.12, b * 1.06, 0))); g.add(frame);
  const beam = new T.Mesh(new T.CylinderGeometry(2.05, 2.05, 1, 4, 1, true).rotateY(Math.PI / 4).translate(0, 0.5, 0), shader({ transparent: true, depthWrite: false, side: T.BackSide, uniforms: { a: { value: 0 } }, vertexShader: 'varying float k; void main(){ k=position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float k; uniform float a; void main(){ gl_FragColor=vec4(.3,.9,1.0,a*pow(1.0-k,1.5)); }' })); beam.position.y = 0.06; beam.renderOrder = 5; g.add(beam);
  const tip = new T.Mesh(new T.ConeGeometry(0.52, 0.95, 4).rotateX(Math.PI), new T.MeshBasicMaterial({ color: '#7df3ff', transparent: true, depthTest: false })); tip.renderOrder = 6; arrow.add(tip); g.add(arrow); g.visible = false; return { g, c, frame, beam, arrow, tip, a: 0 };
}

/** Der Hafen in der Szene. Alle Maße gelten im Hafen selbst, world() rechnet sie um. */
export function createHarbour(scene, rot, K = 0.86) {
  const g = new T.Group(), boats = []; g.rotation.y = rot; g.scale.setScalar(K); g.visible = false; scene.add(g); let D = null, d = null, sig = '', at = [0, 0], dim = 1, seenAt = false; const pos = new Map(), q = new T.Object3D(), C = Math.cos(rot), S = Math.sin(rot), heads = new T.Group(); g.add(heads);
  // Alle Kisten in vier Zeichenaufrufen: Holz und Sicherheit, jeweils Kiste und Bänder
  const k = mats(), inst = [[k.WOOD, 0], [k.BAND, 1], [k.SEC, 0], [k.DARK, 1]].map(([m, band]) => { const t = new T.Group(); if (band) t.add(box(0.86, 0.09, 0.86, m, 0, 0.1, 0, 0), box(0.86, 0.09, 0.86, m, 0, 0.62, 0, 0)); else t.add(box(0.82, 0.72, 0.82, m, 0, 0.36, 0, 0.03)); bake(t); const i = new T.InstancedMesh(t.children[0].geometry, m, ROOM * 2 * PILE); i.count = 0; i.frustumCulled = false; g.add(i); return i; });
  const mk = marker(), tops = new Map(), who = [], tint = new T.Color(); let sel = ''; g.add(mk.g);
  // Alles außer dem gewählten Stapel tritt zurück.
  const shade = () => { const l = tops.has(sel); inst.forEach((m, i) => { for (const [o, n, id] of who) if (o === i >> 1) m.setColorAt(n, tint.setScalar(l && id !== sel ? 0.36 : l ? 1.25 : 1)); if (m.instanceColor) m.instanceColor.needsUpdate = true; }); };
  const ghost = new T.MeshBasicMaterial(), picks = []; const world = (x, y, z) => [at[0] + (x * C + z * S) * K, y * K, at[1] + (z * C - x * S) * K];
  function stack() {
    const n = [0, 0]; who.length = 0; tops.clear(); pos.clear(); heads.children.slice().forEach((m) => { m.geometry.dispose(); m.removeFromParent(); }); picks.length = 0; const grab = (w, h, l, x, y, z, u) => { const m = new T.Mesh(new T.BoxGeometry(w, h, l), ghost); m.visible = false; m.position.set(x, y, z); m.userData.host = PORT; m.userData.port = u; heads.add(m); picks.push(m); };
    grab(d.W * 2, 5, 8, 0, Y + 1.5, -4, ''); D.quays.forEach((Q, i) => { grab(13, 7, 15, d.PX[i], 2.5, 1, ''); const P = spots(Q.list.length); Q.list.forEach((p, j) => { const [a, z] = P[j], x = d.PX[i] + a, [all, sec] = crates(p, D.per); for (let c = 0; c < all; c++) { const r = c % 9, o = c >= all - sec ? 1 : 0; q.position.set(x + (r % 3 - 1) * 0.9, Y + 0.06 + Math.floor(c / 9) * 0.75, z + 0.9 - Math.floor(r / 3) * 0.9); q.rotation.set(0, Math.sin(c * 7.3 + j) * 0.07, 0); q.updateMatrix(); inst[o * 2].setMatrixAt(n[o], q.matrix); inst[o * 2 + 1].setMatrixAt(n[o], q.matrix); who.push([o, n[o], p.id]); n[o]++; } const top = Math.ceil(all / 9) * 0.75; tops.set(p.id, [x, top, z]); let w = null; if (sec) { w = new T.Mesh(new T.SphereGeometry(0.16, 12, 10), k.WARN); w.position.set(x, Y + top + 0.3, z); w.userData.lamp = j; heads.add(w); } pos.set(p.id, z > 6 ? [x, -0.9 - (j % 2) * 1.7, 9.3] : [x, Y + top + 0.9 + (Q.list.length > 2 && j % 2 ? 1.9 : 0), z]); grab(3, Math.max(1, top + 0.4), 3, x, Y + top / 2, z, p.id); }); });
    inst.forEach((m, i) => { m.count = n[i >> 1]; m.instanceMatrix.needsUpdate = true; }); shade();
  }
  return {
    g, pos, picks, world, get on() { return !!D; }, get data() { return D; }, get wide() { return d ? d.W * K : 0; }, get at() { return at; },
    /** Neuer Stand. Fehlt er, verschwindet der Hafen. Ohne Antwort von Patchhaven bleiben die letzten Stapel stehen. */
    set(n) {
      const had = !!D; if (!n) { D = null; g.visible = false; boats.forEach((b) => { b.put(0, 0, 0, 0, 0); b.run = null; }); return had; } if (!n.fresh && D && D.id === n.id) n = { ...n, quays: D.quays, all: D.all, at: D.at, ups: D.ups, per: D.per }; if (!n.quays.length) n = { ...n, quays: [{ q: 0, n: 'Linux', total: 0, list: [] }] };
      const s = JSON.stringify(n.quays.map((x) => [x.n, Math.min(ROOM, x.total)])), p = JSON.stringify([s, n.per, n.quays.map((x) => x.list.map((y) => [y.id, y.ups, y.sec]))]); D = n; g.visible = true; const grown = s !== sig; if (grown) { sig = s; if (d) toss(d.g); d = dock(n.quays); g.add(d.g); } if (g.userData.p !== p) { g.userData.p = p; stack(); } return !had || grown;
    },
    place(x, z) { at = [x, z]; g.position.set(x, 0, z); g.updateMatrixWorld(true); boats.forEach((b) => { b.key = ''; }); },
    /** Umrisse für Wasser, Tiere und Eisschollen */
    feet: () => (!D ? [] : [...d.PX.map((x) => [x, 4.2, 6.5, 4.7]), [0, -4, d.W, 4], ...[-1, 1].map((s) => [s * (d.W - 2.2), 5, 1.6, 6.5])].map(([x, z, a, b]) => { const [X, , Z] = world(x, 0, z); return { x: X, z: Z, o: { hx: a * K, hz: b * K, rot, h: { id: PORT, type: 'port' }, fx: {}, top: 4, tag: 6 } }; })),
    frame: () => (!D ? [] : [-1, 1].flatMap((s) => [world(s * (d.W - 5), 0, 9), world(s * (d.W - 7), 9.5, -3)])),
    /** Hebt einen Stapel hervor, ohne Kennung keinen */
    mark(id) { if (id === sel) return; sel = id; shade(); },
    label: (id) => { const t = id && id === sel && tops.get(id); if (t) return world(t[0], Y + t[1] + 4.3, t[2]); const p = id && pos.get(id); return p ? world(p[0], p[1], p[2]) : world(0, 8.4, -3); },
    // c: { time, dt, calm, light, hosts: Map, lane, swell, edge }. Ein Boot je Pier liegt am Kai oder beim Host, der gerade Updates bekommt.
    tick(c) {
      if (!D) return []; FLAG.value = c.calm ? 0 : c.time; dim += ((D.ok ? 1 : 0) - dim) * (c.calm ? 1 : 1 - Math.exp(-c.dt * 3)); d.lights.visible = dim > 0.5; k.WIN.color.setRGB(0.04 + dim, 0.05 + 0.69 * dim, 0.06 + 0.25 * dim); k.LAMP.color.setRGB(0.05 + 1.1 * dim, 0.05 + 0.8 * dim, 0.05 + 0.38 * dim);
      d.lights.children.forEach((l, i) => { l.rotation.y = (i ? -1 : 1) * (c.calm ? 0 : c.time) * 0.55 + i * 2 + 0.6; l.children.forEach((m) => { if (m.material.uniforms) m.material.uniforms.a.value = 0.24 * clamp(1.5 - c.light * 0.75, 0.25, 1); }); }); d.cranes.forEach((t, i) => { t.position.x = t.userData.x + (c.calm ? 0 : Math.sin(c.time * 0.22 + i * 2) * 4); }); heads.children.forEach((m) => { if (m.userData.lamp !== undefined) m.visible = c.calm || (c.time * 1.1 + m.userData.lamp * 0.3) % 1 < 0.6; });
      const t = tops.get(sel), on = mk.g.visible; mk.a = c.calm ? +!!t : clamp(mk.a + (t ? 1 : -1) * c.dt * 4, 0, 1); mk.g.visible = mk.a > 0.01; if (t) { const e = c.calm || !on ? 1 : 1 - Math.exp(-c.dt * 9), m = mk.g.position; m.set(m.x + (t[0] - m.x) * e, Y + 0.06, m.z + (t[2] - m.z) * e); mk.h = on ? mk.h + (t[1] - mk.h) * e : t[1]; }
      if (mk.g.visible) { const w = c.calm ? 0 : Math.sin(c.time * 3.2); mk.c.opacity = mk.tip.material.opacity = mk.a; mk.frame.scale.setScalar(1 + w * 0.035); mk.beam.scale.y = mk.h + 3.8; mk.beam.material.uniforms.a.value = mk.a * (0.62 + w * 0.08); mk.arrow.position.y = mk.h + 2.9 + w * 0.16; mk.arrow.rotation.y = c.calm ? 0.78 : c.time * 1.3; }
      const out = []; D.quays.forEach((Q, i) => {
        const b = boats[i] || (boats[i] = Object.assign(createFerry(scene, hullGeo), { run: null, k: 0 })), two = D.quays.length > 1, side = two ? (i ? -1 : 1) : 1, x0 = d.PX[i] + side * 8.5, job = D.all.find((p) => p.q === Q.q && p.fixing && c.hosts.get(p.on) && !c.hosts.get(p.on).out), want = job ? job.on : '';
        // Erst heimfahren, dann zum nächsten Host auslaufen. Beim ersten Bild liegt das Boot schon, wo es hingehört.
        const go = b.run && b.run !== want ? 0 : want ? 1 : 0; if (b.k <= 0 && b.run !== want) { b.run = want; b.key = ''; } const o = b.run && c.hosts.get(b.run); if (b.run && !o) { b.run = ''; b.k = 0; }
        const h = world(x0, 0, 5); let x = h[0], z = h[2], a = rot + side * 0.06, back = false;
        if (o) {
          const key = [b.run, o.x, o.z, at, c.hosts.size].join(); if (b.key !== key) { b.key = key; const s = world(x0, 0, 13), p = new T.Vector3(s[0], 0, s[2]); b.c = c.lane(p, new T.Vector3(o.x, 0, o.z), null, o); b.len = b.c.getLength() + 8 * K; b.end = 1 - Math.min(0.6, (c.edge(o) + 1.4) / b.c.getLength()); }
          b.k = c.calm || !seenAt ? go : clamp(b.k + (go ? 1 : -1) * c.dt * 3.4 / b.len, 0, 1); const e = ease(b.k), m = 8 * K / b.len; back = !go && b.k > 0;
          if (e < m) { const w = world(x0, 0, 5 + 8 * e / m); x = w[0]; z = w[2]; } else { const v = b.c.getPoint((e - m) / (1 - m) * b.end), t = b.c.getTangent((e - m) / (1 - m) * b.end), near = ease(clamp((e - m) * 5, 0, 1)), w = Math.atan2(t.x, t.z); x = v.x; z = v.z; a += Math.atan2(Math.sin(w - a), Math.cos(w - a)) * near; }
          b.turn = (b.turn || 0) + ((back && b.k > 0.06 ? 1 : 0) - (b.turn || 0)) * (c.calm ? 1 : 1 - Math.exp(-c.dt * 1.4)); a += Math.PI * b.turn;
        }
        b.busy = !!o && b.k > 0 && b.k < 1; b.put(x, -0.64 + c.swell(x, z), z, a, 1.15); out.push({ x, z, a, hx: 1.2, hz: 3.2 });
      }); for (let i = D.quays.length; i < boats.length; i++) { boats[i].put(0, 0, 0, 0, 0); boats[i].run = null; boats[i].k = 0; } seenAt = true; return out;
    },
    get boats() { return boats.map((b) => ({ run: b.run, k: b.k })); }
  };
}

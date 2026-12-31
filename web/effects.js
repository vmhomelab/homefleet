// Leben auf dem Meer: Tiefgang, Rauch, Hitze, Werft, Jahreszeiten, Tiere und Umzüge. Übersicht und Wandbildschirm benutzen dieselben Bausteine.
import * as T from './three.js';
import { bake, box, cyl, shader, strut, swell, toss } from './scene.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), steel = (c, r = 0.6, m = 0.3) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m }), rnd = (i) => { const x = Math.sin(i * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); };
const DOCK = steel('#4d6873', 0.6, 0.4), TUBE = steel('#c2b78f', 0.5, 0.4), PLANK = steel('#8a6a42', 0.85, 0), LAMP = new T.MeshBasicMaterial({ color: '#ffc06a' }), WARN = new T.MeshBasicMaterial({ color: '#ff7a24' });
const keep = (g) => { g.userData.keep = true; return g; }, flatten = (l) => T.mergeGeometries(l.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; }));

/** Was gerade zur Jahreszeit gehört. lat: Breitengrad des Zuhauses, südlich des Äquators ist der Winter im Juni. */
export function seasonOf(at = Date.now(), lat = 50) {
  const d = new Date(at), m = d.getMonth(), t = d.getDate(), h = d.getHours(), eve = m === 11 && t === 31 && h >= 18, first = m === 0 && t === 1 && h < 1;
  return { ice: Math.abs(lat) < 24 ? 0 : (lat < 0 ? m >= 5 && m <= 7 : m === 11 || m <= 1) ? 1 : 0, lights: m === 11 || (m === 0 && t <= 6) ? 1 : 0, fire: first ? 1 : eve ? 0.3 : 0 };
}

/** Merkt sich, was wo läuft, und meldet Umzüge: Map von Ziel zu [{ n, k, from }]. */
export function createTracker() {
  let was = new Map(); const gone = new Map();
  return (hs, quiet) => {
    const now = new Map(), out = new Map(), t = Date.now(); for (const h of hs) for (const u of h.units || []) if (u.k !== 'disk') { const k = u.k + '\n' + u.n; now.set(k, [...(now.get(k) || []), h.id]); }
    for (const [k, l] of was) if (!now.has(k) && l.length === 1) gone.set(k, { h: l[0], t }); for (const [k, g] of gone) if (t - g.t > 6e5) gone.delete(k);
    for (const [k, l] of now) { const from = was.get(k)?.length === 1 ? was.get(k)[0] : !was.has(k) ? gone.get(k)?.h : ''; if (l.length === 1 && from && from !== l[0] && !quiet && hs.some((h) => h.id === from && h.online !== false)) { const [kind, n] = k.split('\n'); out.set(l[0], [...(out.get(l[0]) || []), { n, k: kind, from }]); } if (gone.has(k)) gone.delete(k); }
    was = now; return out;
  };
}
/** Hält die umgezogenen Stücke zurück, bis das Boot da ist. Danach setzt der Kran sie ab. */
export function expect(o, moves, dur) { const l = o.units.filter((c) => moves.some((m) => m.n === c.u.n && m.k === c.u.k)).slice(0, 4); if (!l.length) return false; if (o.hoist?.g) toss(o.hoist.g); o.units.forEach((c) => { c.air = 0; c.g.visible = true; }); o.hoist = { l, t: -dur, g: null }; l.forEach((c) => { c.air = 1; c.g.visible = false; }); return true; }

// ---------- Je Host
const deep = (h) => (h.type === 'docker' || h.type === 'storage') && h.disk != null ? 0.3 - 0.95 * Math.pow(clamp(h.disk, 0, 100) / 100, 1.5) : 0;
let smokeGeo = null, sparkGeo = null; const seeds = (n) => { const g = new T.BufferGeometry(), s = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) s[i] = rnd(i + 1); g.setAttribute('position', new T.BufferAttribute(s, 3)); return keep(g); };
const points = (g, vs, fs, u, add) => { const p = new T.Points(g, shader({ transparent: true, depthWrite: false, ...(add ? { blending: T.AdditiveBlending } : {}), uniforms: { t: { value: 0 }, px: { value: 900 }, uA: { value: 0 }, ...u }, vertexShader: vs, fragmentShader: fs })); p.frustumCulled = false; p.renderOrder = 3; return p; };
const smoke = () => points(smokeGeo ||= seeds(30), 'uniform float t,px,uA; varying float k,a; void main(){ vec3 s=position; k=fract(t*(.13+.05*s.y)+s.x); vec3 p=vec3((s.y-.5)*.5+sin(t*.7+s.z*6.0)*k*.7+k*k*.9,k*(4.4+uA*1.8),(s.z-.5)*.4-k*k*4.2); a=uA*smoothstep(0.0,.1,k)*pow(1.0-k,1.35); vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(px*(.75+k*2.9)*(.7+s.y*.6)/-m.z,2.0,260.0); }', 'varying float k,a; uniform float uL; void main(){ float r=length(gl_PointCoord-.5)*2.0; gl_FragColor=vec4(mix(vec3(.05,.052,.055),vec3(.3,.33,.35),k)*uL,a*.62*smoothstep(1.0,.15,r)); }', { uL: { value: 1 } });
const sparks = () => points(sparkGeo ||= seeds(70), 'uniform float t,px,uA; varying float k; void main(){ vec3 s=position; k=fract(t*(1.1+s.y*.5)+s.x); float w=s.z*6.283; vec3 p=vec3(cos(w)*(.5+s.y)*1.5*k,(1.0+s.x*1.6)*k*1.5-3.4*k*k,sin(w)*(.5+s.y)*1.5*k); vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(px*.17/-m.z,2.0,9.0)*step(.02,uA); }', 'varying float k; uniform float uA; void main(){ float r=length(gl_PointCoord-.5)*2.0; gl_FragColor=vec4(mix(vec3(2.6,2.1,1.3),vec3(1.8,.5,.08),k)*smoothstep(1.0,.2,r)*(1.0-k)*uA,1.0); }', {}, true);

function scaffold(st, x, z0, z1, y0, y1, deepX = 0.6) {
  const n = Math.max(2, Math.round((z1 - z0) / 1.05)), L = Math.max(1, Math.round((y1 - y0) / 1.05)), dz = (z1 - z0) / n, dy = (y1 - y0) / L;
  for (let i = 0; i <= n; i++) for (const s of [0, 1]) st.add(cyl(0.035, 0.035, y1 - y0 + 0.45, TUBE, x + s * deepX, (y0 + y1) / 2 + 0.22, z0 + i * dz, 6));
  for (let j = 1; j <= L; j++) { const y = y0 + j * dy; st.add(box(deepX + 0.06, 0.05, z1 - z0 + 0.2, PLANK, x + deepX / 2, y, (z0 + z1) / 2, 0)); for (const s of [0, 1]) st.add(box(0.03, 0.03, z1 - z0, TUBE, x + s * deepX, y + 0.4, (z0 + z1) / 2, 0)); }
  for (let j = 0; j < L; j++) for (let i = 0; i < n; i++) if ((i + j) % 2 === 0) st.add(strut([x + deepX, y0 + j * dy, z0 + i * dz], [x + deepX, y0 + (j + 1) * dy, z0 + (i + 1) * dz], 0.022, TUBE));
  return [x + deepX / 2, y1, (z0 + z1) / 2];
}
// Schiffe liegen im Schwimmdock, alles andere bekommt nur ein Gerüst.
function yard(o, sec) {
  const g = new T.Group(), st = new T.Group(), h = o.h, at = [];
  if (h.type === 'docker') {
    const x = o.hx + 0.78, L = o.hz * 1.55, z = -o.hz * 0.06; for (const s of [-1, 1]) { st.add(box(0.56, 1.2, L, DOCK, s * x, -1.1, z, 0.06), box(0.62, 0.07, L + 0.06, PLANK, s * x, -0.47, z, 0)); for (let i = 0; i < 9; i++) st.add(box(0.05, 0.7, 0.1, DOCK, s * (x + 0.3), -0.85, z - L / 2 + 0.4 + i * (L - 0.8) / 8, 0)); for (const e of [-1, 1]) st.add(cyl(0.03, 0.04, 2.3, TUBE, s * x, 0.7, z + e * (L / 2 - 0.3), 6), box(0.22, 0.12, 0.22, sec ? WARN : LAMP, s * x, 1.88, z + e * (L / 2 - 0.3), 0)); }
    const f = z + L / 2; at.push(scaffold(st, x - 0.28, f - 3.3, f - 0.7, -0.44, 2.7, 0.55), scaffold(st, -x - 0.28, f - 3.3, f - 0.7, -0.44, 2.7, 0.55));
  } else if (h.type === 'proxmox') at.push(scaffold(st, o.hx + 0.12, o.hz - 3.4, o.hz - 0.2, -0.5, 4.2, 0.7));
  else if (h.type === 'storage') at.push(scaffold(st, o.hx - 0.35, -o.hz + 1.7, -o.hz + 4.6, 0.05, 2.3, 0.6));
  else at.push(scaffold(st, o.hx * 0.5, -0.9, 0.9, 0.02, Math.min(3.4, o.top + 0.4), 0.55));
  if (h.type !== 'docker') st.add(box(0.2, 0.14, 0.2, sec ? WARN : LAMP, at[0][0], at[0][1] + 0.62, at[0][2], 0)); g.add(bake(st)); return { g, at, sec };
}
// Lichterketten: durchhängende Schnüre zwischen Mast, Turm und Reling
const BULB = ['#ffd27a', '#ff5a4a', '#ffd27a', '#5ee08a', '#ffd27a', '#5cb8ff'].map((c) => new T.Color(c));
function chain(o) {
  const h = o.h, P = [], a = o.hx, b = o.hz, L = (p, q, s) => P.push([p, q, s]);
  if (h.type === 'docker') { L([0, 1.55, b - 1.1], [0.6, 5.35, -b + 1.6], 1.1); L([0.6, 5.35, -b + 1.6], [0, 1.2, -b + 0.15], 0.25); for (const s of [-1, 1]) for (let i = 0, n = Math.max(2, Math.round((2 * b - 3.4) / 3)); i < n; i++) L([s * 1.76, 0.46, -b + 0.5 + i * (2 * b - 3.4) / n], [s * 1.76, 0.46, -b + 0.5 + (i + 1) * (2 * b - 3.4) / n], 0.26); }
  else if (h.type === 'proxmox') { const t = [-1.2, 9, -b + 1.7]; for (const x of [-1, 1]) for (const z of [-1, 1]) L(t, [x * a, 3.5, z * b], 0.9); L([-a, 3.5, b], [a, 3.5, b], 0.35); for (const x of [-1, 1]) L([x * a, 3.5, -b], [x * a, 3.5, b], 0.4); }
  else if (h.type === 'storage') { const t = [1.4, 2.6, -b + 0.9]; L(t, [a - 0.2, 0.5, b - 0.3], 0.5); L(t, [-a + 0.2, 0.5, b - 0.3], 0.5); L([-a + 0.2, 0.5, b - 0.3], [a - 0.2, 0.5, b - 0.3], 0.25); L(t, [-a + 0.2, 0.5, -b + 0.3], 0.3); }
  else { const y = h.kind === 'router' ? 4.7 : o.tag - 0.7, n = 6; for (let i = 0; i < n; i++) { const w = i / n * 6.283; L([0, y, 0], [Math.cos(w) * a, h.kind === 'router' ? -0.3 : 0.25, Math.sin(w) * a], 0.4); } }
  const pos = [], col = [], ln = []; let i = 0; for (const [p, q, s] of P) { const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), n = Math.max(3, Math.round(d / 0.42)); let l = null; for (let k = 0; k <= n; k++) { const u = k / n, v = [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u - Math.sin(u * Math.PI) * s, p[2] + (q[2] - p[2]) * u]; if (l) ln.push(...l, ...v); l = v; if (k) { pos.push(...v); const c = BULB[i++ % BULB.length]; col.push(c.r, c.g, c.b); } } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('c', new T.Float32BufferAttribute(col, 3)); const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(ln, 3)); const wire = new T.LineSegments(lg, new T.LineBasicMaterial({ color: '#22322f' })); wire.material.userData.own = true;
  const p = points(g, 'attribute vec3 c; uniform float t,px,uA; varying vec3 q; void main(){ q=c*(.62+.38*sin(t*2.3+position.x*9.0+position.z*5.0+position.y*7.0))*uA; vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(px*.42/-m.z,3.0,20.0); }', 'varying vec3 q; void main(){ float r=length(gl_PointCoord-.5)*2.0; gl_FragColor=vec4(q*(smoothstep(.42,.2,r)*1.9+exp(-r*r*5.0)*.5)*smoothstep(1.0,.7,r),1.0); }', {}, true), all = new T.Group(); all.add(wire, p); all.bulbs = p; return all;
}

/** Einmal je Bild und Host. c: { time, H, calm, low, light, yard, lights } */
export function hostFx(o, dt, c) {
  const h = o.h, on = h.online !== false && !h.asleep, f = o.fx || (o.fx = { y0: o.y, a: 0, hot: 0 }), e = c.calm || f.new === undefined ? 1 : 1 - Math.exp(-dt * 0.7); f.new = 1;
  o.y += (f.y0 + deep(h) - o.y) * e; const lift = f.y0 - o.y; if (o.tape) o.tape.g.position.y = lift;
  // Rauch ab 60 % CPU, bei Bohrinseln an der Fackel
  f.a += ((on && !c.calm && h.cpu != null ? clamp((h.cpu - 58) / 34, 0, 1) : 0) - f.a) * e; if (f.a > 0.02 && !f.smoke) { f.smoke = smoke(); if (o.flame) f.smoke.position.copy(o.flame.position).y += 0.5; else if (h.type === 'docker') f.smoke.position.set(-0.7, 4.6, -o.hz + 1.1); else f.smoke.position.set(0, h.type === 'storage' ? 1.2 : o.top, h.type === 'storage' ? -o.hz + 0.9 : 0); o.g.add(f.smoke); }
  if (f.smoke) { f.smoke.visible = f.a > 0.02; const u = f.smoke.material.uniforms; u.t.value = c.time; u.px.value = c.H; u.uA.value = f.a; u.uL.value = 0.5 + 0.9 * c.light; }
  f.hot += ((on && h.temp != null ? clamp((h.temp - 62) / 22, 0, 1) : 0) - f.hot) * e;
  // Werft: offene Updates; Funken, solange welche eingespielt werden
  const want = c.yard && on && (h.ups > 0 || h.fixing) ? (h.sec > 0 ? 2 : 1) : 0; if ((f.want || 0) !== want) { if (f.dock) toss(f.dock.g); f.dock = null; f.want = want; if (want) { f.dock = yard(o, want > 1); o.g.add(f.dock.g); } }
  if (f.dock) { if (h.type === 'docker') f.dock.g.position.y = lift; const s = h.fixing && !c.calm; if (s && !f.dock.sp) { f.dock.sp = sparks(); f.dock.g.add(f.dock.sp); } if (f.dock.sp) { const u = f.dock.sp.material.uniforms, i = Math.floor(c.time / 1.7), p = f.dock.at[i % f.dock.at.length], w = (c.time / 1.7) % 1; f.dock.sp.visible = !!s; f.dock.sp.position.set(p[0], p[1] - 0.4 - rnd(i) * 1.3, p[2] + (rnd(i + 9) - 0.5) * 2); u.t.value = c.time; u.px.value = c.H; u.uA.value = w < 0.72 ? 1 : 0; } }
  const li = c.lights && on; if (li && !f.chain) { f.chain = chain(o); o.g.add(f.chain); } if (f.chain) { f.chain.visible = !!li; const u = f.chain.bulbs.material.uniforms; u.t.value = c.calm ? 0 : c.time; u.px.value = c.H; u.uA.value = 1.15 - 0.45 * clamp((c.light - 0.7) / 0.6, 0, 1); }
}

// ---------- Hitze: Beim Ausgeben des Bildes flimmert die Luft über heißen Geräten.
export const finalPass = (a, b) => shader({ uniforms: { a: { value: a }, b: { value: b }, hs: { value: [0, 1, 2, 3].map(() => new T.Vector4()) }, hn: { value: 0 }, t: { value: 0 }, asp: { value: 1 } }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.0,1.0); }', fragmentShader: 'varying vec2 v; uniform sampler2D a,b; uniform vec4 hs[4]; uniform int hn; uniform float t,asp; void main(){ vec2 u=v; for(int i=0;i<4;i++){ if(i>=hn) break; vec4 h=hs[i]; vec2 d=(v-h.xy)*vec2(asp,1.0)/h.z; float f=h.w*exp(-dot(d,d)*1.3)*smoothstep(-1.2,-.1,d.y); vec2 q=d*vec2(7.0,5.0); u+=f*min(h.z,.16)*.03*vec2(sin(q.y*2.6-t*6.5+sin(q.x*1.7+t*1.3)*1.4),.6*cos(q.y*2.1-t*5.1+q.x*1.9))/vec2(asp,1.0); } gl_FragColor=vec4(texture2D(a,u).rgb+texture2D(b,u).rgb,1.0); }' });
const hv = new T.Vector3();
export function heat(m, objs, cam, time) {
  const u = m.uniforms; let n = 0; const f = 1 / Math.tan(cam.fov * Math.PI / 360); for (const o of objs) { if (n > 3 || !(o.fx?.hot > 0.02) || !o.g.visible) continue; hv.set(0, o.top + 1.3, o.mz || 0).applyMatrix4(o.g.matrixWorld); const d = hv.distanceTo(cam.position); hv.project(cam); if (hv.z > 1) continue; u.hs.value[n++].set(hv.x * 0.5 + 0.5, hv.y * 0.5 + 0.5, Math.max(1.6, o.hx * 0.9) * f / d * 0.5, o.fx.hot); } u.hn.value = n; u.t.value = time; u.asp.value = cam.aspect;
}

// ---------- Tiere
const lathe = (r, L) => { const n = r.length - 1, g = new T.LatheGeometry(r.map((x, i) => new T.Vector2(x, (i / n - 0.5) * L)), 14); g.rotateX(Math.PI / 2); return g; };
const fin = (pts, d = 0.05) => { const s = new T.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); return new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2); };
const upright = (g) => g.rotateY(-Math.PI / 2), flat = (g) => g.rotateX(Math.PI / 2);
const dolphinGeo = () => flatten([lathe([0.01, 0.07, 0.15, 0.24, 0.31, 0.33, 0.3, 0.22, 0.1, 0.07, 0.02], 2.6).scale(0.92, 1, 1), upright(fin([[-0.3, 0.26], [0.18, 0.26], [-0.3, 0.72]])), flat(fin([[0, -1.1], [0.55, -1.5], [0.12, -1.38], [0, -1.32], [-0.12, -1.38], [-0.55, -1.5]])), ...[-1, 1].map((s) => flat(fin([[s * 0.24, 0.5], [s * 0.75, 0.05], [s * 0.26, 0.2]])).translate(0, -0.12, 0))]);
const sharkGeo = () => flatten([lathe([0.02, 0.08, 0.18, 0.3, 0.38, 0.4, 0.36, 0.26, 0.14, 0.03], 3.4), upright(fin([[-0.32, 0.3], [0.42, 0.3], [-0.42, 1.15], [-0.3, 0.6]], 0.07)), upright(fin([[-1.55, 0], [-2.2, 0.95], [-1.95, 0.1], [-2.05, -0.5]], 0.06)), ...[-1, 1].map((s) => flat(fin([[s * 0.3, 0.6], [s * 1.05, -0.1], [s * 0.3, 0.1]])).translate(0, -0.12, 0))]);

export function createWorld(scene, sea) {
  const u = sea.uniforms, q = new T.Object3D(), made = {}, get = (k, f) => made[k] || (made[k] = f()), free = (x, z, put, r) => { let m = 1; for (const p of put) { const d = Math.hypot(x - p.x, z - p.z) - Math.max(p.o.hx, p.o.hz) - r; m = Math.min(m, clamp(d / 1.6, 0, 1)); } return m; };
  // Spritzer, wo etwas ins Wasser taucht
  const rings = () => get('rings', () => [0, 1, 2, 3, 4, 5].map(() => { const m = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), shader({ transparent: true, depthWrite: false, uniforms: { k: { value: 1 } }, vertexShader: 'varying vec2 v; void main(){ v=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec2 v; uniform float k; void main(){ float r=length(v),w=.16+.1*k; float a=smoothstep(w,.0,abs(r-(.25+k*.55)))+smoothstep(.45,.0,r)*(1.0-k); gl_FragColor=vec4(.78,.9,.94,a*pow(1.0-k,1.3)*.8); }' })); m.renderOrder = 2; m.visible = false; m.t = 9; scene.add(m); return m; })); let ri = 0;
  const splash = (x, z, s = 1) => { const m = rings()[ri++ % 6]; m.t = 0; m.s = s; m.position.set(x, -0.78, z); };

  // Eisschollen treiben mit der Strömung. Rund um die Hosts bleibt das Wasser frei.
  function ice(c) {
    if (!c.ice) { if (made.ice) made.ice.visible = false; return; }
    const N = 110, m = get('ice', () => { const l = []; for (let v = 0; v < 1; v++) { const s = new T.Shape(), n = 9; for (let i = 0; i < n; i++) { const a = i / n * 6.283, r = 0.78 + rnd(i + 5) * 0.34; if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r); } l.push(new T.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.04, bevelSegments: 1 }).rotateX(-Math.PI / 2)); } const i = new T.InstancedMesh(l[0], steel('#b9d2dc', 0.75, 0), N); i.frustumCulled = false; scene.add(i); return i; }), S = c.span * 2, n = c.low ? 45 : N; m.visible = true; m.count = n; const ox = u.uOff.value.x, oz = u.uOff.value.y, wrap = (v) => ((v % S) + S) % S;
    for (let i = 0; i < n; i++) { const cl = Math.floor(i / 5), bx = rnd(cl) * S + (rnd(i + 40) - 0.5) * 9, bz = rnd(cl + 77) * S + (rnd(i + 90) - 0.5) * 9, x = c.x - c.span + wrap(bx - ox - c.x), z = c.z - c.span + wrap(bz - oz - c.z), k = 0.35 + rnd(i + 11) ** 2 * 1.25, ed = Math.min(1, (c.span - Math.max(Math.abs(x - c.x), Math.abs(z - c.z))) / 6), f = free(x, z, c.put, 0.9 + k) * Math.max(0, ed); q.position.set(x, -0.98 + swell(u, x, z), z); q.rotation.set(Math.sin(c.time * 0.7 + i) * 0.03, i * 1.7 + c.time * 0.012 * (i % 3 - 1), Math.cos(c.time * 0.6 + i) * 0.03); q.scale.set(k * f + 0.001, f + 0.001, k * f * (0.7 + rnd(i + 3) * 0.5) + 0.001); q.updateMatrix(); m.setMatrixAt(i, q.matrix); } m.instanceMatrix.needsUpdate = true;
  }

  // Möwen kreisen, Delfine springen in Gruppen. Beide zeigen sich nur, wenn alles ruhig ist.
  let ease = 0, pod = null, podAt = 3;
  function animals(c, dt) {
    ease += ((c.life && !c.rough && !c.calm ? 1 : 0) - ease) * (1 - Math.exp(-dt * 0.8)); const N = 7; if (ease < 0.01 && !made.gulls) return;
    const g = get('gulls', () => { const geo = new T.BufferGeometry(), w = [[0, 0, 0.16], [0.55, 0, 0.06], [0, 0, -0.14], [0.55, 0, 0.06], [0.5, 0, -0.16], [0, 0, -0.14], [0.55, 0, 0.06], [1.25, 0, -0.2], [0.5, 0, -0.16]], b = [[0, 0.03, 0.42], [0.08, 0, 0], [-0.08, 0, 0], [0.08, 0, 0], [0, 0.02, -0.42], [-0.08, 0, 0]]; geo.setAttribute('position', new T.Float32BufferAttribute([...w, ...w.map(([x, y, z]) => [-x, y, z]), ...b].flat(), 3)); const i = new T.InstancedMesh(geo, shader({ side: T.DoubleSide, uniforms: { t: { value: 0 }, uL: { value: 1 } }, vertexShader: 'uniform float t; varying float s; void main(){ vec3 p=position; float f=instanceMatrix[3].y*3.0,g=smoothstep(-.2,.5,sin(t*.55+f)),a=sin(t*7.5+f)*.55*g+.12,x=abs(p.x); p.y+=x*a+max(0.0,x-.55)*(sin(t*7.5+f-.8)*.5*g-.18); s=.72+.28*a+(x>.95?-.45:0.0); gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,1.0); }', fragmentShader: 'varying float s; uniform float uL; void main(){ gl_FragColor=vec4(vec3(.82,.88,.9)*s*uL,1.0); }' }), N); i.frustumCulled = false; scene.add(i); return i; });
    g.visible = ease > 0.01; if (g.visible) { g.material.uniforms.t.value = c.time; g.material.uniforms.uL.value = 0.35 + 0.6 * c.light; for (let i = 0; i < N; i++) { const s = i % 2 ? 1 : -1, a = c.time * (0.19 + i * 0.013) * s + i * 1.9, r = 7 + i * 2.3 + Math.sin(c.time * 0.23 + i) * 2.5, cx = c.x + Math.sin(i * 2.4) * c.span * 0.22, cz = c.z + Math.cos(i * 2.4) * c.span * 0.22; q.position.set(cx + Math.cos(a) * r, 7 + i * 0.7 + Math.sin(c.time * 0.4 + i * 2) * 1.1 + (1 - ease) * 26, cz + Math.sin(a) * r); q.rotation.set(0, Math.atan2(-Math.sin(a) * s, Math.cos(a) * s), -s * 0.35, 'YXZ'); q.scale.setScalar(0.85); q.updateMatrix(); g.setMatrixAt(i, q.matrix); } g.instanceMatrix.needsUpdate = true; }
    const D = get('dolphins', () => { const geo = dolphinGeo(), m = steel('#7d98a5', 0.28, 0.1); return [0, 1, 2].map(() => { const d = new T.Mesh(geo, m); d.visible = false; scene.add(d); return d; }); });
    if (podAt > c.time + 30) podAt = c.time + 3; if (!pod && ease > 0.6 && c.time > podAt) { for (let i = 0; i < 14 && !pod; i++) { const a = Math.random() * 6.283, r = c.span * (0.12 + Math.random() * 0.45), x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, w = Math.random() * 6.283, dx = Math.sin(w), dz = Math.cos(w); if ([0, 5, 10, 15].every((s) => free(x + dx * s, z + dz * s, c.put, 2.4) > 0.9)) pod = { t: 0, x, z, dx, dz, w, in: {} }; } podAt = c.time + 5; }
    if (pod) { pod.t += dt; let live = false; D.forEach((d, i) => { const t = (pod.t - i * 0.42) / 1.45, n = Math.floor(t), k = t - n; d.visible = n >= 0 && n < 3; if (n < 3) live = true; if (!d.visible) return; const s = (n + k) * 5.1, o = (i - 1) * 1.5, x = pod.x + pod.dx * s + pod.dz * o, z = pod.z + pod.dz * s - pod.dx * o, H = 2.5 + (i % 2) * 0.4; d.position.set(x, -1.75 + Math.sin(k * Math.PI) * H, z); d.rotation.set(-Math.atan2(Math.cos(k * Math.PI) * Math.PI * H, 5.1), pod.w, 0, 'YXZ'); d.scale.setScalar(0.95); const f = i + ':' + n; if (k > 0.14 && !pod.in[f]) { pod.in[f] = 1; splash(x, z, 0.8); } if (k > 0.86 && pod.in[f] === 1) { pod.in[f] = 2; splash(x, z, 1.15); } }); if (!live) { pod = null; podAt = c.time + 7 + Math.random() * 9; } }
  }

  // Blockierte DNS-Anfragen: Haie schwimmen auf den Filter zu und prallen am Netz ab.
  let site = null, bump = 0, bumpA = 0; const last = [];
  function sharks(c, dt) {
    const p = c.life && c.bad > 0 && !c.calm && (c.put.find((x) => x.o.h.kind === 'pi') || c.put.find((x) => x.o.h.units?.some((y) => /adguard|pi-?hole/i.test(y.n)))); if (made.net) made.net.visible = !!p; if (made.sharks) made.sharks.forEach((s) => { s.visible = false; }); if (!p || p.o.h.online === false) { if (made.net) made.net.visible = false; return; }
    const key = p.o.h.id + '|' + c.put.length + '|' + Math.round(p.x) + '|' + Math.round(p.z), R = Math.max(p.o.hx, p.o.hz) + 2.3; if (site?.key !== key) { let best = -1, a = 0; for (let i = 0; i < 24; i++) { const w = i / 24 * 6.283; let f = 99; for (const x of c.put) if (x !== p) for (const r of [R + 1, R + 5, R + 9]) f = Math.min(f, Math.hypot(p.x + Math.cos(w) * r - x.x, p.z + Math.sin(w) * r - x.z) - Math.max(x.o.hx, x.o.hz)); f = Math.min(f, 7) + Math.abs(Math.cos(w) * (c.cz - p.z) - Math.sin(w) * (c.cx - p.x)) / Math.hypot(c.cx - p.x, c.cz - p.z || 1) * 2 - Math.max(0, Math.cos(w) * (c.cx - p.x) + Math.sin(w) * (c.cz - p.z)) / Math.hypot(c.cx - p.x, c.cz - p.z || 1) * 5; if (f > best) { best = f; a = w; } } site = { key, a, R }; if (made.net) { scene.remove(made.net); made.net.traverse((o) => o.geometry?.dispose()); made.net = null; } }
    const net = get('net', () => { const g = new T.Group(), st = new T.Group(), A = 0.95, B = steel('#d8641f', 0.6, 0), W = steel('#c8d2d2', 0.6, 0); for (let i = 0; i <= 12; i++) { const w = -A + i / 12 * 2 * A; st.add(cyl(0.17, 0.17, 0.3, i % 2 ? B : W, Math.cos(w) * R, -0.74, Math.sin(w) * R, 10)); if (i % 4 === 0) st.add(cyl(0.04, 0.04, 1.3, W, Math.cos(w) * R, -0.2, Math.sin(w) * R, 6)); } g.add(bake(st)); const cg = new T.CylinderGeometry(R, R, 1, 40, 1, true, Math.PI / 2 - A, 2 * A), m = new T.Mesh(cg, shader({ transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { uB: { value: new T.Vector2() } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec2 v; uniform vec2 uB; void main(){ vec2 q=v*vec2(44.0,5.0); q=vec2(q.x+q.y,q.x-q.y); vec2 f=abs(fract(q)-.5); float l=smoothstep(.36,.5,max(f.x,f.y)),h=uB.y*exp(-pow((v.x-uB.x)*9.0,2.0)); gl_FragColor=vec4(mix(vec3(.5,.72,.76),vec3(1.0,.42,.1),clamp(h*1.4,0.0,1.0))*(1.0+h*1.2),l*(.42+h*.6)+h*.25); }' })); m.position.y = -0.42; m.renderOrder = 2; g.add(m); g.mesh = m; scene.add(g); return g; });
    net.visible = true; net.position.set(p.x, 0, p.z); net.rotation.y = -site.a; bump = Math.max(0, bump - dt * 0.9); net.mesh.material.uniforms.uB.value.set(bumpA, bump);
    const S = get('sharks', () => { const geo = sharkGeo(), m = steel('#5d7480', 0.35, 0.15); return [0, 1, 2, 3].map(() => { const s = new T.Mesh(geo, m); scene.add(s); return s; }); }), n = clamp(Math.round(c.bad / 9), 1, 4);
    const at = (i, k) => { const w = site.a + ((i * 0.37) % 1 - 0.5) * 1.1, s = i % 2 ? 1 : -1, far = R + 11, near = R + 1.7; let r, a; if (k < 0.5) { const j = k * 2; r = far + (near - far) * j; a = w + Math.sin(j * 5 + i) * 0.05 * (1 - j); } else { const j = (k - 0.5) * 2, o = 1 - (1 - j) ** 1.6; r = near + (far - near) * o; a = w + s * 0.55 * Math.min(1, j * 1.5); } return [p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, a]; };
    for (let i = 0; i < n; i++) { const k = (c.time / (11 + i * 1.7) + i * 0.29) % 1, [x, z] = at(i, k), [x1, z1] = at(i, Math.min(1, k + 0.012)), s = S[i], edge = Math.min(1, k * 9, (1 - k) * 9) * free(x, z, c.put.filter((y) => y !== p), 1.2); if (last[i] < 0.5 && k >= 0.5) { const a = at(i, 0.5)[2] - site.a; bump = 1; bumpA = 0.5 - a / 1.9; splash(x, z, 1.5); } last[i] = k; s.visible = edge > 0.02; s.position.set(x, -1.06 - (1 - edge) * 1.6 + swell(u, x, z), z); const w = Math.atan2(x1 - x, z1 - z); s.w = s.w === undefined || Math.abs(k - 0.02) < 0.01 ? w : s.w + Math.atan2(Math.sin(w - s.w), Math.cos(w - s.w)) * (1 - Math.exp(-dt * 7)); s.rotation.set(0, s.w + Math.sin(c.time * 5 + i) * 0.1, Math.sin(c.time * 2.5 + i) * 0.06, 'YXZ'); }
  }

  // Feuerwerk: jede Rakete steigt, platzt und verglüht im Grafikchip.
  const NB = 7, NP = 130; let nb = 0, nextB = 0; const fv = new T.Vector3();
  function fire(c) {
    if (!c.fire || c.calm) { if (made.fire) made.fire.visible = false; return; }
    const m = get('fire', () => { const d = new Float32Array(NB * NP * 3), b = new Float32Array(NB * NP), g = new T.BufferGeometry(); for (let i = 0; i < NB * NP; i++) { const y = 1 - 2 * ((i % NP) + 0.5) / NP, r = Math.sqrt(1 - y * y), a = i * 2.39996, s = 0.86 + rnd(i) * 0.2; d.set([Math.cos(a) * r * s, y * s, Math.sin(a) * r * s], i * 3); b[i] = Math.floor(i / NP); } g.setAttribute('position', new T.BufferAttribute(d, 3)); g.setAttribute('b', new T.BufferAttribute(b, 1)); const p = points(g, `attribute float b; uniform float t,px; uniform vec4 uB[${NB}]; uniform vec4 uC[${NB}]; varying vec4 c; void main(){ int i=int(b+.5); vec4 B=uB[i]; float a=t-B.w,s=fract(position.x*71.3+position.y*13.7); vec3 p; float z=.62; if(a<0.0){ float k=clamp(-a/1.1,0.0,1.0); p=B.xyz-vec3(sin(s*9.0)*.05,k*k*13.0+s*1.6,0.0); c=vec4(vec3(1.0,.72,.38)*(1.0-s),step(-1.1,a)*step(s,.24)*.9); z=.34; } else { p=B.xyz+position*uC[i].w*(1.0-exp(-a*2.1))-vec3(0.0,a*a*.75,0.0); float f=exp(-a*1.35)*step(a,3.4); c=vec4(mix(vec3(1.0,.95,.85),uC[i].rgb,clamp(a*2.6,0.0,1.0))*(1.0+.5*sin(t*31.0+s*40.0)*smoothstep(.7,1.6,a)),f); } vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(px*z/-m.z,2.0,13.0); }`, 'varying vec4 c; void main(){ float r=length(gl_PointCoord-.5)*2.0; gl_FragColor=vec4(c.rgb*c.a*(smoothstep(.6,.1,r)*2.0+exp(-r*r*4.0)*.4)*smoothstep(1.0,.7,r),1.0); }', { uB: { value: Array.from({ length: NB }, () => new T.Vector4(0, 0, 0, -99)) }, uC: { value: Array.from({ length: NB }, () => new T.Vector4()) } }, true); scene.add(p); return p; });
    m.visible = true; const w = m.material.uniforms; w.t.value = c.time; w.px.value = c.H; w.uB.value.forEach((b) => { if (b.w > c.time + 9) b.w = -99; }); if (nextB > c.time + 20) nextB = 0; if (c.time < nextB) return; nextB = c.time + (c.fire > 0.9 ? 0.45 + Math.random() * 0.5 : 2.4 + Math.random() * 3.2);
    c.cam.getWorldDirection(fv); fv.y = 0; fv.normalize(); const s = (Math.random() - 0.5) * c.span * 1.05, d = c.span * (0.1 + Math.random() * 0.45), col = new T.Color().setHSL([0.02, 0.09, 0.13, 0.36, 0.5, 0.58, 0.78, 0.92][Math.floor(Math.random() * 8)], 0.95, 0.56), i = nb++ % NB; w.uB.value[i].set(c.x + fv.x * d - fv.z * s, c.sky + Math.random() * c.sky * 0.55, c.z + fv.z * d + fv.x * s, c.time + 1.1); w.uC.value[i].set(col.r, col.g, col.b, 4.2 + Math.random() * 3);
  }
  return {
    /** c: { time, H, x, z, span, cx, cz, put: [{o, x, z}], calm, low, light, rough, life, bad, ice, fire, cam, sky } */
    tick(c, dt) { ice(c); animals(c, dt); sharks(c, dt); fire(c); if (made.rings) for (const m of made.rings) { m.t += dt; const k = m.t / 1.3; m.visible = k < 1; m.material.uniforms.k.value = clamp(k, 0, 1); m.scale.setScalar(m.s * (0.7 + k * 1.1) || 1); } }
  };
}

// ---------- Umzug: Ein flacher Prahm bringt das Stück von einem Host zum anderen.
export function createFerry(scene, hullGeo) {
  const g = new T.Group(), st = new T.Group(), H = steel('#22343c', 0.55, 0.4), W = steel('#c5cfd0', 0.5, 0.2), B = steel('#4a7280', 0.6, 0.3), crate = new T.Group(); st.add(new T.Mesh(hullGeo(5.6, 2.1, 0.8, 1.2), H), box(1.95, 0.05, 4, PLANK, 0, 0.05, -0.3, 0), box(1.2, 0.95, 0.85, W, 0, 0.5, -2.1), box(1.1, 0.24, 0.03, LAMP, 0, 0.72, -1.66, 0), box(1.4, 0.07, 1.05, H, 0, 1, -2.1, 0), cyl(0.09, 0.11, 0.5, H, 0.35, 1.25, -2.3, 10)); g.add(bake(st)); crate.add(box(1.15, 1, 2.1, B, 0, 0.58, 0.1)); for (const x of [-0.59, 0.59]) for (let i = 0; i < 7; i++) crate.add(box(0.03, 0.84, 0.12, H, x, 0.58, -0.8 + i * 0.3, 0)); g.add(bake(crate)); g.visible = false; scene.add(g);
  return { g, put(x, y, z, ry, k) { g.visible = k > 0.02; g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(Math.max(0.02, k)); } };
}

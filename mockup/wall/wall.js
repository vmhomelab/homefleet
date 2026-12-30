// Wandbildschirm: Die Kamera fährt eine Rundreise durch die Flotte. Nur lesen, keine Bedienung nötig.
import * as T from './three.js';
import { build, pack, shader, makeSea } from './scene.js';
import { N, LAND } from './land.js';
const $ = (s) => document.querySelector(s), esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), de = (n, d = 0) => Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k, smooth = (k) => k * k * (3 - 2 * k), still = matchMedia('(prefers-reduced-motion: reduce)');
const q = new URLSearchParams(location.search), STAY = Number(q.get('stay')) || 15, FADE = 1.5;

// ---------- Daten
let S = { hosts: [], problems: [], svc: [] }, stops = [];
const svc = (t) => S.svc.find((v) => v.type === t && v.data)?.data, host = (id) => S.hosts.find((h) => h.id === id), alarms = () => S.problems.filter((p) => p.sev === 3 && !p.ack), alarmOf = (id) => alarms().find((p) => p.host === id);
async function load() { S = await (await fetch('/api/state')).json(); plan(); status(); if (cur && !fade) paint(); }
function plan() {
  const by = (t) => S.hosts.filter((h) => h.type === t).sort((a, b) => (b.units?.length || 0) - (a.units?.length || 0)), D = by('docker'), P = by('proxmox'), l = [];
  // Schiffe und Inseln wechseln sich ab, in der Mitte kommt die Weltkugel, am Ende die ganze Flotte.
  for (let i = 0; i < Math.max(D.length, P.length); i++) { if (D[i]) l.push({ id: D[i].id, kind: 'ship' }); if (P[i]) l.push({ id: P[i].id, kind: 'rig' }); }
  if (svc('unifi') || svc('adguard') || svc('pihole')) l.splice(Math.ceil(l.length / 2), 0, { id: 'Network', kind: 'globe' });
  by('storage').forEach((h) => l.push({ id: h.id, kind: 'tank' })); S.hosts.filter((h) => h.kind === 'printer').forEach((h) => l.push({ id: h.id, kind: 'buoy' })); l.push({ id: 'Fleet', kind: 'fleet' });
  const k = l.map((x) => x.id + (alarmOf(x.id) ? '!' : '')).join(); if (k === plan.k) return; plan.k = k; stops = l;
  $('#route').innerHTML = stops.map((x) => `<span class="${alarmOf(x.id) ? 'hot' : ''}">${esc(x.id)}</span>`).join('') + '<svg aria-hidden="true" viewBox="0 0 60 24"><path d="M2 14h50l6-5-5 13H8zM6 13V3h7v10zM17 13V6h8v7zM26 13V6h8v7zM35 13V6h8v7z"/></svg>';
}
function status() {
  const a = alarms(), up = S.hosts.filter((h) => h.online !== false).length; document.body.classList.toggle('bad', !!a.length);
  $('#status').innerHTML = `<i></i>${a.length ? (a.length === 1 ? '1 problem' : a.length + ' problems') : `${up} of ${S.hosts.length} online`}`;
}
const clock = () => { const d = new Date(); $('#time').textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); $('#date').textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); }; clock(); setInterval(clock, 5000);

// ---------- Texte zu jedem Halt
const stat = (n, unit, label, fill, warn) => `<div class="st ${warn ? 'w' : ''}"><b>${n}${unit ? `<small>${unit}</small>` : ''}</b>${fill == null ? '' : `<i><u style="width:${clamp(fill, 0, 100)}%"></u></i>`}<span>${label}</span></div>`;
const trio = (h) => ['cpu', 'ram', 'disk'].filter((k) => h[k] != null).map((k) => stat(de(h[k]), '%', { cpu: 'CPU', ram: 'RAM', disk: 'Storage' }[k], h[k], h[k] >= 85)).join('');
const bars = (t, l, f, max) => `<section class="list"><h2>${t}</h2>${l.map((u) => `<div class="row ${u.bad ? 'warn' : ''}"><span>${esc(u.n)}</span><i><u style="width:${clamp(f(u) / max * 100, 1, 100)}%"></u></i><b>${de(f(u), max < 20 ? 1 : 0)}%</b></div>`).join('')}</section>`;
const top = (h, n) => { const l = (h.units || []).filter((u) => u.st === 'run' && u.k !== 'disk').sort((a, b) => b.cpu - a.cpu).slice(0, n); return [l, Math.max(5, ...l.map((u) => u.cpu)) * 1.05]; };
const ago = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const minor = (id) => { const p = S.problems.find((x) => x.host === id && !x.ack && x.sev < 3); return p ? `<p class="what note">${esc(p.text)}</p>` : ''; };
const HTML = {
  ship: (h) => { const [l, m] = top(h, 4), run = h.units.filter((u) => u.st === 'run').length; return `<h1>${esc(h.id)}</h1><p class="what">${plural(run, 'container')} on board${h.on ? ', runs on ' + esc(h.on) : ''}</p>${minor(h.id)}<div class="foot"><div class="stats">${trio(h)}${h.ups != null ? stat(h.ups, '', h.ups === 1 ? 'Update' : 'Updates') : ''}</div>${l.length ? bars('Busiest containers', l, (u) => u.cpu, m) : ''}</div>`; },
  rig: (h) => { const [l, m] = top(h, 5); return `<div class="col"><div><h1>${esc(h.id)}</h1><p class="what">Proxmox node with ${plural(h.units.length, 'guest')}</p>${minor(h.id)}</div>${bars('VMs and containers by CPU', l, (u) => u.cpu, m)}<div class="stats">${trio(h)}</div></div>`; },
  tank: (h) => `<h1>${esc(h.id)}</h1><p class="what">Storage with ${plural(h.units.filter((u) => u.n !== 'System').length || h.units.length, 'disk')}</p>${minor(h.id)}<div class="foot"><div class="stats">${trio(h)}</div>${bars('Disk usage', h.units, (u) => u.fill, 100)}</div>`,
  buoy: (h) => { const p = svc('printbuddy')?.printers.find((x) => x.n === h.id) || svc('printbuddy')?.printers[0]; if (!p) return `<h1>${esc(h.id)}</h1><p class="what">3D printer</p>`; const w = p.state === 'printing'; return `<h1>${esc(h.id)}</h1><p class="what">${w ? 'Printing ' + esc(p.job) : p.state === 'paused' ? 'Paused' : 'Ready for the next print'}</p><div class="foot"><div class="stats">${w ? stat(de(p.pct), '%', `Layer ${p.layer} of ${p.layers}`, p.pct) + stat(p.left >= 60 ? Math.floor(p.left / 60) + ':' + String(Math.floor(p.left % 60)).padStart(2, '0') : Math.round(p.left), p.left >= 60 ? 'h' : 'min', 'Time left') : ''}${stat(de(p.nozzle), '°C', 'Nozzle')}${stat(de(p.bed), '°C', 'Bed')}</div></div>`; },
  globe: () => { const u = svc('unifi'), F = ['adguard', 'pihole'].map(svc).filter(Boolean), t = F.reduce((s, f) => s + f.total, 0), b = F.reduce((s, f) => s + f.blocked, 0), w = u?.devices.find((d) => d.role === 'router');
    return `${u ? `<section class="col"><div><h1>Network</h1><p class="what">${u.devices.filter((d) => d.on).length} of ${u.devices.length} UniFi devices online</p></div><div class="pair">${w ? stat(de(w.rx / 1e6), 'Mbit/s', 'Download') + stat(de(w.tx / 1e6), 'Mbit/s', 'Upload') : ''}${stat(de(u.clients), '', 'Clients')}${stat(de(u.devices.flatMap((d) => d.ports || []).filter((x) => x.on).length), '', 'Ports in use')}</div></section>` : '<section class="col"></section>'}
    ${F.length ? `<section class="col"><div><h1>DNS filters</h1><p class="what">${['adguard', 'pihole'].filter(svc).map((x) => ({ adguard: 'AdGuard', pihole: 'Pi-hole' })[x]).join(' and ')}, 24 hours</p></div><div><canvas id="dns" role="img" aria-label="Queries per hour"></canvas><div class="pair">${stat(de(t), '', '<i class="key" style="width:1rem;height:1rem;margin:0 .6rem 0 0;background:var(--cy);display:inline-block;border-radius:.25rem"></i>Queries')}${stat(de(t ? b / t * 100 : 0, 1), '%', '<i class="key" style="width:1rem;height:1rem;margin:0 .6rem 0 0;background:var(--hot);display:inline-block;border-radius:.25rem"></i>Blocked')}</div></div></section>` : ''}`; },
  fleet: () => { const U = S.hosts.flatMap((h) => (h.units || []).filter((u) => u.k !== 'disk' && !host(u.n))), st = svc('proxmox')?.storage || [], free = st.reduce((s, x) => s + x.total - x.used, 0), ups = S.hosts.reduce((s, h) => s + (h.ups || 0), 0), open = S.problems.filter((p) => !p.ack && p.sev === 2).length;
    return `<h1>The whole fleet</h1><p class="what">${alarms().length ? esc(alarms()[0].text) : open ? `Running, with ${plural(open, 'warning')}` : 'Everything is reachable'}</p><div class="foot"><div class="stats">${stat(S.hosts.filter((h) => h.online !== false).length, '/' + S.hosts.length, 'Hosts online')}${stat(U.filter((u) => u.st === 'run').length, '', 'Containers and VMs')}${stat(ups, '', 'Updates pending')}${free ? stat(de(free / 1e12, 1), 'TB', 'Free storage') : ''}</div></div>`; }
};
function paint() {
  const s = cur, a = alarmOf(s.id), v = $('#view'), h = host(s.id); v.className = (a || ['ship', 'tank', 'buoy', 'fleet'].includes(s.kind) ? 'sail' : s.kind) + (s.kind === 'globe' ? ' globe' : '') + (a ? ' alarm' : '') + (v.classList.contains('out') ? ' out' : '');
  v.innerHTML = a ? `<h1>${esc(a.text)}</h1><p class="what">Since ${ago(a.since)}, reported by ${esc([...new Set(S.problems.filter((p) => p.host === s.id).map((p) => p.src))].join(', '))}</p>` : h || HTML[s.kind].length === 0 ? HTML[s.kind](h) : '';
  const c = $('#dns'); if (c) { const F = ['adguard', 'pihole'].map(svc).filter(Boolean), n = Math.max(...F.map((f) => f.series.length)), l = Array.from({ length: n }, (_, i) => F.reduce((r, f) => { const x = f.series[f.series.length - n + i] || [0, 0]; return [r[0] + x[0], r[1] + x[1]]; }, [0, 0])), d = devicePixelRatio || 1, W = c.width = c.clientWidth * d, H = c.height = c.clientHeight * d, x = c.getContext('2d'), m = Math.max(1, ...l.map((r) => r[0])), w = W / n, g = 2 * d; l.forEach((r, i) => { const t = r[0] / m * (H - 4), b = r[1] / m * (H - 4); x.fillStyle = '#4fd3e4'; x.fillRect(i * w + g / 2, H - t, w - g, t - b - g); x.fillStyle = '#ff8f4d'; x.fillRect(i * w + g / 2, H - b, w - g, b); }); }
}

// ---------- Bühne
const canvas = $('#gl'), R = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.3;
const scene = new T.Scene(), fogC = new T.Color('#0d222c'), cam = new T.PerspectiveCamera(32, 1, 0.3, 900); scene.fog = new T.FogExp2(fogC, 0.01);
scene.add(new T.HemisphereLight('#9fc6d2', '#0a1418', 1.6)); const key = new T.DirectionalLight('#cfe6ec', 2.6); key.position.set(-9, 12, -4); scene.add(key); const fill = new T.DirectionalLight('#8fc4ce', 1.7); fill.position.set(10, 6, 12); scene.add(fill); const glow = new T.PointLight('#ff7a2a', 0, 22, 1.4); glow.position.set(4, 5, 6); scene.add(glow);
const MAX = 24, uS = Array.from({ length: MAX }, () => new T.Vector4()), uD = Array.from({ length: MAX }, () => new T.Vector4()), sea = makeSea(uS, uD, fogC, MAX);
// Fahrt: Das Wasser zieht unter dem Schiff durch. Kielwasser und Bugwellen hängen am Schiff im Ursprung.
Object.assign(sea.uniforms, { uOff: { value: 0 }, uWake: { value: Array.from({ length: 4 }, () => new T.Vector4()) }, uWN: { value: 0 }, uGl: { value: 0 } });
sea.fragmentShader = sea.fragmentShader.replace('uniform int uOc;', 'uniform int uOc,uWN; uniform float uOff,uGl; uniform vec4 uWake[4];').replace('vec2 p=w.xz*vec2(.62,.95);', 'vec2 p=(w.xz+vec2(0.0,uOff))*vec2(.62,.95);').replace('if(uHot>0.0)', `for(int i=0;i<4;i++){ if(i>=uWN) break; vec2 d=w.xz-uWake[i].xy; float hx=uWake[i].z,hz=uWake[i].w,b=hz-d.y; if(b<-2.0||b>85.0||abs(d.x)>hx*.3+b*.42+2.2) continue; float x=abs(d.x); vec2 z=vec2(d.x,w.z+uOff); float q=ns(z*vec2(.5,.3)+t*.2).x-.5,lb=lace(z*vec2(1.6,1.1)),la=lb;
          float s=b-hz*2.0+.8,tw=hx*(.75+max(s,0.0)*.02)+q*1.5; col+=vec3(.46,.62,.66)*smoothstep(tw,tw*.1,x)*smoothstep(-.6,1.2,s)*exp(-s*.05)*smoothstep(85.0,60.0,b)*(.2+.75*la+.4*lb)*.85;
          float e=x-hx*.3-b*.27+q*1.1,wd=.3+b*.05; col+=vec3(.42,.6,.64)*exp(-e*e/(wd*wd))*smoothstep(-.6,1.8,b)*exp(-b*.055)*(.22+.8*lb)*.8;
          float r=.5+.5*sin(b*1.05-x*1.5+q*3.0); col+=vec3(.05,.1,.115)*r*r*smoothstep(1.5,-1.5,e)*smoothstep(0.0,5.0,b)*exp(-b*.035)*.5; }
        if(uGl>0.0) col+=vec3(.10,.55,.66)*uGl*(exp(-length((w.xz-vec2(0.0,2.0))*vec2(1.0,.42))*.2)*(.12+c*.45));
        if(uHot>0.0)`);
sea.uniforms.uAmp = { value: 1 }; sea.vertexShader = `varying vec3 w; uniform float t,uOff,uAmp; float hub(vec2 p){ return .15*sin(p.y*.42+p.x*.13+t*.95)+.10*sin(p.x*.61-p.y*.27+t*1.2)+.055*sin(p.y*1.15+p.x*.8-t*1.7); }
  void main(){ vec4 q=modelMatrix*vec4(position,1.0); w=q.xyz; q.y+=hub(w.xz+vec2(0.0,uOff))*uAmp*exp(-dot(w.xz,w.xz)*.0004); gl_Position=projectionMatrix*viewMatrix*q; }`;
const net = new T.PlaneGeometry(2, 2, 140, 140); { const p = net.attributes.position, f = (v) => Math.sign(v) * (Math.abs(v) * 45 + Math.abs(v) ** 6 * 755); for (let i = 0; i < p.count; i++) p.setXY(i, f(p.getX(i)), f(p.getY(i))); } net.computeBoundingSphere();
// Höhe der Dünung an einer Stelle, damit Schiffe und Bojen mit den Wellen gehen
const swell = (x, z) => { z += off; return 0.15 * Math.sin(z * 0.42 + x * 0.13 + time * 0.95) + 0.1 * Math.sin(x * 0.61 - z * 0.27 + time * 1.2); };
const water = new T.Mesh(net, sea); water.rotation.x = -Math.PI / 2; water.position.y = -0.9; water.renderOrder = 1; scene.add(water);
const sky = new T.Mesh(new T.SphereGeometry(700, 40, 24), shader({ side: T.BackSide, depthWrite: false, uniforms: { f: { value: fogC }, m: { value: 0 } }, vertexShader: 'varying vec3 v; void main(){ v=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: `varying vec3 v; uniform vec3 f; uniform float m; float h(vec3 p){ p=fract(p*vec3(.1031,.103,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  void main(){ vec3 d=normalize(v); float y=max(d.y,0.0); vec3 c=mix(f,vec3(.0035,.011,.018),smoothstep(0.0,.42,y)); c+=vec3(.03,.08,.095)*exp(-y*9.0)*smoothstep(0.0,.09,y)*(.45+.55*max(dot(normalize(d.xz+1e-4),normalize(vec2(-.8,-.6))),0.0)); vec3 g=d*150.0,i=floor(g); float s=h(i); if(s>.9965){ vec3 o=fract(g)-.5; c+=vec3(.55,.72,.78)*smoothstep(.22,.0,length(o))*(s-.9965)*260.0*smoothstep(.05,.3,y); } gl_FragColor=vec4(mix(c,f,m),1.0); }` })); scene.add(sky);

const models = new Map();
function model(h) {
  const sig = JSON.stringify([h.type, h.kind, (h.units || []).map((u) => [u.n, u.k])]); let o = models.get(h.id); if (o?.sig === sig) { o.h = h; return o; } if (o) o.g.removeFromParent();
  o = build({ ...h, units: (h.units || []).slice(0, 60).map((u) => ({ ...u, cpu: u.cpu ?? 0, ram: u.ram ?? 30, fill: u.fill ?? 40 })) }); o.sig = sig; o.h = h; o.ph = models.size * 1.7; if (o.units.length) pack(o, true); o.units.forEach((c) => { c.s.visible = false; }); if (o.body) o.body.s.visible = false; o.edge.visible = false; o.g.visible = false; scene.add(o.g); models.set(h.id, o); return o;
}

// ---------- Weltkugel aus Punkten. Jede Linie ist eine DNS-Anfrage, geblockte prallen an der Hülle ab.
const RG = 5.2, globe = new T.Group(), spinG = new T.Group(); globe.position.y = 7.4; globe.add(spinG); globe.visible = false; scene.add(globe);
const at = (lat, lon, r) => { const a = lat * Math.PI / 180, b = lon * Math.PI / 180; return new T.Vector3(Math.cos(a) * Math.sin(b) * r, Math.sin(a) * r, Math.cos(a) * Math.cos(b) * r); };
const flows = [], LANDP = [];
{
  const bin = atob(LAND), P = []; for (let i = 0; i < N; i++) if (bin.charCodeAt(i >> 3) >> (i & 7) & 1) { const lat = Math.asin(1 - 2 * (i + 0.5) / N) * 180 / Math.PI, lon = ((i * 137.50776405003785) % 360 + 540) % 360 - 180, p = at(lat, lon, RG * 1.004); P.push(p.x, p.y, p.z); if (i % 23 === 0 && lat > -50 && lat < 68) LANDP.push([lat, lon]); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
  const land = new T.Points(g, shader({ transparent: true, depthWrite: false, uniforms: { px: { value: 1 } }, vertexShader: 'uniform float px; varying float k; void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); vec3 n=normalize(normalMatrix*position); k=smoothstep(-.02,.5,dot(n,normalize(-m.xyz))); gl_PointSize=px*(.55+.45*k)/-m.z; gl_Position=projectionMatrix*m; }', fragmentShader: 'varying float k; void main(){ float d=length(gl_PointCoord-.5); if(d>.5||k<.01) discard; gl_FragColor=vec4(mix(vec3(.03,.16,.20),vec3(.13,.47,.53),k),smoothstep(.5,.3,d)*k); }' })); land.renderOrder = 4; spinG.add(land); globe.userData.land = land;
  const ball = new T.Mesh(new T.SphereGeometry(RG, 64, 40), shader({ vertexShader: 'varying vec3 n,e; void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); n=normalize(normalMatrix*normal); e=normalize(-m.xyz); gl_Position=projectionMatrix*m; }', fragmentShader: 'varying vec3 n,e; void main(){ vec3 q=normalize(n); float f=pow(1.0-max(dot(q,normalize(e)),0.0),2.6),l=max(dot(q,normalize(vec3(-.6,.7,.45))),0.0); gl_FragColor=vec4(vec3(.006,.026,.038)+vec3(.012,.05,.062)*l+vec3(.07,.32,.38)*f*.6,1.0); }' })); globe.add(ball);
  const grid = []; for (let k = -60; k <= 60; k += 30) for (let i = 0; i < 96; i++) grid.push(at(k, i * 3.75, RG * 1.001), at(k, (i + 1) * 3.75, RG * 1.001)); for (let k = 0; k < 360; k += 30) for (let i = -40; i < 40; i++) grid.push(at(i * 2, k, RG * 1.001), at((i + 1) * 2, k, RG * 1.001)); spinG.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(grid), new T.LineBasicMaterial({ color: '#2c7683', transparent: true, opacity: 0.3, fog: false })));
  // Schutzhülle und Bezugsring wie auf einem Schiffskompass
  const hull = new T.Mesh(new T.SphereGeometry(RG * 1.24, 56, 36), shader({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, vertexShader: 'varying vec3 n,e; void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); n=normalize(normalMatrix*normal); e=normalize(-m.xyz); gl_Position=projectionMatrix*m; }', fragmentShader: 'varying vec3 n,e; void main(){ float f=pow(1.0-max(dot(normalize(n),normalize(e)),0.0),5.0); gl_FragColor=vec4(.18,.62,.72,f*.2); }' })); globe.add(hull);
  const ticks = []; for (let i = 0; i < 120; i++) { const a = i * Math.PI / 60, r = RG * 1.42, l = i % 10 ? 0.16 : 0.42; ticks.push(new T.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), new T.Vector3(Math.cos(a) * (r + l), 0, Math.sin(a) * (r + l))); } const ring = new T.Group(); ring.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(ticks), new T.LineBasicMaterial({ color: '#dfe6a4', transparent: true, opacity: 0.75, fog: false }))); const rr = new T.Mesh(new T.TorusGeometry(RG * 1.42, 0.022, 6, 160), new T.MeshBasicMaterial({ color: '#8fa57a', fog: false })); rr.rotation.x = Math.PI / 2; ring.add(rr); ring.rotation.z = 0.2; globe.add(ring); globe.userData.ring = ring;
  const home = at(50, 9, RG * 1.01), pin = new T.Mesh(new T.SphereGeometry(0.11, 16, 12), new T.MeshBasicMaterial({ color: '#f3f7c8', fog: false })); pin.position.copy(home); spinG.add(pin);
  const line = (curve, hot) => { const m = shader({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { k: { value: 0 }, c: { value: new T.Color(hot ? '#ff7a2c' : '#5fe0ef') } }, vertexShader: 'varying float u; void main(){ u=uv.x; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float u; uniform float k; uniform vec3 c; void main(){ float d=k-u; if(d<0.0) discard; float a=exp(-d*3.2)*smoothstep(2.0,1.2,k); gl_FragColor=vec4(c*(.5+1.7*exp(-d*30.0)),a*.85); }' }), o = new T.Mesh(new T.TubeGeometry(curve, 54, 0.026, 5), m); o.renderOrder = 5; spinG.add(o); return m; };
  for (let i = 0; i < 30; i++) {
    const hot = i % 5 === 2, d = LANDP[(i * 37 + 11) % LANDP.length], z = at(d[0], d[1], RG * 1.01); let curve, mark;
    if (hot) { const n = home.clone().normalize().lerp(z.clone().normalize(), 0.42).normalize().multiplyScalar(RG * 1.24); curve = new T.QuadraticBezierCurve3(home, home.clone().lerp(n, 0.4).multiplyScalar(1.12), n); mark = new T.Mesh(new T.RingGeometry(0.82, 1, 40), new T.MeshBasicMaterial({ color: '#ff8f4d', transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending, fog: false })); mark.position.copy(n); mark.lookAt(n.clone().multiplyScalar(2)); }
    else { const far = home.distanceTo(z) / (RG * 2), m1 = home.clone().lerp(z, 0.25).normalize().multiplyScalar(RG * (1.08 + far * 0.62)), m2 = home.clone().lerp(z, 0.75).normalize().multiplyScalar(RG * (1.08 + far * 0.62)); curve = new T.CubicBezierCurve3(home, m1, m2, z); mark = new T.Mesh(new T.RingGeometry(0.7, 1, 32), new T.MeshBasicMaterial({ color: '#7fe6ee', transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending, fog: false })); mark.position.copy(z); mark.lookAt(z.clone().multiplyScalar(2)); }
    mark.renderOrder = 5; spinG.add(mark); flows.push({ m: line(curve, hot), mark, hot, t0: (i * 0.618) % 1, sp: hot ? 0.34 : 0.22 + (i % 4) * 0.03 });
  }
}

// ---------- Halte: wer steht wo, und wie bewegt sich die Kamera. k läuft von 0 bis 1.
let W = 2, H = 2; const tall = () => W < H, orbit = (az, el, r, y, side = 0) => { r *= tall() ? 1.55 : 1; return { p: [Math.sin(az) * Math.cos(el) * r, y + Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r], l: [0, y, 0], side: tall() ? 0 : side }; };
const others = (id, n) => S.hosts.filter((h) => h.id !== id && ['docker', 'proxmox', 'storage'].includes(h.type)).concat(S.hosts.filter((h) => h.kind === 'router')).slice(0, n);
const STAGE = {
  // Schiff fährt, die anderen ziehen in der Ferne vorbei. Zwei Kamerafahrten im Wechsel.
  ship: (s, i) => { const h = host(s.id), L = model(h).hz * 2, v = 5.2, odd = i % 2, far = others(s.id, 4).map((x, j) => ({ h: x, x: (odd ? 1 : -1) * (30 + j * 19), z: 66 - j * 34, v: x.type === 'docker' ? 2.6 : v, ry: x.type === 'docker' ? 0 : 0.4 })); return { v, put: [{ h, x: 0, z: 0, wake: 1 }, ...far], cam: (k) => (odd ? orbit(mix(-0.35, -1.2, k), mix(0.1, 0.24, smooth(k)), 17 + L * 1.1, 2.4, -0.01) : orbit(mix(1.42, 0.5, k), mix(0.27, 0.13, smooth(k)), 16 + L * 1.05, 2.4, -0.07)) }; },
  rig: (s) => { const h = host(s.id), o = model(h); return { v: 0.5, put: [{ h, x: 0, z: 0, ry: 0.2 }, ...others(s.id, 3).map((x, j) => ({ h: x, x: -34 - j * 24, z: -48 - j * 14, v: x.type === 'docker' ? -1.6 : 0, ry: x.type === 'docker' ? 0 : 0.6 }))], cam: (k) => orbit(mix(0.95, 0.42, k), mix(0.12, 0.3, smooth(k)), 23 + o.hz * 1.7, 4.6, 0.17) }; },
  tank: (s) => ({ v: 0.5, put: [{ h: host(s.id), x: 0, z: 0, ry: -0.3 }, ...others(s.id, 3).map((x, j) => ({ h: x, x: -26 + j * 30, z: -52 - j * 10, v: x.type === 'docker' ? -2 : 0, ry: 0.4 }))], cam: (k) => orbit(mix(0.25, 1.0, k), mix(0.5, 0.2, smooth(k)), 23, 1.5, -0.03) }),
  buoy: (s) => ({ v: 0.6, put: [{ h: host(s.id), x: 0, z: 0, ry: -0.2 }, ...others(s.id, 2).map((x, j) => ({ h: x, x: -18 + j * 36, z: -56, v: x.type === 'docker' ? -2 : 0, ry: 0.4 }))], cam: (k) => orbit(mix(-0.5, 0.35, k), mix(0.16, 0.34, smooth(k)), 16.5, 1.5, -0.06) }),
  globe: () => ({ v: 0.8, globe: 1, put: [], cam: (k) => orbit(mix(-0.05, 0.05, k), mix(0.02, 0.1, smooth(k)), mix(35, 32, smooth(k)), tall() ? 9 : 6.6) }),
  fleet: () => { const D = S.hosts.filter((h) => h.type === 'docker'), X = S.hosts.filter((h) => h.type !== 'docker'), G = [[-19, -13], [20, -15], [-15, 19], [25, 5], [2, -27], [-9, -33], [12, -40], [-36, -25], [36, -28]]; return { v: 2.6, put: [...D.slice(0, 5).map((h, i) => ({ h, x: (i % 2 ? 1 : -1) * (D.length > 1 ? 5.5 : 0) * (1 + (i >> 1)), z: 3 - i * 6, wake: 1 })), ...X.slice(0, 9).map((h, i) => ({ h, x: G[i][0], z: G[i][1], ry: 0.3 }))], cam: (k) => orbit(mix(0.95, 0.35, k), mix(0.34, 0.5, smooth(k)), mix(62, 78, smooth(k)), 0, -0.05) }; }
};
let cur = null, stage = null, idx = -1, t = 0, fade = null, mist = 1, hold = false, time = 6, tour = 0, alarmTurn = 0;
function enter(i) { idx = (i + stops.length) % stops.length; cur = stops[idx]; tour++; models.forEach((o) => { o.g.visible = false; }); stage = STAGE[cur.kind](cur, tour); stage.put = stage.put.map((p) => ({ ...p, o: model(p.h) })); t = 0; off = (off * 1.37) % 90; $('#view').classList.add('out'); paint(); requestAnimationFrame(() => requestAnimationFrame(() => $('#view').classList.remove('out'))); $('#route').querySelectorAll('span').forEach((e, j) => e.classList.toggle('on', j === idx)); }
let off = 0; function go(i) { if (fade) { fade.to = i; return; } fade = { t: 0, to: i, done: false }; $('#view').classList.add('out'); }
// Bei einer Störung führt jeder zweite Halt zurück zum betroffenen Gerät.
function next() { const bad = stops.findIndex((s) => alarmOf(s.id)); if (bad >= 0 && bad !== idx && ++alarmTurn % 2 === 0) { resume = idx + 1; return go(bad); } if (resume != null && alarmOf(cur.id)) { const r = resume; resume = null; return go(r); } resume = null; go(idx + 1); }
let resume = null;

const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4, resolveDepthBuffer: false }), bloom = new T.UnrealBloomPass(new T.Vector2(4, 4), 0.55, 0.6, 0.66), quad = bloom._fsQuad, DX = new T.Vector2(1, 0), DY = new T.Vector2(0, 1), pass = (m, to) => { quad.material = m; R.setRenderTarget(to); quad.render(R); };
const out = shader({ uniforms: { a: { value: rt.texture }, b: { value: bloom.renderTargetsHorizontal[0].texture } }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.0,1.0); }', fragmentShader: 'varying vec2 v; uniform sampler2D a,b; void main(){ gl_FragColor=vec4(texture2D(a,v).rgb+texture2D(b,v).rgb,1.0); }' });
function post() { R.setRenderTarget(rt); R.render(scene, cam); bloom.highPassUniforms.tDiffuse.value = rt.texture; bloom.highPassUniforms.luminosityThreshold.value = bloom.threshold; pass(bloom.materialHighPassFilter, bloom.renderTargetBright); let from = bloom.renderTargetBright; bloom.separableBlurMaterials.forEach((m, i) => { const u = m.uniforms, x = bloom.renderTargetsHorizontal[i], y = bloom.renderTargetsVertical[i]; u.colorTexture.value = from.texture; u.direction.value = DX; pass(m, x); u.colorTexture.value = x.texture; u.direction.value = DY; pass(m, y); from = y; }); const c = bloom.compositeMaterial.uniforms; c.bloomStrength.value = bloom.strength; c.bloomRadius.value = bloom.radius; pass(bloom.compositeMaterial, bloom.renderTargetsHorizontal[0]); pass(out, null); }
let budget = 3.4e6, slow = 0, seen = 0;
function size() { W = innerWidth; H = innerHeight; const d = Math.min(2, devicePixelRatio || 1, Math.sqrt(budget / (W * H))); R.setPixelRatio(d); R.setSize(W, H, false); const x = Math.floor(W * d), y = Math.floor(H * d); rt.setSize(x, y); bloom.setSize(x, y); cam.aspect = W / H; cam.updateProjectionMatrix(); globe.userData.land.material.uniforms.px.value = y * 0.19; sea.uniforms.uOc.value = budget < 1e6 ? 4 : 5; if (cur) paint(); }
addEventListener('resize', size);

let last = 0;
function frame(now) {
  requestAnimationFrame(frame); if (document.hidden || !stage) { last = now; return; } if (now - last < 14) return; const ms = now - last, dt = Math.min(0.1, ms / 1000); last = now; const calm = still.matches;
  // Zu langsam: weniger Bildpunkte, bevor es ruckelt.
  if (ms < 2000 && ++seen > 20) { slow = slow * 0.95 + ms * 0.05; if (seen > 60 && slow > 30 && budget > 5e5) { budget /= 1.7; seen = 0; slow = 0; size(); } }
  time += dt; if (!hold && !fade) t += dt; else if (fade) t += dt; const stay = alarmOf(cur.id) ? STAY * 1.3 : STAY;
  if (!fade && !hold && t > stay) next();
  if (fade) { fade.t += dt / FADE; if (fade.t >= 0.5 && !fade.done) { fade.done = true; enter(fade.to); } if (fade.t >= 1) fade = null; }
  // Nebel zieht auf, dahinter wechselt der Ort.
  mist = fade ? smooth(1 - Math.abs(fade.t - 0.5) * 2) : Math.max(0, mist - dt); $('#mist').style.opacity = smooth(clamp(mist * 1.9 - 0.9, 0, 1));
  const k = calm ? 0.5 : clamp(t / (stay + FADE), 0, 1), c = stage.cam(k), v = stage.v * (calm ? 0.2 : 1); off += v * dt; cam.position.set(...c.p); cam.position.y = Math.max(0.6, cam.position.y + (calm ? 0 : Math.sin(time * 0.5) * 0.08)); cam.lookAt(...c.l); cam.setViewOffset(W, H, W * c.side, H * (stage.globe ? 0 : cur.kind === 'rig' ? 0.02 : tall() ? 0 : 0.075), W, H); cam.updateMatrixWorld();
  const den = mix(clamp(0.42 / Math.hypot(...c.p), 0.0045, 0.014), 0.085, mist); scene.fog.density = den; const u = sea.uniforms; u.t.value = time; u.uAmp.value = calm ? 0 : 1; u.uDen.value = den * mix(2.1, 1.0, mist); u.uOff.value = off; u.uK.value = 1.6; u.uC0.value.set(0, 0); u.uGl.value = stage.globe ? 1 - mist : 0; sky.material.uniforms.m.value = mist; sky.position.copy(cam.position);
  let n = 0, wn = 0; stage.put.forEach((p) => {
    const o = p.o; if (p.v) p.z -= p.v * dt; if (p.v && Math.abs(p.z) > 130) { o.g.visible = false; return; } o.g.visible = true; const run = p.wake && !calm ? 1 : 0; const fl = o.bob && !calm, a = fl ? swell(p.x, p.z + o.hz * 0.7) : 0, b = fl ? swell(p.x, p.z - o.hz * 0.7) : 0, c1 = fl ? swell(p.x + o.hx, p.z) : 0, c2 = fl ? swell(p.x - o.hx, p.z) : 0;
    o.g.position.set(p.x, o.y + (a + b + c1 + c2) * 0.22, p.z); o.g.rotation.set(-(a - b) / (o.hz * 1.4) * 0.8 + (run ? Math.sin(time * 0.6) * 0.006 - 0.004 : 0), p.ry || 0, (c1 - c2) / (o.hx * 2) * 0.45);
    if (n < MAX) { uS[n].set(p.x, p.z, o.hx, o.hz); uD[n].set(Math.cos(p.ry || 0), Math.sin(p.ry || 0), o.foam, (Math.hypot(o.hx, o.hz) + 3.7) ** 2); n++; } if ((p.wake || p.h.type === 'docker') && wn < 4) u.uWake.value[wn++].set(p.x, p.z, o.hx, o.hz);
    const dead = !!alarmOf(p.h.id), s = calm ? 0 : dt; o.fans.forEach((f, i) => { f.rotation.y += s * (9 + i * 2); }); if (!dead) o.spin.forEach(([f, r]) => { f.rotation.y += s * r; }); o.leds.forEach((f, i) => { f.material.color.set(!dead && Math.sin(time * (2 + (i * 7 % 5)) + i * 1.9) > -0.35 ? '#d9e08e' : '#3c4a40'); });
    if (o.part) { const pr = svc('printbuddy')?.printers[0], z = clamp((pr?.pct || 50) / 100, 0.03, 1); o.part.scale.y = z; o.part.position.y = 0.35 + 0.31 * z; o.head.position.y = 0.35 + 0.62 * z + 0.25; o.ghost.visible = true; } if (o.head && !calm) { o.head.position.z = Math.sin(time * 1.7) * 0.35; o.noz.position.x = Math.sin(time * 3.1) * 0.35; }
    if (o.crane) o.crane.rotation.y = 2.6 + Math.sin(time * 0.16 + o.ph) * 0.7; if (o.pump) o.pump.position.y = o.pumpY + Math.sin(time * 1.1 + o.ph) * 1.1; if (o.beacon) o.beacon.visible = Math.sin(time * 2.6 + o.ph) > -0.2; if (o.flame) o.flame.scale.set(1, 0.85 + Math.sin(time * 13 + o.ph) * 0.13 + Math.sin(time * 7) * 0.1, 1);
  });
  u.uN.value = n; u.uWN.value = wn; const hot = stage.put.find((p) => alarmOf(p.h.id) && (p.h.id === cur.id || stage.put.length > 5)), pulse = hot ? (0.8 + (calm ? 0 : Math.sin(time * 2.2) * 0.2)) * (1 - mist) : 0; u.uHot.value = pulse * 1.7; if (hot) { u.uHP.value.set(hot.x, hot.z); glow.position.set(hot.x + 3, 5, hot.z + 4); } glow.intensity = pulse * 42;
  globe.visible = !!stage.globe; if (stage.globe) { spinG.rotation.set(0.42, -0.95 + k * 1.15, 0); globe.userData.ring.rotation.y = time * 0.05; globe.position.y = 7.4 + (calm ? 0 : Math.sin(time * 0.5) * 0.1); flows.forEach((f) => { const z = calm ? 0.8 : (time * f.sp + f.t0 * 2.2) % 2.2; f.m.uniforms.k.value = z; const e = clamp((z - 1) / 0.7, 0, 1); f.mark.visible = z > 1 && e < 1; f.mark.scale.setScalar(0.05 + e * (f.hot ? 0.75 : 0.4)); f.mark.material.opacity = (1 - e) * (f.hot ? 1 : 0.8); }); }
  const ship = $('#route svg'), bar = $('#route'), w = bar.clientWidth / stops.length; if (ship) ship.style.transform = `translateX(${(idx + clamp(t / stay, 0, 1) * 0.86) * w}px)`;
  post();
}

// ---------- Bedienung nur für das Mockup
const jump = (d) => { resume = null; go(idx + d); }; let idle; const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 3500); }; addEventListener('pointermove', wake); addEventListener('pointerdown', wake); addEventListener('keydown', wake); wake();
const pause = () => { hold = !hold; $('#hold').textContent = hold ? 'Continue' : 'Pause'; }; $('#prev').onclick = () => jump(-1); $('#next').onclick = () => jump(1); $('#hold').onclick = pause;
addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') jump(1); else if (e.key === 'ArrowLeft') jump(-1); else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); pause(); } });
$('#fail').onclick = async () => { const on = !alarms().length; window.demoStoerung(on); await load(); $('#fail').textContent = on ? 'Bring NAS back' : 'Take NAS offline'; const i = stops.findIndex((s) => s.id === 'nas-01'); if (on) { resume = idx + 1; go(i); } };
$('#full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { $('#full').hidden = true; }); if (!document.fullscreenEnabled) $('#full').hidden = true;
window.wall = { go: (i) => { enter(i); mist = 0; }, set: (x) => { t = x; }, get stops() { return stops; } };

await document.fonts.load('600 40px Outfit').catch(() => {}); await load(); size(); enter(Number(q.get('stop')) || 0); requestAnimationFrame(frame); setInterval(() => load().catch(() => {}), 3000);

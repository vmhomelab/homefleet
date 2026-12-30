// Wandbildschirm: Die Kamera fährt eine Rundreise durch die Flotte. Nur lesen, keine Bedienung nötig.
import * as T from './three.js';
import { atmosphere, build, float, makeSea, MAX, pack, seaMesh, shader, toss } from './scene.js';
import { N, LAND } from './land.js';
const $ = (s) => document.querySelector(s), esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), de = (n, d = 0) => Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k, smooth = (k) => k * k * (3 - 2 * k), still = matchMedia('(prefers-reduced-motion: reduce)');
// Der Schlüssel steht hinter dem #, damit er in keinem Server-Protokoll landet: /wall#key=…&stay=20
const q = new URLSearchParams(location.hash.slice(1)), STAY = clamp(Number(q.get('stay')) || 15, 5, 600), FADE = 1.5;

// ---------- Daten
let S = { hosts: [], problems: [], svc: [] }, stops = [];
const svc = (t) => S.svc.find((v) => v.type === t && v.data)?.data, host = (id) => S.hosts.find((h) => h.id === id), alarms = () => S.problems.filter((p) => p.sev === 3 && !p.ack), where = (p) => (stops.some((x) => x.id === p.host && x.kind !== 'fleet') ? p.host : 'Fleet'), alarmsOf = (id) => alarms().filter((p) => where(p) === id), alarmOf = (id) => alarmsOf(id)[0];
let version = '', lost = 0, known = null;
async function load() {
  let r; try { r = await fetch('/api/wall', { headers: { 'x-homefleet-wall': q.get('key') || '' }, signal: AbortSignal.timeout(15e3) }); } catch (e) { r = null; }
  if (r?.status === 401) { S = { hosts: [], problems: [], svc: [] }; return blank('Not allowed', 'This link is no longer valid. Create a new one in Homefleet under Admin, Display.'); }
  if (!r?.ok) { lost ||= Date.now(); return stage ? status() : blank('Homefleet', 'No connection to the server. Trying again.'); }
  const n = await r.json(); if (version && version !== n.v) return location.reload(); version = n.v; lost = 0; n.hosts.forEach((h) => { h.units.forEach((u) => { u.cpu ??= 0; }); }); S = n; plan(); status();
  if (!S.hosts.length) return blank('Homefleet', 'The sea is still empty. Connect your first service in Homefleet.');
  // Eine neue Störung unterbricht die Rundreise sofort.
  const now = alarms().map((p) => p.key), fresh = known && now.find((k) => !known.has(k)); known = new Set(now);
  if (!stage || !cur) { size(); enter(0); } else if (fresh) { const i = stops.findIndex((x) => x.id === where(S.problems.find((p) => p.key === fresh))); if (i !== idx) { resume ??= idx + 1; go(i); } else paint(); } else if (!fade) paint();
}
// Seite ohne Rundreise: ruhiges Meer und eine Mitteilung
function blank(title, text) { stops = []; plan.k = null; cur = null; known = null; stage = { v: 1, put: [], cam: () => orbit(0.6, 0.2, 40, 2) }; models.forEach((o) => { o.g.visible = false; }); $('#route').innerHTML = ''; $('#status').innerHTML = ''; document.body.classList.remove('bad'); $('#view').className = 'sail'; $('#view').innerHTML = `<h1>${title}</h1><p class="what">${text}</p>`; }
function plan() {
  const by = (t) => S.hosts.filter((h) => h.type === t).sort((a, b) => (b.units?.length || 0) - (a.units?.length || 0)), D = by('docker'), P = by('proxmox'), l = [];
  // Schiffe und Inseln wechseln sich ab, in der Mitte kommt die Weltkugel, am Ende die ganze Flotte.
  for (let i = 0; i < Math.max(D.length, P.length); i++) { if (D[i]) l.push({ id: D[i].id, kind: 'ship' }); if (P[i]) l.push({ id: P[i].id, kind: 'rig' }); }
  if (svc('unifi') || svc('adguard') || svc('pihole')) l.splice(Math.ceil(l.length / 2), 0, { id: 'Network', kind: 'globe' });
  by('storage').forEach((h) => l.push({ id: h.id, kind: 'tank' })); S.hosts.filter((h) => h.type === 'device' && (h.kind === 'printer' || h.cpu != null || (h.own && h.kind !== 'pi'))).forEach((h) => l.push({ id: h.id, kind: 'buoy' })); l.push({ id: 'Fleet', kind: 'fleet' });
  // Bleibt die Reihenfolge gleich, fährt die Tour einfach weiter. Sonst geht es beim selben Host weiter.
  const old = stops; stops = l; const k = l.map((x) => x.id + (alarmOf(x.id) ? '!' : '')).join(); if (k === plan.k) return; plan.k = k; if (cur) { const i = l.findIndex((x) => x.id === cur.id); if (i >= 0) idx = i; else { idx = Math.min(idx, l.length - 1); if (old.length) setTimeout(() => go(idx)); } }
  $('#route').className = stops.length > 9 ? 'many' : ''; $('#route').innerHTML = stops.map((x) => `<span class="${alarmOf(x.id) ? 'hot' : ''} ${cur?.id === x.id ? 'on' : ''}">${esc(x.id)}</span>`).join('') + '<svg aria-hidden="true" viewBox="0 0 60 24"><path d="M2 14h50l6-5-5 13H8zM6 13V3h7v10zM17 13V6h8v7zM26 13V6h8v7zM35 13V6h8v7z"/></svg>';
}
function status() {
  const a = alarms(), up = S.hosts.filter((h) => h.online !== false).length; document.body.classList.toggle('bad', !!a.length); const ups = svc('nut')?.upses.filter((u) => u.st === 'battery') || [], left = Math.min(...ups.map((u) => u.left ?? Infinity));
  $('#status').innerHTML = lost ? `<i style="background:var(--hot)"></i>No connection since ${ago(lost)}` : `<i></i>${ups.length ? `On battery${left < Infinity ? `, ${Math.round(left)} min left` : ''}` : a.length ? (a.length === 1 ? '1 problem' : a.length + ' problems') : `${up} of ${S.hosts.length} online`}`; clock();
}
const clock = () => { const d = new Date(); $('#time').textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); $('#date').textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + (S.svc.length && svc('homeassistant')?.temp != null ? `, ${de(svc('homeassistant').temp)} ${svc('homeassistant').unit}` : ''); }; clock(); setInterval(clock, 5000);

// ---------- Texte zu jedem Halt
const stat = (n, unit, label, fill, warn) => `<div class="st ${warn ? 'w' : ''}"><b>${n}${unit ? `<small>${unit}</small>` : ''}</b>${fill == null ? '' : `<i><u style="width:${clamp(fill, 0, 100)}%"></u></i>`}<span>${label}</span></div>`;
const trio = (h) => ['cpu', 'ram', 'disk'].filter((k) => h[k] != null).map((k) => stat(de(h[k]), '%', { cpu: 'CPU', ram: 'RAM', disk: 'Storage' }[k], h[k], h[k] >= 85)).join('');
const bars = (t, l, f, max) => `<section class="list"><h2>${t}</h2>${l.map((u) => `<div class="row ${u.bad ? 'warn' : ''}"><span>${esc(u.n)}</span><i><u style="width:${clamp(f(u) / max * 100, 1, 100)}%"></u></i><b>${de(f(u), max < 20 ? 1 : 0)}%</b></div>`).join('')}</section>`;
const top = (h, n) => { const l = (h.units || []).filter((u) => u.st === 'run' && u.k !== 'disk').sort((a, b) => b.cpu - a.cpu).slice(0, n); return [l, Math.max(5, ...l.map((u) => u.cpu)) * 1.05]; };
const ago = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const printer = (h) => { const d = svc('printbuddy'); return d?.printers.find((p) => h.conn === d.conn && p.dev === h.dev) || d?.printers.find((p) => p.n === h.id); };
const no = (h, k) => !!h?.off?.includes(k), span = (h) => (!h ? '' : h >= 48 ? Math.round(h / 24) + ' days' : h + ' hours');
const minor = (id) => { const p = S.problems.find((x) => x.host === id && !x.ack && x.sev < 3); return p ? `<p class="what note">${esc(p.text)}</p>` : ''; };
// Zwei Filter lassen sich nur zusammenzählen, wenn sie denselben Zeitraum zeigen.
const filters = () => [['adguard', 'AdGuard'], ['pihole', 'Pi-hole']].filter(([k]) => svc(k)).map(([k, n]) => ({ ...svc(k), n })), same = (F) => F.every((f) => f.hours === F[0].hours && f.unit === F[0].unit), dot = (c) => `<i class="key" style="width:1rem;height:1rem;margin:0 .6rem 0 0;background:var(${c});display:inline-block;border-radius:.25rem"></i>`;
const HTML = {
  ship: (h) => { const [l, m] = top(h, 4), run = h.units.filter((u) => u.st === 'run').length; return `<h1>${esc(h.id)}</h1><p class="what">${plural(run, 'container')} on board${h.on ? ', runs on ' + esc(h.on) : ''}</p>${minor(h.id)}<div class="foot"><div class="stats">${trio(h)}${h.ups != null ? stat(h.ups, '', h.ups === 1 ? 'Update' : 'Updates') : ''}</div>${l.length && !no(h, 'units') ? bars('Busiest containers', l, (u) => u.cpu, m) : ''}</div>`; },
  rig: (h) => { const [l, m] = top(h, 5); return `<div class="col"><div><h1>${esc(h.id)}</h1><p class="what">Proxmox node${h.units.length ? ' with ' : ''}${h.units.length ? plural(h.units.length, 'guest') : ''}</p>${minor(h.id)}</div>${l.length && !no(h, 'units') ? bars('VMs and containers by CPU', l, (u) => u.cpu, m) : ''}<div class="stats">${trio(h)}</div></div>`; },
  tank: (h) => `<h1>${esc(h.id)}</h1><p class="what">Storage${h.units.length ? ' with ' : ''}${h.units.length ? plural(h.units.filter((u) => !/^system$/i.test(u.n)).length, 'disk') : ''}</p>${minor(h.id)}<div class="foot"><div class="stats">${trio(h)}${h.full ? stat(h.full, h.full === 1 ? 'day' : 'days', 'Until full', null, h.full <= 14) : ''}</div>${h.units.length && !no(h, 'units') ? bars('Disk usage', h.units.slice(0, 6), (u) => u.fill ?? 0, 100) : ''}</div>`,
  buoy: (h) => {
    const p = h.kind === 'printer' && printer(h), head = (t) => `<h1>${esc(h.id)}</h1><p class="what">${t}</p>${minor(h.id)}<div class="foot"><div class="stats">`; if (!p) return head(h.kind === 'printer' ? '3D printer' : h.online ? 'Reachable' : '') + trio(h) + '</div></div>';
    const busy = p.state === 'printing' || p.state === 'paused', l = p.left; return head(busy ? (p.state === 'paused' ? 'Paused: ' : 'Printing ') + esc(p.job) : 'Ready for the next print') + (busy && !no(h, 'progress') ? stat(de(p.pct), '%', p.layers ? `Layer ${p.layer} of ${p.layers}` : 'Progress', p.pct) + (l == null ? '' : stat(l >= 60 ? Math.floor(l / 60) + ':' + String(Math.floor(l % 60)).padStart(2, '0') : Math.round(l), l >= 60 ? 'h' : 'min', 'Time left')) : '') + (p.nozzle == null || no(h, 'nozzle') ? '' : stat(de(p.nozzle), '°C', 'Nozzle')) + (p.bed == null || no(h, 'bed') ? '' : stat(de(p.bed), '°C', 'Bed')) + '</div></div>';
  },
  globe: () => { const u = svc('unifi'), F = filters(), t = F.reduce((s, f) => s + f.total, 0), b = F.reduce((s, f) => s + f.blocked, 0), w = u?.devices.find((d) => d.role === 'router');
    return `${u ? `<section class="col"><div><h1>Network</h1><p class="what">${u.devices.filter((d) => d.on).length} of ${u.devices.length} UniFi devices online</p></div><div class="pair">${w && !no(u, 'rate') ? stat(de(w.rx / 1e6), 'Mbit/s', 'Download') + stat(de(w.tx / 1e6), 'Mbit/s', 'Upload') : ''}${no(u, 'clients') ? '' : stat(de(u.clients), '', 'Clients')}${no(u, 'ports') ? '' : stat(de(u.devices.reduce((n, d) => n + d.used, 0)), '', 'Ports in use')}</div></section>` : '<section class="col"></section>'}
    ${F.length ? `<section class="col"><div><h1>DNS filters</h1><p class="what">${same(F) ? F.map((f) => f.n).join(' and ') + ', ' + span(F[0].hours) : 'Share of blocked queries'}</p></div><div>${same(F) && !F.some((f) => no(f, 'hist')) ? '<canvas id="dns" role="img" aria-label="Queries over time"></canvas>' : ''}<div class="pair">${same(F) ? (F.some((f) => no(f, 'total')) ? '' : stat(de(t), '', dot('--cy') + 'Queries')) + (F.some((f) => no(f, 'share')) ? '' : stat(de(t ? b / t * 100 : 0, 1), '%', dot('--hot') + 'Blocked')) : F.map((f) => (no(f, 'share') ? '' : stat(de(f.total ? f.blocked / f.total * 100 : 0, 1), '%', f.n + ', ' + span(f.hours)))).join('')}</div></div></section>` : ''}`; },
  fleet: () => { const U = S.hosts.flatMap((h) => (h.units || []).filter((u) => u.k !== 'disk' && !host(u.n))), st = svc('proxmox')?.storage || [], free = st.reduce((s, x) => s + x.total - x.used, 0), ups = S.hosts.reduce((s, h) => s + (h.ups || 0), 0), open = S.problems.filter((p) => !p.ack && p.sev === 2).length;
    return `<h1>The whole fleet</h1><p class="what">${alarms().length ? esc(alarms()[0].text) : open ? `Running, with ${plural(open, 'warning')}` : 'Everything is reachable'}</p><div class="foot"><div class="stats">${stat(S.hosts.filter((h) => h.online !== false).length, '/' + S.hosts.length, 'Hosts online')}${stat(U.filter((u) => u.st === 'run').length, '', 'Containers and VMs')}${stat(ups, '', 'Updates pending')}${free ? stat(de(free / 1e12, 1), 'TB', 'Free storage') : ''}</div></div>`; }
};
function paint() {
  if (!cur) return; const s = cur, L = alarmsOf(s.id), a = L[0], v = $('#view'), h = host(s.id); v.className = (a || ['ship', 'tank', 'buoy', 'fleet'].includes(s.kind) ? 'sail' : s.kind) + (s.kind === 'globe' ? ' globe' : '') + (a ? ' alarm' : '') + (v.classList.contains('out') ? ' out' : '');
  v.innerHTML = a ? `<h1>${esc(a.text)}</h1><p class="what">Since ${ago(a.since)}, reported by ${esc([...new Set(L.map((p) => p.src))].join(', '))}</p>${L.slice(1, 4).map((p) => `<p class="what">${esc(p.text)}</p>`).join('')}${L.length > 4 ? `<p class="what">and ${L.length - 4} more</p>` : ''}` : h || HTML[s.kind].length === 0 ? HTML[s.kind](h) : '';
  // Lange Namen werden kleiner gesetzt
  v.querySelectorAll('h1').forEach((e) => { const n = e.textContent.length; if (n > 16) e.style.fontSize = `max(3.4rem, ${(s.kind === 'rig' && !a ? 60 : 118) / n * (n > 26 ? 1.4 : 1)}rem)`; });
  const c = $('#dns'); if (c) { const F = filters(), n = Math.max(...F.map((f) => f.series.length)), l = Array.from({ length: n }, (_, i) => F.reduce((r, f) => { const x = f.series[f.series.length - n + i] || [0, 0]; return [r[0] + x[0], r[1] + x[1]]; }, [0, 0])), d = devicePixelRatio || 1, W = c.width = c.clientWidth * d, H = c.height = c.clientHeight * d, x = c.getContext('2d'), m = Math.max(1, ...l.map((r) => r[0])), w = W / n, g = 2 * d; l.forEach((r, i) => { const t = r[0] / m * (H - 4), b = r[1] / m * (H - 4); x.fillStyle = '#4fd3e4'; x.fillRect(i * w + g / 2, H - t, w - g, t - b - g); x.fillStyle = '#ff8f4d'; x.fillRect(i * w + g / 2, H - b, w - g, b); }); }
}

// ---------- Bühne
const canvas = $('#gl'), R = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.3;
const scene = new T.Scene(), fogC = new T.Color('#0d222c'), cam = new T.PerspectiveCamera(32, 1, 0.3, 900); scene.fog = new T.FogExp2(fogC, 0.01);
const hemi = new T.HemisphereLight('#9fc6d2', '#0a1418', 1.6); scene.add(hemi); const key = new T.DirectionalLight('#cfe6ec', 2.6); key.position.set(-9, 12, -4); scene.add(key); const fill = new T.DirectionalLight('#8fc4ce', 1.7); fill.position.set(10, 6, 12); scene.add(fill); const glow = new T.PointLight('#ff7a2a', 0, 22, 1.4); glow.position.set(4, 5, 6); scene.add(glow);
const uS = Array.from({ length: MAX }, () => new T.Vector4()), uD = Array.from({ length: MAX }, () => new T.Vector4()), sea = makeSea(uS, uD, fogC); scene.add(seaMesh(sea, 800)); const air = atmosphere(scene, sea, fogC, [hemi, key, fill]);
const sky = new T.Mesh(new T.SphereGeometry(700, 40, 24), shader({ side: T.BackSide, depthWrite: false, uniforms: { f: { value: fogC }, m: { value: 0 } }, vertexShader: 'varying vec3 v; void main(){ v=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: `varying vec3 v; uniform vec3 f; uniform float m; float h(vec3 p){ p=fract(p*vec3(.1031,.103,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  void main(){ vec3 d=normalize(v); float y=max(d.y,0.0); vec3 c=mix(f,vec3(.0035,.011,.018),smoothstep(0.0,.42,y)); c+=vec3(.03,.08,.095)*exp(-y*9.0)*smoothstep(0.0,.09,y)*(.45+.55*max(dot(normalize(d.xz+1e-4),normalize(vec2(-.8,-.6))),0.0)); vec3 g=d*150.0,i=floor(g); float s=h(i); if(s>.9965){ vec3 o=fract(g)-.5; c+=vec3(.55,.72,.78)*smoothstep(.22,.0,length(o))*(s-.9965)*260.0*smoothstep(.05,.3,y); } gl_FragColor=vec4(mix(c,f,m),1.0); }` })); scene.add(sky);

const models = new Map(), uniq = (l) => { const n = {}; return l.map((u) => ({ ...u, n: (n[u.n] = (n[u.n] || 0) + 1) > 1 ? u.n + ' ' + n[u.n] : u.n })); };
function model(h) {
  const sig = JSON.stringify([h.type, h.kind, (h.units || []).map((u) => [u.n, u.k])]); let o = models.get(h.id); if (o?.sig === sig) { o.h = h; return o; } if (o) toss(o.g);
  o = build({ ...h, units: uniq(h.units || []).map((u) => ({ ...u, ram: u.ram ?? 30, fill: u.fill ?? 40 })) }); o.sig = sig; o.h = h; o.ph = models.size * 1.7; if (o.units.length) pack(o, true); o.units.forEach((c) => { c.s.visible = false; }); if (o.body) o.body.s.visible = false; o.edge.visible = false; o.g.visible = false; scene.add(o.g); models.set(h.id, o); return o;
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
function enter(i) { if (!stops.length) return; idx = (i + stops.length) % stops.length; cur = stops[idx]; tour++; models.forEach((o) => { o.g.visible = false; }); stage = STAGE[cur.kind](cur, tour); stage.put = stage.put.map((p) => ({ ...p, o: model(p.h) })); t = 0; off = (off * 1.37) % 90; time %= 900; $('#view').classList.add('out'); paint(); requestAnimationFrame(() => requestAnimationFrame(() => $('#view').classList.remove('out'))); $('#route').querySelectorAll('span').forEach((e, j) => e.classList.toggle('on', j === idx)); }
let off = 0; function go(i) { if (!stops.length) return; if (fade) { fade.to = i; return; } fade = { t: 0, to: i, done: false }; $('#view').classList.add('out'); }
// Bei Störungen führt jeder zweite Halt zu einem der betroffenen Geräte, reihum.
function next() {
  const bad = stops.map((x, i) => i).filter((i) => alarmOf(stops[i].id));
  if (bad.length && !alarmOf(cur.id)) { const i = bad[alarmTurn++ % bad.length]; resume = idx + 1; return go(i); }
  let to = resume ?? idx + 1; resume = null; for (let k = 0; bad.length < stops.length && k < stops.length && alarmOf(stops[to % stops.length]?.id); k++) to++; go(to);
}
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
  time += dt; if (!hold && !fade) t += dt; else if (fade) t += dt; const stay = cur && alarmOf(cur.id) ? STAY * 1.3 : STAY;
  if (cur && !fade && !hold && t > stay) next();
  if (fade) { fade.t += dt / FADE; if (fade.t >= 0.5 && !fade.done) { fade.done = true; enter(fade.to); } if (fade.t >= 1) fade = null; }
  // Nebel zieht auf, dahinter wechselt der Ort.
  mist = fade ? smooth(1 - Math.abs(fade.t - 0.5) * 2) : Math.max(0, mist - dt); $('#mist').style.opacity = smooth(clamp(mist * 1.9 - 0.9, 0, 1));
  const k = calm ? 0.5 : clamp(t / (stay + FADE), 0, 1), c = stage.cam(k), v = stage.v * (calm ? 0.2 : 1); off += v * dt; cam.position.set(...c.p); cam.position.y = Math.max(0.6, cam.position.y + (calm ? 0 : Math.sin(time * 0.5) * 0.08)); cam.lookAt(...c.l); cam.setViewOffset(W, H, W * c.side, H * (stage.globe ? 0 : cur?.kind === 'rig' ? 0.02 : tall() ? 0 : 0.075), W, H); cam.updateMatrixWorld();
  const ha = svc('homeassistant'); air.set(ha?.st, S.power); const hz = air.update(dt, time, stage.put.map((p) => p.o), H * R.getPixelRatio(), calm, budget < 1e6), den = mix(clamp(0.42 / Math.hypot(...c.p), 0.0045, 0.014) * hz, 0.085, mist); scene.fog.density = den; const u = sea.uniforms; u.t.value = time; u.uAmp.value = calm ? 0 : 1 + air.now.wind * 0.6; u.uDen.value = den * mix(2.1, 1.0, mist); u.uOff.value.set(0, off); u.uFl.value = off; u.uK.value = 1.6; u.uC0.value.set(0, 0); u.uGl.value = stage.globe ? 1 - mist : 0; sky.material.uniforms.m.value = mist; sky.position.copy(cam.position);
  let n = 0; stage.put.forEach((p) => {
    const o = p.o; if (p.v) p.z -= p.v * dt; if (p.v && Math.abs(p.z) > 130) { o.g.visible = false; return; } o.g.visible = true; if (o.bob && !calm) float(o, u, p.x, p.z, p.ry || 0); else { o.g.position.set(p.x, o.y, p.z); o.g.rotation.set(0, p.ry || 0, 0); }
    if (n < MAX) { uS[n].set(p.x, p.z, o.hx, o.hz); uD[n].set(Math.cos(p.ry || 0), Math.sin(p.ry || 0), o.foam, (Math.hypot(o.hx, o.hz) + 3.7) ** 2); n++; }
    const dead = p.h.online === false, s = calm ? 0 : dt; o.fans.forEach((f, i) => { f.rotation.y += s * (9 + i * 2); }); if (!dead) o.spin.forEach(([f, r]) => { f.rotation.y += s * r; }); o.leds.forEach((f, i) => { f.material.color.set(!dead && Math.sin(time * (2 + (i * 7 % 5)) + i * 1.9) > -0.35 ? '#d9e08e' : '#3c4a40'); });
    if (o.part) { const pr = printer(p.h), z = clamp((pr?.pct || 50) / 100, 0.03, 1); o.part.scale.y = z; o.part.position.y = 0.35 + 0.31 * z; o.head.position.y = 0.35 + 0.62 * z + 0.25; o.ghost.visible = true; } if (o.head && !calm && printer(p.h)?.state === 'printing') { o.head.position.z = Math.sin(time * 1.7) * 0.35; o.noz.position.x = Math.sin(time * 3.1) * 0.35; }
    if (o.crane) o.crane.rotation.y = 2.6 + Math.sin(time * 0.16 + o.ph) * 0.7; if (o.pump) o.pump.position.y = o.pumpY + Math.sin(time * 1.1 + o.ph) * 1.1; if (o.beacon) o.beacon.visible = Math.sin(time * 2.6 + o.ph) > -0.2; if (o.flame) o.flame.scale.set(1, 0.85 + Math.sin(time * 13 + o.ph) * 0.13 + Math.sin(time * 7) * 0.1, 1);
  });
  u.uN.value = n; const hot = stage.put.find((p) => alarms().some((x) => x.host === p.h.id) && cur && (p.h.id === cur.id || cur.kind === 'fleet')), pulse = hot ? (0.8 + (calm ? 0 : Math.sin(time * 2.2) * 0.2)) * (1 - mist) : 0; u.uHot.value = pulse * 1.7; if (hot) { u.uHP.value.set(hot.x, hot.z); glow.position.set(hot.x + 3, 5, hot.z + 4); } glow.intensity = pulse * 42;
  globe.visible = !!stage.globe; if (stage.globe) { spinG.rotation.set(0.42, -0.95 + k * 1.15, 0); globe.userData.ring.rotation.y = time * 0.05; globe.position.y = 7.4 + (calm ? 0 : Math.sin(time * 0.5) * 0.1); flows.forEach((f) => { const z = calm ? 0.8 : (time * f.sp + f.t0 * 2.2) % 2.2; f.m.uniforms.k.value = z; const e = clamp((z - 1) / 0.7, 0, 1); f.mark.visible = z > 1 && e < 1; f.mark.scale.setScalar(0.05 + e * (f.hot ? 0.75 : 0.4)); f.mark.material.opacity = (1 - e) * (f.hot ? 1 : 0.8); }); }
  const ship = $('#route svg'), bar = $('#route'), w = bar.clientWidth / stops.length; if (ship && stops.length) ship.style.transform = `translateX(${(idx + clamp(t / stay, 0, 1) * 0.86) * w}px)`;
  post();
}

// ---------- Dauerbetrieb und kleine Bedienung, die nur bei Mausbewegung erscheint
const jump = (d) => { if (cur) { resume = null; go(idx + d); } }; let idle; const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 3500); }; addEventListener('pointermove', wake); addEventListener('pointerdown', wake); addEventListener('keydown', wake); wake();
const pause = () => { hold = !hold; $('#hold').textContent = hold ? 'Continue' : 'Pause'; }; $('#prev').onclick = () => jump(-1); $('#next').onclick = () => jump(1); $('#hold').onclick = pause;
addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') jump(1); else if (e.key === 'ArrowLeft') jump(-1); else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); pause(); } });
$('#full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { $('#full').hidden = true; }); if (!document.fullscreenEnabled) $('#full').hidden = true;
canvas.addEventListener('webglcontextlost', () => setTimeout(() => location.reload(), 5000)); addEventListener('hashchange', () => location.reload());
// Bildschirm wach halten, wo der Browser das erlaubt (nur über HTTPS)
const awake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); }; awake(); document.addEventListener('visibilitychange', awake);
window.wall = { go: (i) => { enter(i); mist = 0; }, set: (x) => { t = x; }, get stops() { return stops; } };

await Promise.race([document.fonts.load('600 40px Outfit').catch(() => {}), new Promise((r) => setTimeout(r, 1500))]); size(); await load(); requestAnimationFrame(frame); setInterval(load, 5000);

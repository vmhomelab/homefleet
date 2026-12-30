// Ersetzt in der Demo den Homefleet-Server: beantwortet alle /api/-Anfragen direkt im Browser.
// Nichts verlässt die Seite, nach dem Neuladen ist alles wieder wie am Anfang.
{
  const D = window.DEMO_DATEN, now = Date.now, start = now(), shift = start - D.at, copy = (v) => JSON.parse(JSON.stringify(v));
  const move = (v) => { if (Array.isArray(v)) v.forEach((x, i) => { if (x && typeof x === 'object') move(x); else if (typeof x === 'number' && x > 1.7e12) v[i] = x + shift; }); else for (const k in v) { if (v[k] && typeof v[k] === 'object') move(v[k]); else if (typeof v[k] === 'number' && v[k] > 1.7e12) v[k] += shift; } };
  move(D);
  const host = (id) => D.hosts.find((h) => h.id === id), svc = (type) => D.svc.find((v) => v.type === type), walk = (v, by, lo, hi) => Math.min(hi, Math.max(lo, v + (Math.random() - 0.5) * by));
  const base = new Map(); D.hosts.forEach((h) => { base.set(h, h.cpu); h.units?.forEach((u) => base.set(u, u.cpu)); });
  const near = (o, by) => { const b = base.get(o); if (b != null) o.cpu = Math.max(0.1, walk(o.cpu + (b - o.cpu) * 0.25, by, 0, 100)); };
  const note = (sev, text) => D.events.unshift({ ts: now(), sev, text });
  class Nein extends Error {}
  const nein = (t) => { throw new Nein(t); };

  let last = 0;
  function tick() {
    if (now() - last < 1500) return; last = now();
    D.at = now(); D.svc.forEach((v) => { v.at = now() - Math.round(Math.random() * 4000); });
    D.hosts.forEach((h) => { if (h.online === false) return; if (h.cpu != null) near(h, 6); h.units?.forEach((u) => { if (u.st === 'run' && u.k !== 'disk') near(u, Math.max(0.4, base.get(u) * 0.4)); }); });
    const n = svc('netdata').data; n.cpu.push(walk(n.cpu.at(-1), 14, 8, 62)); n.cpu.shift(); n.ram.push(walk(n.ram.at(-1), 1, 50, 62)); n.ram.shift();
    svc('unifi').data.devices.forEach((d) => { d.rx = walk(d.rx, 9e7, 2e7, 4.2e8); d.tx = walk(d.tx, 2e7, 4e6, 6e7); });
    for (const t of ['adguard', 'pihole']) { const q = svc(t).data, l = { ...q.log[Math.floor(Math.random() * q.log.length)], at: now() }; if (!q.on) l.bad = false; q.log.unshift(l); q.log.length = 6; q.total += 3; q.series.at(-1)[0] += 3; if (l.bad) { q.blocked++; q.series.at(-1)[1]++; } }
    svc('beszel').data.systems.forEach((s) => { const h = host(s.n); if (h && s.st === 'up') Object.assign(s, { cpu: h.cpu, ram: h.ram }); });
    svc('printbuddy').data.printers.forEach((p) => { if (p.state === 'printing' && p.pct < 99) { p.pct = Math.min(99, p.pct + 0.05); p.layer = Math.round(p.layers * p.pct / 100); } });
  }

  const LOG = {
    immich: ['Immich server listening on port 2283', 'Database connection established', 'Healthcheck: machine learning is not responding', 'Healthcheck: machine learning is not responding'],
    jellyfin: ['Startup complete 0:00:06.41', 'Scanning library', '3 new episodes added', 'Playback started: living room'],
    nextcloud: ['Apache is running', 'cron.php: 14 jobs done', 'Previews generated'], postgres: ['database system is ready to accept connections', 'checkpoint starting: time', 'checkpoint complete'],
    traefik: ['Configuration loaded', 'Certificate renewed: cloud.example.com', 'Active routers: 11'],
  };
  const unitOf = (id) => D.hosts.flatMap((h) => h.units || []).find((u) => u.id === id);
  function logs(id) { const u = unitOf(id); if (!u) return ''; const l = LOG[u.n] || ['Service started', 'Ready on port ' + u.port, 'Healthcheck ok']; return l.map((t, i) => new Date(now() - (l.length - i) * 47e3).toLocaleTimeString('en-GB') + '  ' + t).join('\n'); }
  const PK = [['openssl', '3.5.1-1', '3.5.1-1+deb13u1', 1], ['libssl3t64', '3.5.1-1', '3.5.1-1+deb13u1', 1], ['curl', '8.14.1-2', '8.14.1-2+deb13u2'], ['systemd', '257.7-1', '257.8-1'], ['tzdata', '2025b-4', '2025b-5'], ['base-files', '13.8', '13.8+deb13u1'], ['nano', '8.4-1', '8.4-1+deb13u1'], ['rsync', '3.4.1-5', '3.4.1-6'], ['git', '2.47.3-0', '2.47.3-1'], ['bash', '5.2.37-2', '5.2.37-3'], ['less', '668-1', '668-2'], ['htop', '3.4.1-5', '3.4.1-6']];

  function act({ conn, name, target }) {
    const v = D.svc.find((q) => q.id === conn), u = unitOf(target);
    if (u) { if (name === 'stop') { Object.assign(u, { st: 'stop', cpu: 0, info: 'Exited (0)' }); note(1, u.n + ' was stopped'); } else { Object.assign(u, { st: 'restart', bad: false }); if (u.n === 'immich') D.problems = D.problems.filter((p) => !p.key.endsWith(':immich')); setTimeout(() => { Object.assign(u, { st: 'run', cpu: base.get(u), info: 'Up 3 seconds' }); note(0, u.n + ' is running again'); }, 3500); } return {}; }
    if (v.type === 'adguard' || v.type === 'pihole') { v.data.on = name === 'resume'; if (!v.data.on) setTimeout(() => { v.data.on = true; }, 3e5); }
    if (v.type === 'printbuddy') { const p = v.data.printers.find((q) => String(q.id) === target); if (p) p.state = name === 'pause' ? 'paused' : 'printing'; }
    if (v.type === 'zabbix') v.data.list.forEach((l) => { if (l.id === target) l.ack = true; });
    return {};
  }
  function history(id) { const h = host(id); if (!h || h.cpu == null) return []; const s = [...id].reduce((a, c) => a + c.charCodeAt(0), 0), b = base.get(h); return Array.from({ length: 145 }, (_, i) => { const w = Math.sin(i / 23 + s) * 0.3 + Math.sin(i / 5.3 + s * 2) * 0.16 + Math.sin(i * 1.9 + s) * 0.07; return { ts: now() - (144 - i) * 6e5, cpu: Math.max(1, b * (1 + w)), ram: Math.max(1, Math.min(98, h.ram + w * 7)) }; }); }

  const de = (n) => Math.round(n).toLocaleString('en-GB'), list = (l) => l.map((x) => '• ' + x).join('\n');
  function answer(q) {
    q = q.toLowerCase(); const run = D.hosts.flatMap((h) => (h.units || []).filter((u) => u.k !== 'disk' && u.st === 'run').map((u) => ({ ...u, h: h.id })));
    if (/update|patch|upgrade/.test(q)) return 'docker-01 has 12 pending updates, 2 of them security-related (openssl and libssl). pve-02 has 3 regular updates, nas-01 is up to date.\n\nI would start with docker-01. The host needs a restart afterwards. You can install the updates in Patchhaven.';
    if (/storage|space|full|disk/.test(q)) return 'Space is tightest on these devices:\n\n' + list(D.hosts.filter((h) => h.disk).sort((a, b) => b.disk - a.disk).slice(0, 3).map((h) => `${h.id}: ${de(h.disk)}% full`)) + '\n\nOn docker-01, old images and logs are worth a look.';
    if (/cpu|load|\bram\b|memory|slow|busy/.test(q)) return 'The busiest right now:\n\n' + list(run.sort((a, b) => b.cpu - a.cpu).slice(0, 4).map((u) => `${u.n} on ${u.h}: ${de(u.cpu)}% CPU`)) + '\n\nAll of this is within the usual range.';
    if (/dns|\bads?\b|adguard|pi-?hole|block/.test(q)) { const a = svc('adguard').data, p = svc('pihole').data; return `AdGuard blocked ${de(a.blocked)} of ${de(a.total)} queries, Pi-hole ${de(p.blocked)} of ${de(p.total)}. The living room TV sends the most queries.`; }
    if (/print/.test(q)) { const p = svc('printbuddy').data.printers[0]; return `The printer is ${de(p.pct)}% through “${p.job}”, layer ${p.layer} of ${p.layers}. About ${p.left} minutes to go. “Rack panel” is next in the queue.`; }
    if (/going on|happen|wrong|problem|error|fail|status|cause|offline|why|health|homelab|doing|how/.test(q)) return D.problems.length ? 'Here is what I noticed:\n\n' + list([...D.problems].sort((a, b) => b.sev - a.sev).map((p) => `${p.text} (${p.host}, reported by ${p.src})`)) + '\n\n' + (host('nas-01').online === false ? 'nas-01 is the most urgent. Check power and the network cable first.' : 'None of this is urgent.' + (D.problems.some((p) => p.key.endsWith(':immich')) ? ' For immich, restarting the container often helps.' : '')) : 'All quiet, there are no problems.';
    return `My answers in this demo are prepared. Ask me, for example, what is going on, which updates are pending, where storage is running low or what the printer is doing.\n\nIn your own Homefleet, a language model answers through Ollama or Hermes.`;
  }
  function ask({ chat }) { const parts = answer(chat.at(-1)?.content || '').match(/\S+\s*/g), enc = new TextEncoder(); return new Response(new ReadableStream({ async start(c) { await new Promise((r) => setTimeout(r, 500)); for (const p of parts) { c.enqueue(enc.encode(p)); await new Promise((r) => setTimeout(r, 28)); } c.close(); } })); }

  const API = {
    me: () => ({ setup: false, in: true }), state: () => { tick(); return { at: D.at, hosts: D.hosts, problems: D.problems, svc: D.svc }; }, events: () => D.events, scan: () => ({}), act,
    ack: ({ keys, hours, undo }) => { D.problems.forEach((p) => { if (!keys.includes(p.key)) return; if (undo) delete p.ack; else p.ack = { at: now(), until: hours ? now() + hours * 36e5 : 0 }; note(0, (undo ? 'Acknowledgement removed: ' : 'Acknowledged: ') + p.text); }); D.problems.sort((a, b) => !!a.ack - !!b.ack || b.sev - a.sev); return {}; },
    history: (_b, u) => history(u.searchParams.get('host')), detail: ({ what, target }) => ({ data: what === 'logs' ? logs(target) : target === '1' ? PK.map(([n, from, to, sec]) => ({ n, from, to, sec: !!sec })) : target === '2' ? PK.slice(5, 8).map(([n, from, to]) => ({ n, from, to, sec: false })) : [] }),
    admin: () => ({ ...D.admin, status: D.svc.map(({ data, ...v }) => v) }),
    conn: () => nein('The demo cannot connect to real devices.'), 'conn/test': () => nein('The demo cannot connect to real devices.'), 'conn/delete': () => nein('Connections cannot be removed in the demo.'),
    host: (b) => { const id = String(b.id || '').trim().slice(0, 32); if (!id) nein('Please enter a name.'); if (id !== b.was && D.hosts.some((h) => h.id.toLowerCase() === id.toLowerCase())) nein('This name is already in use.'); const was = b.was && host(b.was), h = { id, type: b.type, kind: b.kind || undefined, online: true, own: true, on: b.on || '', info: '', ...(was?.units && was.type === b.type ? { units: was.units, cpu: was.cpu, ram: was.ram, disk: was.disk } : {}) }; if (was) { D.hosts.splice(D.hosts.indexOf(was), 1, h); D.admin.own = D.admin.own.filter((o) => o.id !== b.was); } else D.hosts.push(h); base.set(h, h.cpu); D.admin.own.push({ id, type: b.type, kind: b.kind || '', check: b.check || '', on: b.on || '' }); return {}; },
    'host/delete': (b) => { D.hosts = D.hosts.filter((h) => h.id !== b.id || !h.own); D.admin.own = D.admin.own.filter((o) => o.id !== b.id); return {}; },
    password: () => nein('The demo has no password.'), logout: () => nein('The demo has no sign-in.'), login: () => ({}), setup: () => ({}),
  };
  const real = window.fetch.bind(window);
  window.fetch = async (url, o = {}) => {
    const u = new URL(url, location.href); if (!u.pathname.startsWith('/api/')) return real(url, o);
    const name = u.pathname.slice(5), body = o.body ? JSON.parse(o.body) : {}; await new Promise((r) => setTimeout(r, 60)); const say = (code, v) => new Response(JSON.stringify(v), { status: code, headers: { 'content-type': 'application/json' } });
    try { if (name === 'ask') return ask(body); if (!API[name]) return say(404, { error: 'This is not available in the demo.' }); return say(200, copy(await API[name](body, u))); } catch (e) { if (!(e instanceof Nein)) console.error(e); return say(400, { error: e.message }); }
  };
  // Verweise auf Beispieladressen führen ins Leere, also hier abfangen.
  addEventListener('click', (e) => { const a = e.target.closest?.('a[target=_blank]'); if (a) { e.preventDefault(); const t = document.querySelector('#toast'); if (t) { t.textContent = 'This link leads nowhere in the demo.'; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2600); } } }, true);

  // Störung zum Ausprobieren: Das NAS fällt aus.
  window.demoStoerung = (on) => {
    const h = host('nas-01'); if (!h) return; h.online = !on; const s = svc('beszel').data.systems.find((x) => x.n === 'nas-01'); if (s) s.st = on ? 'down' : 'up'; D.problems = D.problems.filter((p) => p.key !== 'demo:nas');
    if (on) D.problems.unshift({ key: 'demo:nas', sev: 3, host: 'nas-01', src: 'Beszel', text: 'nas-01 is offline', since: now() - 9e4 }); note(on ? 3 : 0, on ? 'nas-01 is offline' : 'nas-01 is reachable again'); last = 0;
  };
}

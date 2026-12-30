import { basic, call, HttpError, pool } from '../http.ts';
import { prtgData } from '../views.ts';
import type { Conn, Host, Plugin, Problem } from '../types.ts';

const top = (l: any[] = [], n = 6) => l.slice(0, n).map((o) => { const [k, v] = Object.entries(o)[0] || ['', 0]; return [k, Number(v)]; });

// Lange Verläufe tageweise zusammenfassen, vom Ende her gezählt
const daily = (l: [number, number][]) => { const out: [number, number][] = []; for (let e = l.length; e > 0; e -= 24) out.unshift(l.slice(Math.max(0, e - 24), e).reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0])); return out; };
const add = (l: [number, number][], i: 0 | 1) => l.reduce((a, x) => a + x[i], 0);

// ---------- AdGuard Home
export const adguard: Plugin = {
  type: 'adguard', name: 'AdGuard', group: 'dienst', example: 'http://192.168.1.21', user: 'Username', secret: 'Password', hint: 'The same credentials as in the AdGuard Home interface.', acts: 'Pause the filter for 5 minutes',
  async poll(c) {
    const headers = basic(c.user, c.secret), want = Number(c.range) || 0, stats = () => call(c, '/control/stats', { headers });
    // Mehr als AdGuard aufbewahrt, lehnt es mit 400 ab. Dann gilt sein eigener Zeitraum.
    const [s, st, q] = await Promise.all([want ? call(c, `/control/stats?recent=${want * 36e5}`, { headers }).catch((e) => { if (e instanceof HttpError && e.status === 400) return stats(); throw e; }) : stats(), call(c, '/control/status', { headers }), call(c, '/control/querylog?limit=12', { headers }).catch(() => ({ data: [] }))]);
    let series: [number, number][] = (s.dns_queries || []).map((v: number, i: number) => [v, s.blocked_filtering?.[i] || 0]), total = s.num_dns_queries, blocked = s.num_blocked_filtering, unit = s.time_units; const step = unit === 'days' ? 24 : 1, all = series.length * step; let hours = all;
    // AdGuard vor 0.107.72 kennt den Zeitraum nicht und schickt alles: dann selbst zuschneiden, soweit die Auflösung reicht.
    if (want && all > want && want % step === 0) { series = series.slice(-want / step); hours = want; total = add(series, 0); blocked = add(series, 1); }
    if (unit === 'hours' && series.length > 48) { series = daily(series); unit = 'days'; }
    return { data: { hours, topHours: all, want, total, blocked, ms: (s.avg_processing_time || 0) * 1000, on: !!st.protection_enabled, unit, series, topBlocked: top(s.top_blocked_domains), topClients: top(s.top_clients),
      log: (q.data || []).map((x: any) => ({ d: x.question?.name || '', w: x.client_info?.name || x.client || '', bad: /^Filtered/.test(x.reason || ''), at: Date.parse(x.time) })) } };
  },
  async act(c, _m, name) { if (name !== 'pause' && name !== 'resume') throw new Error('Unknown action.'); await call(c, '/control/protection', { method: 'POST', raw: true, headers: basic(c.user, c.secret), body: name === 'pause' ? { enabled: false, duration: 300_000 } : { enabled: true } }); }
};

// ---------- Pi-hole ab Version 6
async function ph(c: Conn, mem: Record<string, any>, path: string, o: any = {}): Promise<any> {
  const login = async () => { const r = await call(c, '/api/auth', { method: 'POST', body: { password: c.secret } }); if (!r.session?.valid) throw new HttpError(401, ''); mem.sid = r.session.sid || '-'; };
  if (!mem.sid) await login(); const go = () => call(c, path, { ...o, headers: mem.sid === '-' ? {} : { 'X-FTL-SID': mem.sid } });
  try { return await go(); } catch (e) { if (!(e instanceof HttpError && e.status === 401)) throw e; await login(); return go(); }
}
export const pihole: Plugin = {
  type: 'pihole', name: 'Pi-hole', group: 'dienst', example: 'http://192.168.1.22', secret: 'App password', secretOptional: true, hint: 'Pi-hole 6 or later. You can create an app password under Settings, Web interface / API.', acts: 'Pause the filter for 5 minutes',
  async poll(c, mem) {
    const want = Number(c.range) || 24, now = Math.floor(Date.now() / 1000), span = `from=${now - want * 3600}&until=${now}`; let old = mem.db;
    // Andere Zeiträume kommen aus der Langzeitdatenbank. Das ist für Pi-hole Arbeit, deshalb nur alle paar Minuten.
    if (want !== 24 && !(old?.want === want && Date.now() - old.at < (want > 24 ? 10 : 1) * 60_000)) {
      const get = (p: string) => ph(c, mem, p, { timeout: 40_000 });
      try { const s = await get('/api/stats/database/summary?' + span), h = await get('/api/history/database?' + span), td = await get(`/api/stats/database/top_domains?${span}&blocked=true&count=6`), tc = await get(`/api/stats/database/top_clients?${span}&count=6`); old = { s: { queries: { total: s.sum_queries, blocked: s.sum_blocked } }, h, td, tc }; }
      catch (e) { if (e instanceof HttpError && e.status === 401) throw e; old = { fail: true }; } Object.assign(old, { want, at: Date.now() }); mem.db = old;
    }
    const db = want !== 24 && !old.fail ? old : null, part = (p: string) => ph(c, mem, p).catch(() => null), s = db?.s || await ph(c, mem, '/api/stats/summary'), [h, td, tc, q, b] = await Promise.all([db?.h || part('/api/history'), db?.td || part('/api/stats/top_domains?blocked=true&count=6'), db?.tc || part('/api/stats/top_clients?count=6'), part('/api/queries?length=12'), part('/api/dns/blocking')]), hours_ = db ? want : 24;
    const hours = new Map<number, [number, number]>(); for (const x of h?.history || []) { const k = Math.floor(x.timestamp / 3600), v = hours.get(k) || [0, 0]; v[0] += x.total; v[1] += x.blocked; hours.set(k, v); }
    const times = (q?.queries || []).map((x: any) => x.reply?.time).filter((x: any) => x > 0);
    let series: [number, number][] = [], unit = 'hours'; if (hours.size) { const end = Math.max(...hours.keys()); series = Array.from({ length: hours_ }, (_, i) => hours.get(end - hours_ + 1 + i) || [0, 0]); } if (series.length > 48) { series = daily(series); unit = 'days'; }
    return { data: { hours: hours_, topHours: hours_, want: c.range ? want : 0, total: s.queries.total, blocked: s.queries.blocked, ms: times.length ? (times.reduce((a: number, x: number) => a + x, 0) / times.length) * 1000 : null, on: b ? b.blocking === 'enabled' : true, unit, series,
      topBlocked: (td?.domains || []).map((x: any) => [x.domain, x.count]), topClients: (tc?.clients || []).map((x: any) => [x.name || x.ip, x.count]),
      log: (q?.queries || []).map((x: any) => ({ d: x.domain, w: x.client?.name || x.client?.ip || '', bad: /GRAVITY|DENYLIST|REGEX|BLOCKED|SPECIAL_DOMAIN/.test(x.status || ''), at: x.time * 1000 })) } };
  },
  async act(c, mem, name) { if (name !== 'pause' && name !== 'resume') throw new Error('Unknown action.'); await ph(c, mem, '/api/dns/blocking', { method: 'POST', body: name === 'pause' ? { blocking: false, timer: 300 } : { blocking: true, timer: null } }); }
};

// ---------- Printbuddy
const pk = (c: Conn) => ({ 'X-API-Key': c.secret });
export const printbuddy: Plugin = {
  type: 'printbuddy', name: 'Printbuddy', group: 'dienst', example: 'http://192.168.1.20:8000', secret: 'API key', secretOptional: true, hint: 'Create the key in the Printbuddy settings.', acts: 'Control printers: pause, resume and stop prints, speed, temperatures, fans, light and assigned smart plugs. If sign-in is turned on in Printbuddy, the API key also needs permission to control printers',
  async poll(c, mem) {
    const headers = pk(c), list = await call<any[]>(c, '/api/v1/printers/', { headers }), problems: Problem[] = [], done: any[] = [], was: Record<string, { on: boolean; job: string }> = (mem.was ||= {});
    const printers = await pool(list.slice(0, 8), 4, async (p) => {
      const s = await call(c, `/api/v1/printers/${p.id}/status`, { headers }), st = String(s.state || '').toUpperCase(), on = !!s.connected;
      for (const e of (s.hms_errors || []).slice(0, 3)) problems.push({ key: `pb:${c.id}:${p.id}:${e.code}`, sev: 2, host: p.name, src: 'Printbuddy', text: `${p.name} reports error ${e.code ?? ''}`.trim() });
      const job = s.subtask_name || s.current_print || '', busy = /RUN|PRINT|PREPARE|PAUSE/.test(st), w = was[p.id]; if (on) { if (w?.on && !busy && (/FINISH|COMPLETE|SUCCESS|FAIL|ABORT|CANCEL/.test(st) || (s.progress ?? 0) >= 99)) done.push({ id: String(p.id), n: p.name, job: w.job || job, ok: !/FAIL|ABORT|CANCEL/.test(st) }); was[p.id] = { on: busy, job }; }
      // Was sich steuern lässt. Nur Bambu-Drucker kennen die vier Geschwindigkeitsstufen.
      const T = s.temperatures || {}, bambu = !p.provider || p.provider === 'bambu', fans = [['part', s.cooling_fan_speed], ['aux', s.big_fan1_speed], ['chamber', s.big_fan2_speed]].filter(([, v]) => typeof v === 'number');
      const ctl = !on ? (s.awaiting_plate_clear ? { plate: true } : null) : { speed: bambu ? s.speed_level || 2 : null, nozzle: T.nozzle == null ? null : Math.round(T.nozzle_target || 0), bed: T.bed == null ? null : Math.round(T.bed_target || 0), chamber: s.chamber_heater_supported ? Math.round(T.chamber_target || 0) : null, max: { nozzle: 350, bed: 140, chamber: Math.min(80, s.chamber_temp_max || 60) }, fans: Object.fromEntries(fans), light: s.chamber_light_supported === false ? null : !!s.chamber_light, plate: !!s.awaiting_plate_clear, errors: (s.hms_errors || []).length };
      return { ctl, stage: s.stg_cur >= 0 && busy ? s.stg_cur_name || '' : '', id: p.id, n: p.name, on, state: !on ? 'offline' : /RUN|PRINT|PREPARE/.test(st) ? 'printing' : /PAUSE/.test(st) ? 'paused' : 'ready', job: s.subtask_name || s.current_print || '', pct: s.progress ?? null, left: s.remaining_time ?? null, layer: s.layer_num ?? null, layers: s.total_layers ?? null, nozzle: s.temperatures?.nozzle ?? null, bed: s.temperatures?.bed ?? null };
    });
    // Steckdosen, die in Printbuddy einem Drucker zugeordnet sind. MQTT-Steckdosen lassen sich nur ablesen, Skripte nur starten.
    const all = await call<any[]>(c, '/api/v1/smart-plugs/', { headers }).catch(() => []), plugs = await pool((Array.isArray(all) ? all : []).filter((x) => x.printer_id && x.enabled !== false && printers.some((p) => p.id === x.printer_id)).slice(0, 24), 6, async (x) => {
      const script = /^script\./.test(x.ha_entity_id || ''), s = script ? null : await call(c, `/api/v1/smart-plugs/${x.id}/status`, { headers, timeout: 5000 }).catch(() => null);
      return { id: x.id, p: x.printer_id, n: String(x.name || 'Smart plug').slice(0, 60), kind: script ? 'script' : x.plug_type === 'mqtt' ? 'read' : 'plug', on: script || !s || s.reachable === false ? null : /^on$/i.test(s.state || '') ? true : /^off$/i.test(s.state || '') ? false : null, main: !script && x.controls_printer_power !== false, watt: s?.energy?.power ?? null, kwh: s?.energy?.today ?? null };
    });
    for (const p of printers as any[]) { p.plugs = plugs.filter((x) => x.p === p.id).map(({ p: _p, ...x }) => x); p.cut = !p.on && p.plugs.some((x: any) => x.main && x.on === false); if (p.cut) p.state = 'off'; }
    mem.list = printers.map(({ id, n, state, plugs }: any) => ({ id, n, state, plugs }));
    const [queue, spools] = await Promise.all([call<any[]>(c, '/api/v1/queue/?status=pending', { headers }).catch(() => []), call<any[]>(c, '/api/v1/inventory/spools', { headers }).catch(() => [])]);
    const hosts = printers.map((p): Host => ({ id: p.n, type: 'device', kind: 'printer', conn: c.id, dev: String(p.id), online: (p as any).cut ? null : p.on, info: '3D printer', facts: [['Status', p.state === 'off' ? 'switched off' : p.state], ...(p.pct !== null && p.state !== 'ready' ? [['Progress', Math.round(p.pct) + '%'] as [string, string]] : []), ...(p.nozzle !== null ? [['Nozzle', Math.round(p.nozzle) + ' °C'] as [string, string]] : [])] }));
    return { hosts, problems, done, data: { printers, queue: queue.filter((q) => q.status === 'pending').slice(0, 12).map((q) => ({ n: q.archive_name || q.library_file_name || 'Job ' + q.id, s: q.print_time_seconds })), spools: spools.filter((s) => !s.archived_at && s.label_weight > 0).map((s) => ({ n: [s.material, s.subtype, s.color_name].filter(Boolean).join(' '), g: Math.max(0, Math.round(s.label_weight - (s.weight_used || 0))), of: s.label_weight })).sort((a, b) => a.g / a.of - b.g / b.of).slice(0, 8) } };
  },
  async act(c, mem, name, target) {
    const [id, value] = target.split('/'), n = Number(value), p = ((mem.list || []) as any[]).find((x) => String(x.id) === id), busy = p?.state === 'printing' || p?.state === 'paused', whole = (min: number, max: number) => { if (!/^\d+$/.test(value || '') || n < min || n > max) throw new Error(`Please enter a number from ${min} to ${max}.`); return n; };
    if (!p) throw new Error('This printer does not exist.');
    if (name === 'plug-on' || name === 'plug-off') { const x = p.plugs.find((q: any) => String(q.id) === value), on = name === 'plug-on'; if (!x || x.kind === 'read' || (x.kind === 'script' && !on)) throw new Error('This smart plug cannot be switched.'); await call(c, `/api/v1/smart-plugs/${x.id}/control`, { method: 'POST', headers: pk(c), body: { action: on ? 'on' : 'off' }, timeout: 20_000 }); return `${p.n}: ${x.n} ${x.kind === 'script' ? 'started' : 'turned ' + (on ? 'on' : 'off')}`; }
    const go = (path: string) => call(c, `/api/v1/printers/${id}/${path}`, { method: 'POST', headers: pk(c), timeout: 20_000 });
    const C: Record<string, () => [string, string]> = {
      pause: () => ['print/pause', 'print paused'], resume: () => ['print/resume', 'print resumed'], stop: () => ['print/stop', 'print stopped'], plate: () => ['clear-plate', 'plate confirmed as cleared'], clear: () => ['hms/clear', 'error messages cleared'],
      home: () => { if (busy) throw new Error('The printer is busy.'); return ['home-axes?axes=all', 'axes homed']; },
      speed: () => [`print-speed?mode=${whole(1, 4)}`, 'speed set to ' + ['Silent', 'Standard', 'Sport', 'Ludicrous'][n - 1]], light: () => [`chamber-light?on=${whole(0, 1) === 1}`, 'light turned ' + (n ? 'on' : 'off')],
      nozzle: () => [`temperature/nozzle?target=${whole(0, 350)}`, n ? `nozzle set to ${n} °C` : 'nozzle heater turned off'], bed: () => [`temperature/bed?target=${whole(0, 140)}`, n ? `bed set to ${n} °C` : 'bed heater turned off'], chamber: () => [`temperature/chamber?target=${whole(0, 80)}`, n ? `chamber set to ${n} °C` : 'chamber heater turned off'],
      ...Object.fromEntries([['part', 'part'], ['aux', 'auxiliary'], ['chamber', 'chamber']].map(([k, t]) => ['fan-' + k, (): [string, string] => [`fan-speed?fan=${k}&speed=${whole(0, 100)}`, `${t} fan set to ${n}%`]]))
    };
    if (!Object.hasOwn(C, name)) throw new Error('Unknown action.'); const [path, text] = C[name](); await go(path); return `${p.n}: ${text}`;
  }
};

// ---------- Uptime Kuma über die Prometheus-Schnittstelle
export function prom(text: string) { const out: { n: string; l: Record<string, string>; v: number }[] = []; for (const line of text.split('\n')) { const m = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})?\s+(\S+)/.exec(line); if (!m || line[0] === '#') continue; const l: Record<string, string> = {}; for (const q of (m[2] || '').matchAll(/([\w]+)="((?:[^"\\]|\\.)*)"/g)) l[q[1]] = q[2].replace(/\\(.)/g, (_, x) => (x === 'n' ? '\n' : x)); out.push({ n: m[1], l, v: Number(m[3]) }); } return out; }
export const kuma: Plugin = {
  type: 'kuma', name: 'Uptime Kuma', group: 'dienst', example: 'http://192.168.1.20:3001', user: 'Username (leave empty for an API key)', secret: 'API key or password', hint: 'Create an API key in the Uptime Kuma settings. In newer versions, also enable the Prometheus endpoint there.',
  async poll(c, mem) {
    const t = prom((await call<Buffer>(c, '/metrics', { raw: true, headers: { ...basic(c.user, c.secret), accept: 'text/plain' } })).toString('utf8')), by = new Map<string, any>(), key = (l: Record<string, string>) => l.monitor_id || l.monitor_name;
    for (const m of t) { if (!m.n.startsWith('monitor_') || !key(m.l)) continue; const o = by.get(key(m.l)) || { n: m.l.monitor_name, type: m.l.monitor_type, st: null, ms: null, ups: {}, cert: null }; by.set(key(m.l), o); if (m.n === 'monitor_status') o.st = m.v; if (m.n === 'monitor_response_time' && m.v >= 0) o.ms = m.v; if (m.n === 'monitor_uptime_ratio') o.ups[m.l.window === '720h' ? '30d' : m.l.window] = m.v; if (m.n === 'monitor_cert_days_remaining') o.cert = m.v; }
    if (!by.size) throw new Error('No monitors found. Is the Prometheus endpoint enabled in Uptime Kuma?');
    const beats = (mem.beats ||= {}), problems: Problem[] = [];
    const monitors = [...by].filter(([, m]) => m.type !== 'group' && m.st !== null).map(([k, m]) => { const b = (beats[k] ||= []); b.push(m.st); if (b.length > 40) b.shift(); if (m.st === 0) problems.push({ key: `uk:${c.id}:${k}`, sev: 3, src: 'Uptime Kuma', text: `${m.n} is not reachable` }); if (m.cert !== null && m.cert < 14) problems.push({ key: `uc:${c.id}:${k}`, sev: 1, src: 'Uptime Kuma', text: `Certificate of ${m.n} expires in ${Math.round(m.cert)} days` }); return { ...m, id: k, beats: [...b] }; });
    return { problems, data: { monitors } };
  }
};

// ---------- PRTG
export const prtg: Plugin = {
  type: 'prtg', name: 'PRTG', group: 'dienst', example: 'https://192.168.1.30', secret: 'API key', hint: 'Create an API key with read access under Setup, Account Settings, API Keys.',
  async poll(c) {
    const r = await call(c, '/api/table.json?content=sensors&output=json&count=5000&columns=objid,device,group,sensor,status,message,lastvalue&apitoken=' + encodeURIComponent(c.secret), { timeout: 20_000 }), problems: Problem[] = [];
    const strip = (t: any) => String(t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const kind = (s: number) => (s === 3 ? 'up' : s === 4 || s === 10 ? 'warn' : s === 5 || s === 13 || s === 14 ? 'down' : [7, 8, 9, 11, 12].includes(s) ? 'paused' : 'other');
    const sensors = (r.sensors || []).map((s: any) => { const k = kind(Number(s.status_raw)); if (k === 'down' && Number(s.status_raw) !== 13) problems.push({ key: `pr:${c.id}:${s.objid}`, sev: 2, host: s.device, src: 'PRTG', text: `${s.device}: ${s.sensor}` }); return { id: s.objid, g: s.group || 'No group', k, n: s.sensor, d: s.device, m: strip(s.message_raw || s.message), v: strip(s.lastvalue) }; });
    return { problems, keep: sensors, data: prtgData(sensors) };
  }
};

// ---------- Netdata
export const netdata: Plugin = {
  type: 'netdata', name: 'Netdata', group: 'dienst', example: 'http://192.168.1.11:19999', user: 'Username (only if a login is in front of it)', secret: 'Password', secretOptional: true, hint: 'The values apply to the machine this Netdata agent runs on.', opts: [{ key: 'host', label: 'Belongs to host', placeholder: 'e.g. pve-01' }],
  async poll(c) {
    const headers: Record<string, string> = c.user ? basic(c.user, c.secret) : {}, chart = async (id: string, sec = 60) => { const r = await call(c, `/api/v1/data?chart=${id}&after=-${sec}&points=60&format=json`, { headers }); const d = r.data ? r : r.result; return { l: d.labels as string[], rows: [...d.data].reverse() as number[][] }; };
    const sum = (r: { l: string[]; rows: number[][] }, skip: string[]) => r.rows.map((v) => v.reduce((s, x, i) => (i && !skip.includes(r.l[i]) ? s + Math.abs(x || 0) : s), 0));
    const load = async (sec: number) => { const cpu = sum(await chart('system.cpu', sec), ['idle']), r = await chart('system.ram', sec), iu = r.l.indexOf('used'), ram = r.rows.map((v) => { const all = v.slice(1).reduce((s, x) => s + (x || 0), 0); return all ? ((v[iu] || 0) / all) * 100 : 0; }), [net, io] = await Promise.all([chart('system.net', sec).then((r) => sum(r, []).map((v) => v / 1000)).catch(() => null), chart('system.io', sec).then((r) => sum(r, []).map((v) => v / 1024)).catch(() => null)]); return { cpu, ram, net, io }; };
    // Der aktuelle Wert kommt immer aus der letzten Minute, auch wenn die Kurve länger ist.
    const live = await load(60), sec = Number(c.range) || 60, { cpu, ram } = live, [long, al] = await Promise.all([sec > 60 ? load(sec) : live, call(c, '/api/v1/alarms', { headers }).catch(() => null)]);
    const alarms = Object.values(al?.alarms || {}).map((a: any) => ({ n: String(a.info || a.summary || a.name).slice(0, 160), v: a.value_string || '', crit: a.status === 'CRITICAL', key: a.name })), h = c.opt.host || '', problems = alarms.filter((a) => a.crit).map((a): Problem => ({ key: `nd:${c.id}:${a.key}`, sev: 2, host: h || undefined, src: 'Netdata', text: `${h || c.name}: ${a.n}` }));
    return { problems, metrics: h ? { [h]: { cpu: cpu.at(-1), ram: ram.at(-1), online: true } } : {}, data: { ...long, now: { cpu: cpu.at(-1), ram: ram.at(-1), net: live.net?.at(-1), io: live.io?.at(-1) }, alarms, host: h } };
  }
};

// ---------- Zabbix ab Version 6.4
const zb = async (c: Conn, method: string, params: unknown) => { const r = await call(c, '/api_jsonrpc.php', { method: 'POST', headers: { authorization: 'Bearer ' + c.secret, 'content-type': 'application/json-rpc' }, body: { jsonrpc: '2.0', method, params, id: 1 } }); if (r.error) throw /auth|session|token/i.test(r.error.data || '') ? new HttpError(401, '') : new Error('Zabbix reports: ' + String(r.error.data || r.error.message).slice(0, 120)); return r.result; };
export const zabbix: Plugin = {
  type: 'zabbix', name: 'Zabbix', group: 'dienst', example: 'http://192.168.1.25/zabbix', secret: 'API token', hint: 'Zabbix 6.4 or later. Create a token under Users, API tokens for an account with read access.', acts: 'Mark problems as seen',
  async poll(c) {
    const [p, hosts] = await Promise.all([zb(c, 'problem.get', { output: ['eventid', 'objectid', 'name', 'severity', 'clock', 'acknowledged'], sortfield: 'eventid', sortorder: 'DESC', limit: 100 }), zb(c, 'host.get', { countOutput: true, monitored_hosts: true })]);
    const tr = p.length ? await zb(c, 'trigger.get', { triggerids: [...new Set(p.map((x: any) => x.objectid))], output: ['triggerid'], selectHosts: ['name'] }) : [], where = new Map(tr.map((t: any) => [t.triggerid, t.hosts?.[0]?.name || '']));
    const list = p.map((x: any) => ({ id: x.eventid, n: x.name, sev: Number(x.severity), at: x.clock * 1000, ack: x.acknowledged === '1', host: where.get(x.objectid) || '' }));
    return { data: { list, hosts: Number(hosts) }, problems: list.filter((x: any) => x.sev >= 3 && !x.ack).map((x: any): Problem => ({ key: `zb:${c.id}:${x.id}`, sev: x.sev >= 4 ? 3 : 2, host: x.host, src: 'Zabbix', text: (x.host ? x.host + ': ' : '') + x.n, since: x.at })) };
  },
  async act(c, _m, name, id) { if (name !== 'ack' || !/^\d+$/.test(id)) throw new Error('Unknown action.'); await zb(c, 'event.acknowledge', { eventids: [id], action: 2 }); }
};

// ---------- UniFi Network, offizielle Integrations-Schnittstelle
const U = '/proxy/network/integration/v1', uk = (c: Conn) => ({ 'X-API-KEY': c.secret });
async function pages(c: Conn, path: string) { const out: any[] = []; for (let off = 0; off < 2000; ) { const r = await call(c, `${U}${path}?offset=${off}&limit=200`, { headers: uk(c) }); out.push(...r.data); off += r.data.length; if (!r.data.length || off >= r.totalCount) break; } return out; }
const has = (f: any, k: string) => (Array.isArray(f) ? f.includes(k) : !!f?.[k]);
export const unifi: Plugin = {
  type: 'unifi', name: 'UniFi', group: 'dienst', example: 'https://192.168.1.1', secret: 'API key', hint: 'Create it in UniFi Network under Settings, Control Plane, Integrations. Consoles usually have a self-signed certificate.', opts: [{ key: 'site', label: 'Site', placeholder: 'empty = first site' }], acts: 'Briefly cut power on PoE ports so the connected device restarts',
  async poll(c, mem) {
    const sites = await pages(c, '/sites'), site = sites.find((s) => !c.opt.site || s.name === c.opt.site || s.internalReference === c.opt.site); if (!site) throw new Error('This site does not exist.'); mem.site = site.id;
    const [devs, clients] = await Promise.all([pages(c, `/sites/${site.id}/devices`), pages(c, `/sites/${site.id}/clients`)]), problems: Problem[] = [];
    const devices = await pool(devs, 4, async (d) => {
      const on = d.state === 'ONLINE', get = (p: string) => (on ? call(c, `${U}/sites/${site.id}/devices/${d.id}${p}`, { headers: uk(c) }).catch(() => null) : null), [s, x] = await Promise.all([get('/statistics/latest'), get('')]), f = x?.features ?? d.features, ap = has(f, 'accessPoint'), gw = has(f, 'gateway') || /gateway|dream|express|\b(udm|ucg|uxg|usg|udr|ux7?)\b/i.test(d.model + ' ' + d.name);
      if (!on && /OFFLINE|DISCONNECTED|CONNECTION_INTERRUPTED/.test(d.state)) problems.push({ key: `uf:${c.id}:${d.id}`, sev: 3, host: d.name, src: 'UniFi', text: `${d.name} is offline` });
      return { id: d.id, n: d.name, model: d.model, ip: d.ipAddress, on, role: gw ? 'router' : ap && !has(f, 'switching') ? 'ap' : 'switch', up: x?.uplink?.deviceId || '', cpu: s?.cpuUtilizationPct ?? null, ram: s?.memoryUtilizationPct ?? null, uptime: s?.uptimeSec ?? null, rx: s?.uplink?.rxRateBps ?? null, tx: s?.uplink?.txRateBps ?? null, clients: clients.filter((k) => k.uplinkDeviceId === d.id).length,
        ports: (x?.interfaces?.ports || []).map((p: any) => ({ i: p.idx, on: p.state === 'UP', mb: p.speedMbps || 0, max: p.maxSpeedMbps || 0, poe: p.poe ? (p.poe.state === 'UP' ? 2 : 1) : 0 })) };
    });
    const hosts = devices.filter((d) => d.role !== 'ap').map((d): Host => ({ id: d.n, type: 'network', kind: d.role, conn: c.id, dev: d.id, online: d.on, cpu: d.cpu, ram: d.ram, disk: null, net: d.rx === null ? undefined : { rx: d.rx / 8, tx: (d.tx || 0) / 8 }, info: 'UniFi ' + d.model, facts: [...(d.ports.length ? [['Ports', d.ports.filter((p: any) => p.on).length + ' of ' + d.ports.length] as [string, string]] : []), ...(d.cpu !== null ? [['CPU', Math.round(d.cpu) + '%'] as [string, string]] : []), ...(d.ram !== null ? [['RAM', Math.round(d.ram) + '%'] as [string, string]] : [])] })), gw = devices.find((d) => d.role === 'router') || devices.find((d) => d.on && !d.up);
    const hist = (mem.hist ||= []); if (gw && gw.rx !== null) { hist.push([gw.rx / 1e6, (gw.tx || 0) / 1e6]); if (hist.length > 60) hist.shift(); }
    return { hosts, problems, data: { site: site.name, devices, clients: clients.length, wifi: clients.filter((k) => k.type === 'WIRELESS').length, gw: gw?.id || '', hist: [...hist] } };
  },
  async act(c, mem, name, t) { const m = /^([\w-]+)\/(\d+)$/.exec(t); if (name !== 'power' || !m || !mem.site) throw new Error('Unknown action.'); await call(c, `${U}/sites/${mem.site}/devices/${m[1]}/interfaces/ports/${m[2]}/actions`, { method: 'POST', headers: uk(c), body: { action: 'POWER_CYCLE' } }); }
};

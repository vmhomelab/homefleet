import { basic, call, HttpError, pool } from '../http.ts';
import type { Conn, Host, Plugin, Problem } from '../types.ts';

const top = (l: any[] = [], n = 6) => l.slice(0, n).map((o) => { const [k, v] = Object.entries(o)[0] || ['', 0]; return [k, Number(v)]; });

// ---------- AdGuard Home
export const adguard: Plugin = {
  type: 'adguard', name: 'AdGuard', group: 'dienst', example: 'http://192.168.1.21', user: 'Benutzername', secret: 'Passwort', hint: 'Dieselben Zugangsdaten wie in der Oberfläche von AdGuard Home.', acts: 'Den Filter für 5 Minuten pausieren',
  async poll(c) {
    const headers = basic(c.user, c.secret), [s, st, q] = await Promise.all([call(c, '/control/stats', { headers }), call(c, '/control/status', { headers }), call(c, '/control/querylog?limit=12', { headers }).catch(() => ({ data: [] }))]);
    return { data: { total: s.num_dns_queries, blocked: s.num_blocked_filtering, ms: (s.avg_processing_time || 0) * 1000, on: !!st.protection_enabled, unit: s.time_units, series: (s.dns_queries || []).map((v: number, i: number) => [v, s.blocked_filtering?.[i] || 0]), topBlocked: top(s.top_blocked_domains), topClients: top(s.top_clients),
      log: (q.data || []).map((x: any) => ({ d: x.question?.name || '', w: x.client_info?.name || x.client || '', bad: /^Filtered/.test(x.reason || ''), at: Date.parse(x.time) })) } };
  },
  async act(c, _m, name) { if (name !== 'pause' && name !== 'resume') throw new Error('Unbekannte Aktion.'); await call(c, '/control/protection', { method: 'POST', raw: true, headers: basic(c.user, c.secret), body: name === 'pause' ? { enabled: false, duration: 300_000 } : { enabled: true } }); }
};

// ---------- Pi-hole ab Version 6
async function ph(c: Conn, mem: Record<string, any>, path: string, o: any = {}): Promise<any> {
  const login = async () => { const r = await call(c, '/api/auth', { method: 'POST', body: { password: c.secret } }); if (!r.session?.valid) throw new HttpError(401, ''); mem.sid = r.session.sid || '-'; };
  if (!mem.sid) await login(); const go = () => call(c, path, { ...o, headers: mem.sid === '-' ? {} : { 'X-FTL-SID': mem.sid } });
  try { return await go(); } catch (e) { if (!(e instanceof HttpError && e.status === 401)) throw e; await login(); return go(); }
}
export const pihole: Plugin = {
  type: 'pihole', name: 'Pi-hole', group: 'dienst', example: 'http://192.168.1.22', secret: 'App-Passwort', secretOptional: true, hint: 'Ab Pi-hole 6. Ein App-Passwort gibt es unter Settings, Web interface / API.', acts: 'Den Filter für 5 Minuten pausieren',
  async poll(c, mem) {
    const s = await ph(c, mem, '/api/stats/summary'), [h, td, tc, q, b] = await Promise.all(['/api/history', '/api/stats/top_domains?blocked=true&count=6', '/api/stats/top_clients?count=6', '/api/queries?length=12', '/api/dns/blocking'].map((p) => ph(c, mem, p).catch(() => null)));
    const hours = new Map<number, [number, number]>(); for (const x of h?.history || []) { const k = Math.floor(x.timestamp / 3600), v = hours.get(k) || [0, 0]; v[0] += x.total; v[1] += x.blocked; hours.set(k, v); }
    const times = (q?.queries || []).map((x: any) => x.reply?.time).filter((x: any) => x > 0);
    return { data: { total: s.queries.total, blocked: s.queries.blocked, ms: times.length ? (times.reduce((a: number, x: number) => a + x, 0) / times.length) * 1000 : null, on: b ? b.blocking === 'enabled' : true, unit: 'hours', series: [...hours].sort((a, b) => a[0] - b[0]).slice(-24).map((x) => x[1]),
      topBlocked: (td?.domains || []).map((x: any) => [x.domain, x.count]), topClients: (tc?.clients || []).map((x: any) => [x.name || x.ip, x.count]),
      log: (q?.queries || []).map((x: any) => ({ d: x.domain, w: x.client?.name || x.client?.ip || '', bad: /GRAVITY|DENYLIST|REGEX|BLOCKED|SPECIAL_DOMAIN/.test(x.status || ''), at: x.time * 1000 })) } };
  },
  async act(c, mem, name) { if (name !== 'pause' && name !== 'resume') throw new Error('Unbekannte Aktion.'); await ph(c, mem, '/api/dns/blocking', { method: 'POST', body: name === 'pause' ? { blocking: false, timer: 300 } : { blocking: true, timer: null } }); }
};

// ---------- Printbuddy
const pk = (c: Conn) => ({ 'X-API-Key': c.secret });
export const printbuddy: Plugin = {
  type: 'printbuddy', name: 'Printbuddy', group: 'dienst', example: 'http://192.168.1.20:8000', secret: 'API-Schlüssel', secretOptional: true, hint: 'Den Schlüssel legst du in den Einstellungen von Printbuddy an.', acts: 'Den Druck pausieren und fortsetzen',
  async poll(c) {
    const headers = pk(c), list = await call<any[]>(c, '/api/v1/printers/', { headers }), problems: Problem[] = [];
    const printers = await pool(list.slice(0, 8), 4, async (p) => {
      const s = await call(c, `/api/v1/printers/${p.id}/status`, { headers }), st = String(s.state || '').toUpperCase(), on = !!s.connected;
      for (const e of (s.hms_errors || []).slice(0, 3)) problems.push({ key: `pb:${c.id}:${p.id}:${e.code}`, sev: 2, host: p.name, src: 'Printbuddy', text: `${p.name} meldet Fehler ${e.code ?? ''}`.trim() });
      return { id: p.id, n: p.name, on, state: !on ? 'offline' : /RUN|PRINT|PREPARE/.test(st) ? 'druckt' : /PAUSE/.test(st) ? 'pausiert' : 'bereit', job: s.subtask_name || s.current_print || '', pct: s.progress ?? null, left: s.remaining_time ?? null, layer: s.layer_num ?? null, layers: s.total_layers ?? null, nozzle: s.temperatures?.nozzle ?? null, bed: s.temperatures?.bed ?? null };
    });
    const [queue, spools] = await Promise.all([call<any[]>(c, '/api/v1/queue/?status=pending', { headers }).catch(() => []), call<any[]>(c, '/api/v1/inventory/spools', { headers }).catch(() => [])]);
    const hosts = printers.map((p): Host => ({ id: p.n, type: 'device', kind: 'printer', conn: c.id, dev: String(p.id), online: p.on, info: '3D-Drucker', facts: [['Status', p.state], ...(p.pct !== null && p.state !== 'bereit' ? [['Fortschritt', Math.round(p.pct) + ' %'] as [string, string]] : []), ...(p.nozzle !== null ? [['Düse', Math.round(p.nozzle) + ' °C'] as [string, string]] : [])] }));
    return { hosts, problems, data: { printers, queue: queue.filter((q) => q.status === 'pending').slice(0, 12).map((q) => ({ n: q.archive_name || q.library_file_name || 'Auftrag ' + q.id, s: q.print_time_seconds })), spools: spools.filter((s) => !s.archived_at && s.label_weight > 0).map((s) => ({ n: [s.material, s.subtype, s.color_name].filter(Boolean).join(' '), g: Math.max(0, Math.round(s.label_weight - (s.weight_used || 0))), of: s.label_weight })).sort((a, b) => a.g / a.of - b.g / b.of).slice(0, 8) } };
  },
  async act(c, _m, name, id) { if (!['pause', 'resume'].includes(name) || !/^\d+$/.test(id)) throw new Error('Unbekannte Aktion.'); await call(c, `/api/v1/printers/${id}/print/${name}`, { method: 'POST', headers: pk(c) }); }
};

// ---------- Uptime Kuma über die Prometheus-Schnittstelle
export function prom(text: string) { const out: { n: string; l: Record<string, string>; v: number }[] = []; for (const line of text.split('\n')) { const m = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})?\s+(\S+)/.exec(line); if (!m || line[0] === '#') continue; const l: Record<string, string> = {}; for (const q of (m[2] || '').matchAll(/([\w]+)="((?:[^"\\]|\\.)*)"/g)) l[q[1]] = q[2].replace(/\\(.)/g, (_, x) => (x === 'n' ? '\n' : x)); out.push({ n: m[1], l, v: Number(m[3]) }); } return out; }
export const kuma: Plugin = {
  type: 'kuma', name: 'Uptime Kuma', group: 'dienst', example: 'http://192.168.1.20:3001', user: 'Benutzername (leer lassen bei API-Schlüssel)', secret: 'API-Schlüssel oder Passwort', hint: 'API-Schlüssel gibt es in den Einstellungen von Uptime Kuma. In neueren Versionen dort auch die Prometheus-Schnittstelle einschalten.',
  async poll(c, mem) {
    const t = prom((await call<Buffer>(c, '/metrics', { raw: true, headers: { ...basic(c.user, c.secret), accept: 'text/plain' } })).toString('utf8')), by = new Map<string, any>(), key = (l: Record<string, string>) => l.monitor_id || l.monitor_name;
    for (const m of t) { if (!m.n.startsWith('monitor_') || !key(m.l)) continue; const o = by.get(key(m.l)) || { n: m.l.monitor_name, type: m.l.monitor_type, st: null, ms: null, up30: null, cert: null }; by.set(key(m.l), o); if (m.n === 'monitor_status') o.st = m.v; if (m.n === 'monitor_response_time' && m.v >= 0) o.ms = m.v; if (m.n === 'monitor_uptime_ratio' && /^30d|720/.test(m.l.window || '')) o.up30 = m.v; if (m.n === 'monitor_cert_days_remaining') o.cert = m.v; }
    if (!by.size) throw new Error('Keine Überwachungen gefunden. Ist die Prometheus-Schnittstelle in Uptime Kuma eingeschaltet?');
    const beats = (mem.beats ||= {}), problems: Problem[] = [];
    const monitors = [...by].filter(([, m]) => m.type !== 'group' && m.st !== null).map(([k, m]) => { const b = (beats[k] ||= []); b.push(m.st); if (b.length > 40) b.shift(); if (m.st === 0) problems.push({ key: `uk:${c.id}:${k}`, sev: 3, src: 'Uptime Kuma', text: `${m.n} ist nicht erreichbar` }); if (m.cert !== null && m.cert < 14) problems.push({ key: `uc:${c.id}:${k}`, sev: 1, src: 'Uptime Kuma', text: `Zertifikat von ${m.n} läuft in ${Math.round(m.cert)} Tagen ab` }); return { ...m, beats: [...b] }; });
    return { problems, data: { monitors } };
  }
};

// ---------- PRTG
export const prtg: Plugin = {
  type: 'prtg', name: 'PRTG', group: 'dienst', example: 'https://192.168.1.30', secret: 'API-Schlüssel', hint: 'Einen API-Schlüssel mit Leserecht unter Setup, Account Settings, API Keys anlegen.',
  async poll(c) {
    const r = await call(c, '/api/table.json?content=sensors&output=json&count=5000&columns=objid,device,group,sensor,status,message,lastvalue&apitoken=' + encodeURIComponent(c.secret), { timeout: 20_000 }), n = { up: 0, warn: 0, down: 0, paused: 0, other: 0 }, problems: Problem[] = [], groups: Record<string, number> = {};
    const strip = (t: any) => String(t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    const kind = (s: number) => (s === 3 ? 'up' : s === 4 || s === 10 ? 'warn' : s === 5 || s === 13 || s === 14 ? 'down' : [7, 8, 9, 11, 12].includes(s) ? 'paused' : 'other');
    const sensors = (r.sensors || []).map((s: any) => { const k = kind(Number(s.status_raw)) as keyof typeof n; n[k]++; groups[s.group || 'Ohne Gruppe'] = (groups[s.group || 'Ohne Gruppe'] || 0) + 1; if (k === 'down' && Number(s.status_raw) !== 13) problems.push({ key: `pr:${c.id}:${s.objid}`, sev: 2, host: s.device, src: 'PRTG', text: `${s.device}: ${s.sensor}` }); return { k, n: s.sensor, d: s.device, m: strip(s.message_raw || s.message), v: strip(s.lastvalue) }; });
    return { problems, data: { n, total: sensors.length, lamps: sensors.slice(0, 600).map((s: any) => s.k), bad: sensors.filter((s: any) => s.k === 'down' || s.k === 'warn').slice(0, 30), groups: Object.entries(groups).sort((a, b) => b[1] - a[1]).slice(0, 10) } };
  }
};

// ---------- Netdata
export const netdata: Plugin = {
  type: 'netdata', name: 'Netdata', group: 'dienst', example: 'http://192.168.1.11:19999', user: 'Benutzername (nur bei vorgeschalteter Anmeldung)', secret: 'Passwort', secretOptional: true, hint: 'Die Werte gelten für den Rechner, auf dem dieser Netdata-Agent läuft.', opts: [{ key: 'host', label: 'Gehört zu Host', placeholder: 'z. B. pve-01' }],
  async poll(c) {
    const headers: Record<string, string> = c.user ? basic(c.user, c.secret) : {}, chart = async (id: string) => { const r = await call(c, `/api/v1/data?chart=${id}&after=-60&points=60&format=json`, { headers }); const d = r.data ? r : r.result; return { l: d.labels as string[], rows: [...d.data].reverse() as number[][] }; };
    const sum = (r: { l: string[]; rows: number[][] }, skip: string[]) => r.rows.map((v) => v.reduce((s, x, i) => (i && !skip.includes(r.l[i]) ? s + Math.abs(x || 0) : s), 0));
    const cpu = sum(await chart('system.cpu'), ['idle']), ramC = await chart('system.ram'), iu = ramC.l.indexOf('used'), ram = ramC.rows.map((v) => { const all = v.slice(1).reduce((s, x) => s + (x || 0), 0); return all ? ((v[iu] || 0) / all) * 100 : 0; });
    const [net, io, al] = await Promise.all([chart('system.net').then((r) => sum(r, []).map((v) => v / 1000)).catch(() => null), chart('system.io').then((r) => sum(r, []).map((v) => v / 1024)).catch(() => null), call(c, '/api/v1/alarms', { headers }).catch(() => null)]);
    const alarms = Object.values(al?.alarms || {}).map((a: any) => ({ n: String(a.info || a.summary || a.name).slice(0, 160), v: a.value_string || '', crit: a.status === 'CRITICAL', key: a.name })), h = c.opt.host || '', problems = alarms.filter((a) => a.crit).map((a): Problem => ({ key: `nd:${c.id}:${a.key}`, sev: 2, host: h || undefined, src: 'Netdata', text: `${h || c.name}: ${a.n}` }));
    return { problems, metrics: h ? { [h]: { cpu: cpu.at(-1), ram: ram.at(-1), online: true } } : {}, data: { cpu, ram, net, io, alarms, host: h } };
  }
};

// ---------- Zabbix ab Version 6.4
const zb = async (c: Conn, method: string, params: unknown) => { const r = await call(c, '/api_jsonrpc.php', { method: 'POST', headers: { authorization: 'Bearer ' + c.secret, 'content-type': 'application/json-rpc' }, body: { jsonrpc: '2.0', method, params, id: 1 } }); if (r.error) throw /auth|session|token/i.test(r.error.data || '') ? new HttpError(401, '') : new Error('Zabbix meldet: ' + String(r.error.data || r.error.message).slice(0, 120)); return r.result; };
export const zabbix: Plugin = {
  type: 'zabbix', name: 'Zabbix', group: 'dienst', example: 'http://192.168.1.25/zabbix', secret: 'API-Token', hint: 'Ab Zabbix 6.4. Einen Token unter Benutzer, API-Tokens für ein Konto mit Leserecht anlegen.', acts: 'Probleme als gesehen markieren',
  async poll(c) {
    const [p, hosts] = await Promise.all([zb(c, 'problem.get', { output: ['eventid', 'objectid', 'name', 'severity', 'clock', 'acknowledged'], sortfield: 'eventid', sortorder: 'DESC', limit: 100 }), zb(c, 'host.get', { countOutput: true, monitored_hosts: true })]);
    const tr = p.length ? await zb(c, 'trigger.get', { triggerids: [...new Set(p.map((x: any) => x.objectid))], output: ['triggerid'], selectHosts: ['name'] }) : [], where = new Map(tr.map((t: any) => [t.triggerid, t.hosts?.[0]?.name || '']));
    const list = p.map((x: any) => ({ id: x.eventid, n: x.name, sev: Number(x.severity), at: x.clock * 1000, ack: x.acknowledged === '1', host: where.get(x.objectid) || '' }));
    return { data: { list, hosts: Number(hosts) }, problems: list.filter((x: any) => x.sev >= 3 && !x.ack).map((x: any): Problem => ({ key: `zb:${c.id}:${x.id}`, sev: x.sev >= 4 ? 3 : 2, host: x.host, src: 'Zabbix', text: (x.host ? x.host + ': ' : '') + x.n, since: x.at })) };
  },
  async act(c, _m, name, id) { if (name !== 'ack' || !/^\d+$/.test(id)) throw new Error('Unbekannte Aktion.'); await zb(c, 'event.acknowledge', { eventids: [id], action: 2 }); }
};

// ---------- UniFi Network, offizielle Integrations-Schnittstelle
const U = '/proxy/network/integration/v1', uk = (c: Conn) => ({ 'X-API-KEY': c.secret });
async function pages(c: Conn, path: string) { const out: any[] = []; for (let off = 0; off < 2000; ) { const r = await call(c, `${U}${path}?offset=${off}&limit=200`, { headers: uk(c) }); out.push(...r.data); off += r.data.length; if (!r.data.length || off >= r.totalCount) break; } return out; }
const has = (f: any, k: string) => (Array.isArray(f) ? f.includes(k) : !!f?.[k]);
export const unifi: Plugin = {
  type: 'unifi', name: 'UniFi', group: 'dienst', example: 'https://192.168.1.1', secret: 'API-Schlüssel', hint: 'In UniFi Network unter Einstellungen, Control Plane, Integrations anlegen. Konsolen haben meist ein selbst signiertes Zertifikat.', opts: [{ key: 'site', label: 'Standort', placeholder: 'leer = erster Standort' }], acts: 'PoE-Ports kurz stromlos schalten, damit das Gerät daran neu startet',
  async poll(c, mem) {
    const sites = await pages(c, '/sites'), site = sites.find((s) => !c.opt.site || s.name === c.opt.site || s.internalReference === c.opt.site); if (!site) throw new Error('Diesen Standort gibt es nicht.'); mem.site = site.id;
    const [devs, clients] = await Promise.all([pages(c, `/sites/${site.id}/devices`), pages(c, `/sites/${site.id}/clients`)]), problems: Problem[] = [];
    const devices = await pool(devs, 4, async (d) => {
      const on = d.state === 'ONLINE', get = (p: string) => (on ? call(c, `${U}/sites/${site.id}/devices/${d.id}${p}`, { headers: uk(c) }).catch(() => null) : null), [s, x] = await Promise.all([get('/statistics/latest'), get('')]), f = x?.features ?? d.features, ap = has(f, 'accessPoint'), gw = has(f, 'gateway') || /gateway|dream|express|\b(udm|ucg|uxg|usg|udr|ux7?)\b/i.test(d.model + ' ' + d.name);
      if (!on && /OFFLINE|DISCONNECTED|CONNECTION_INTERRUPTED/.test(d.state)) problems.push({ key: `uf:${c.id}:${d.id}`, sev: 3, host: d.name, src: 'UniFi', text: `${d.name} ist offline` });
      return { id: d.id, n: d.name, model: d.model, ip: d.ipAddress, on, role: gw ? 'router' : ap && !has(f, 'switching') ? 'ap' : 'switch', up: x?.uplink?.deviceId || '', cpu: s?.cpuUtilizationPct ?? null, ram: s?.memoryUtilizationPct ?? null, uptime: s?.uptimeSec ?? null, rx: s?.uplink?.rxRateBps ?? null, tx: s?.uplink?.txRateBps ?? null, clients: clients.filter((k) => k.uplinkDeviceId === d.id).length,
        ports: (x?.interfaces?.ports || []).map((p: any) => ({ i: p.idx, on: p.state === 'UP', mb: p.speedMbps || 0, max: p.maxSpeedMbps || 0, poe: p.poe ? (p.poe.state === 'UP' ? 2 : 1) : 0 })) };
    });
    const hosts = devices.filter((d) => d.role !== 'ap').map((d): Host => ({ id: d.n, type: 'network', kind: d.role, conn: c.id, dev: d.id, online: d.on, cpu: d.cpu, ram: d.ram, disk: null, info: 'UniFi ' + d.model, facts: [...(d.ports.length ? [['Ports', d.ports.filter((p: any) => p.on).length + ' von ' + d.ports.length] as [string, string]] : []), ...(d.cpu !== null ? [['CPU', Math.round(d.cpu) + ' %'] as [string, string]] : []), ...(d.ram !== null ? [['RAM', Math.round(d.ram) + ' %'] as [string, string]] : [])] })), gw = devices.find((d) => d.role === 'router') || devices.find((d) => d.on && !d.up);
    const hist = (mem.hist ||= []); if (gw && gw.rx !== null) { hist.push([gw.rx / 1e6, (gw.tx || 0) / 1e6]); if (hist.length > 60) hist.shift(); }
    return { hosts, problems, data: { site: site.name, devices, clients: clients.length, wifi: clients.filter((k) => k.type === 'WIRELESS').length, gw: gw?.id || '', hist: [...hist] } };
  },
  async act(c, mem, name, t) { const m = /^([\w-]+)\/(\d+)$/.exec(t); if (name !== 'power' || !m || !mem.site) throw new Error('Unbekannte Aktion.'); await call(c, `${U}/sites/${mem.site}/devices/${m[1]}/interfaces/ports/${m[2]}/actions`, { method: 'POST', headers: uk(c), body: { action: 'POWER_CYCLE' } }); }
};

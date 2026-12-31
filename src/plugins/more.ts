import net from 'node:net';
import { basic, call, HttpError } from '../http.ts';
import { rpc } from '../ws.ts';
import type { Conn, Host, Plugin, Problem, Unit } from '../types.ts';
import { bare, local } from '../geo.ts';

const pct = (a: any, b: any) => (Number(b) > 0 ? Math.min(100, Math.max(0, (Number(a) / Number(b)) * 100)) : null), num = (v: any) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v)), days = (t: number) => Math.floor((t - Date.now()) / 864e5), clip = (t: any, n = 120) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const nas = (c: Conn, info: string, pools: { id: string; n: string; used: number | null; bad: boolean }[], extra: Partial<Host> = {}): Host => ({ id: c.name, type: 'storage', conn: c.id, online: true, info, disk: pools.some((p) => p.used != null) ? Math.max(...pools.map((p) => p.used ?? 0)) : null, units: pools.map((p): Unit => ({ n: p.n, id: p.id, k: 'disk', st: 'run', fill: p.used ?? undefined, bad: p.bad })), ...extra });

// ---------- Home Assistant
const CLS: Record<string, string> = { temperature: 'climate', humidity: 'climate', power: 'power', energy: 'energy', carbon_dioxide: 'air', pm25: 'air', pm10: 'air', volatile_organic_compounds: 'air', battery: 'battery' }, OPEN = ['door', 'window', 'garage_door', 'opening'], DANGER: Record<string, string> = { smoke: 'reports smoke', gas: 'reports gas', carbon_monoxide: 'reports carbon monoxide', moisture: 'reports water' };
const HA_RUN = /^(script|scene|button|input_button)\.[a-z0-9_]+$/;
export const homeassistant: Plugin = {
  type: 'homeassistant', name: 'Home Assistant', group: 'dienst', example: 'http://192.168.1.20:8123', secret: 'Long-lived access token', opts: [{ key: 'only', label: 'Only sensors whose name contains', placeholder: 'empty = automatic, e.g. kitchen, solar' }],
  hint: 'You can create the token in your Home Assistant profile under Security. Without a filter, Homefleet picks temperature, humidity, power, energy, air quality, batteries, doors, windows and the weather.',
  acts: 'Reactions can run scripts and scenes and press buttons, for example to shut down a computer. There are no switches for this in the fleet',
  async poll(c, mem) {
    if (mem.cc === undefined || Date.now() - mem.ccAt > 36e5) { mem.cc = String((await call(c, '/api/config', { headers: { authorization: 'Bearer ' + c.secret } }).catch(() => null))?.country || ''); mem.ccAt = Date.now(); }
    const l = await call<any[]>(c, '/api/states', { headers: { authorization: 'Bearer ' + c.secret }, timeout: 20_000, max: 40_000_000 }); if (!Array.isArray(l)) throw new Error('The response does not look like Home Assistant.');
    const words = (c.opt.only || '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean), items: any[] = [], problems: Problem[] = [];
    for (const e of l) {
      const [dom] = e.entity_id.split('.'), a = e.attributes || {}, cl = a.device_class, n = clip(a.friendly_name || e.entity_id, 60); if (e.state === 'unavailable' || e.state === 'unknown') continue;
      if (dom === 'binary_sensor' && DANGER[cl]) { if (e.state === 'on') problems.push({ key: `ha:${c.id}:${e.entity_id}`, sev: 3, src: 'Home Assistant', text: `${n} ${DANGER[cl]}` }); items.push({ id: e.entity_id, n, g: 'open', v: e.state === 'on' ? 'Alarm' : 'OK', on: e.state === 'on' }); continue; }
      const hit = words.some((w) => n.toLowerCase().includes(w) || e.entity_id.toLowerCase().includes(w)); if (words.length && !hit) continue;
      if (dom === 'binary_sensor' && OPEN.includes(cl)) items.push({ id: e.entity_id, n, g: 'open', v: e.state === 'on' ? 'Open' : 'Closed', on: e.state === 'on' });
      else if (dom === 'sensor' && (CLS[cl] || hit)) { let v: any = num(e.state), u = clip(a.unit_of_measurement, 12); if (cl === 'power' && u === 'kW' && v != null) { v *= 1000; u = 'W'; } const g = CLS[cl] || 'other'; if (v == null && g !== 'other') continue; items.push({ id: e.entity_id, n, g, v: v ?? clip(e.state, 40), u }); if (g === 'battery' && v <= 10) problems.push({ key: `ha:${c.id}:${e.entity_id}`, sev: 1, src: 'Home Assistant', text: `${n} is at ${Math.round(v)}%` }); }
    }
    const acts = c.actions ? l.filter((e) => HA_RUN.test(e.entity_id) && e.state !== 'unavailable').slice(0, 300).map((e) => ({ id: e.entity_id, n: clip(e.attributes?.friendly_name || e.entity_id, 60) })) : undefined;
    const w = l.find((e) => e.entity_id.startsWith('weather.') && e.state !== 'unavailable'), sun = l.find((e) => e.entity_id === 'sun.sun'), max: Record<string, number> = {};
    return { problems, keep: [{ k: 'home', cc: mem.cc }], data: { acts, items: items.filter((i) => (max[i.g] = (max[i.g] || 0) + 1) <= 80), total: l.length, lights: l.filter((e) => e.entity_id.startsWith('light.') && e.state === 'on').length, weather: w ? { st: w.state, temp: num(w.attributes?.temperature), unit: clip(w.attributes?.temperature_unit || '°C', 4), hum: num(w.attributes?.humidity), wind: num(w.attributes?.wind_speed), windUnit: clip(w.attributes?.wind_speed_unit || 'km/h', 6) } : null, night: sun ? sun.state === 'below_horizon' : null, sun: typeof sun?.attributes?.elevation === 'number' ? { el: sun.attributes.elevation, az: num(sun.attributes.azimuth) } : null } };
  },
  async act(c, _m, name, id) { const m = name === 'run' && HA_RUN.exec(id); if (!m) throw new Error('Unknown action.'); await call(c, `/api/services/${m[1]}/${m[1].endsWith('button') ? 'press' : 'turn_on'}`, { method: 'POST', headers: { authorization: 'Bearer ' + c.secret }, body: { entity_id: id }, timeout: 20_000 }); }
};

// ---------- USV über NUT: Klartext-Protokoll, eine Zeile je Wert
function nutAsk(c: Conn, run: (ask: (q: string) => Promise<string[]>) => Promise<any>) {
  const u = new URL(c.url), s = net.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || 3493 }); s.setEncoding('utf8'); let buf = '', wait: { q: string; ok: (l: string[]) => void; no: (e: Error) => void } | null = null; const end = (e: Error) => { wait?.no(e); wait = null; err = e; }; let err: Error | null = null;
  s.on('data', (d) => { buf += d; if (buf.length > 500_000) return s.destroy(); if (!wait) return; const l = buf.split('\n'), last = l.at(-2) || '', w = wait, m = /^ERR ([\w-]+)/.exec(l[0]); if (!buf.endsWith('\n')) return; if (m) { wait = null; buf = ''; return w.no(new Error(m[1] === 'ACCESS-DENIED' || m[1].startsWith('INVALID') ? 'Sign-in rejected. Please check the credentials.' : m[1] === 'DATA-STALE' || m[1] === 'DRIVER-NOT-CONNECTED' ? 'STALE' : 'The NUT server reports ' + m[1] + '.')); } if (w.q.startsWith('LIST') ? last.startsWith('END LIST') : /^OK/.test(l[0])) { wait = null; buf = ''; w.ok(l.filter(Boolean)); } });
  s.setTimeout(10_000, () => s.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))); s.on('error', end); s.on('close', () => end(err || Object.assign(new Error('closed'), { code: 'ECONNRESET' })));
  return run((q) => new Promise((ok, no) => { if (err) return no(err); wait = { q, ok, no }; s.write(q + '\n'); })).finally(() => { s.end('LOGOUT\n'); });
}
const unq = (t: string) => t.replace(/\\(.)/g, '$1');
export const nut: Plugin = {
  type: 'nut', name: 'UPS (NUT)', group: 'dienst', example: 'nut://192.168.1.5:3493', scheme: 'nut:', user: 'User name (if needed)', secret: 'Password', secretOptional: true, hint: 'Reads the uninterruptible power supply through Network UPS Tools. Synology, TrueNAS, Proxmox and many other systems can run the NUT server. NUT sends the password without encryption, so leave it empty if the server allows reading without it.',
  async poll(c) {
    if (/["\\]/.test(c.user + c.secret)) throw new Error('User name and password must not contain quotation marks or backslashes.');
    const upses = await nutAsk(c, async (ask) => {
      if (c.user && c.secret) { await ask(`USERNAME "${c.user}"`); await ask(`PASSWORD "${c.secret}"`); } const names = (await ask('LIST UPS')).map((l) => /^UPS (\S+) "(.*)"$/.exec(l)).filter(Boolean) as RegExpExecArray[], out: any[] = [];
      for (const [, id, desc] of names) {
        let v: Record<string, string> = {}; try { for (const l of await ask('LIST VAR ' + id)) { const m = /^VAR \S+ (\S+) "(.*)"$/.exec(l); if (m) v[m[1]] = unq(m[2]); } } catch (e: any) { if (e.message !== 'STALE') throw e; v = {}; }
        const st = (v['ups.status'] || '').split(' '), d = unq(desc), left = num(v['battery.runtime']); out.push({ id, n: d && d !== 'Description unavailable' ? clip(d, 40) : id, st: !v['ups.status'] ? 'lost' : st.includes('OB') ? 'battery' : st.includes('OL') ? 'line' : 'other', low: st.includes('LB'), replace: st.includes('RB'), over: st.includes('OVER'), charging: st.includes('CHRG'), charge: num(v['battery.charge']), left: left == null ? null : left / 60, load: num(v['ups.load']), watt: num(v['ups.realpower']) ?? (num(v['ups.load']) != null && num(v['ups.realpower.nominal']) != null ? Math.round(Number(v['ups.load']) * Number(v['ups.realpower.nominal']) / 100) : null), volt: num(v['input.voltage']), temp: num(v['battery.temperature'] ?? v['ups.temperature']), model: clip([v['ups.mfr'] || v['device.mfr'], v['ups.model'] || v['device.model']].filter(Boolean).join(' '), 60) });
      } return out;
    }); if (!upses.length) throw new Error('The NUT server does not know any UPS.');
    const problems: Problem[] = []; for (const u of upses) { const k = `ups:${c.id}:${u.id}`, p = (key: string, sev: 1 | 2 | 3, text: string) => problems.push({ key: k + key, sev, src: 'NUT', text }); if (u.st === 'battery') p('', 3, `Power failure: ${u.n} runs on battery`); if (u.st === 'battery' && u.low) p(':low', 3, `The battery of ${u.n} is almost empty`); if (u.replace) p(':rb', 2, `${u.n} needs a new battery`); if (u.over) p(':over', 2, `${u.n} is overloaded`); if (u.st === 'lost') p(':lost', 2, `NUT has no contact with ${u.n}`); }
    return { data: { upses }, problems };
  }
};

// ---------- Jellyfin und Plex
export const jellyfin: Plugin = {
  type: 'jellyfin', name: 'Jellyfin', group: 'dienst', example: 'http://192.168.1.10:8096', secret: 'API key', hint: 'You can create the API key in the Jellyfin dashboard under API Keys. It allows full access, so Homefleet only ever reads with it.',
  async poll(c) {
    const h = { authorization: `MediaBrowser Token="${c.secret.replace(/[^\w-]/g, '')}"` }, [i, s, n] = await Promise.all([call(c, '/System/Info', { headers: h }), call<any[]>(c, '/Sessions?activeWithinSeconds=960', { headers: h }), call(c, '/Items/Counts', { headers: h }).catch(() => null)]);
    return { keep: s.filter((x) => x.NowPlayingItem).map((x) => ({ k: 'stream', id: x.Id, n: clip(x.DeviceName, 40), on: true, ip: x.RemoteEndPoint })), data: { version: i.Version, playing: s.filter((x) => x.NowPlayingItem).map((x) => { const p = x.NowPlayingItem, st = x.PlayState || {}; return { id: x.Id, who: clip(x.UserName, 40), n: clip(p.SeriesName ? `${p.SeriesName}: ${p.Name}` : p.Artists?.length ? `${p.Artists[0]}: ${p.Name}` : p.Name, 90), on: clip(x.DeviceName, 40), pct: pct(st.PositionTicks, p.RunTimeTicks), paused: !!st.IsPaused, conv: st.PlayMethod === 'Transcode' }; }), lib: n ? [['Movies', n.MovieCount], ['Series', n.SeriesCount], ['Episodes', n.EpisodeCount], ['Songs', n.SongCount]].filter((x) => x[1]) : [] } };
  }
};
export const plex: Plugin = {
  type: 'plex', name: 'Plex', group: 'dienst', example: 'http://192.168.1.10:32400', secret: 'X-Plex-Token', hint: 'You will find the token in Plex Web: open an item, choose Get Info, View XML, and copy X-Plex-Token from the address.',
  async poll(c, mem) {
    const h = { 'x-plex-token': c.secret }, [i, s] = await Promise.all([call(c, '/', { headers: h }), call(c, '/status/sessions', { headers: h })]);
    if (!mem.lib || Date.now() - mem.at > 15 * 60_000) { mem.lib = []; for (const d of ((await call(c, '/library/sections', { headers: h })).MediaContainer?.Directory || []).slice(0, 20)) { const m = (await call(c, `/library/sections/${encodeURIComponent(d.key)}/all?X-Plex-Container-Start=0&X-Plex-Container-Size=0`, { headers: h }).catch(() => null))?.MediaContainer; if (m) mem.lib.push([clip(d.title, 40), m.totalSize ?? m.size ?? 0]); } mem.at = Date.now(); }
    return { keep: (s.MediaContainer?.Metadata || []).filter((p: any) => p.Player?.local === false).map((p: any) => ({ k: 'stream', id: p.sessionKey, n: clip(p.Player?.title || p.Player?.product, 40), on: true, ip: p.Player?.remotePublicAddress })), data: { version: i.MediaContainer?.version?.split('-')[0], lib: mem.lib, playing: (s.MediaContainer?.Metadata || []).map((p: any) => ({ id: p.sessionKey, who: clip(p.User?.title, 40), n: clip(p.grandparentTitle ? `${p.grandparentTitle}: ${p.title}` : p.title, 90), on: clip(p.Player?.title || p.Player?.product, 40), pct: pct(p.viewOffset, p.duration), paused: p.Player?.state === 'paused', conv: p.TranscodeSession?.videoDecision === 'transcode' })) } };
  }
};

// ---------- Proxmox Backup Server
export const pbs: Plugin = {
  type: 'pbs', name: 'Proxmox Backup Server', group: 'dienst', example: 'https://192.168.1.15:8007', user: 'Token ID, e.g. fleet@pbs!homefleet', secret: 'Token secret', opts: [{ key: 'stale', label: 'Warn if a backup is older than (days)', placeholder: 'empty = never' }], hint: 'Create a user and an API token with the role Audit on the path /. Assign the role to both the user and the token.',
  async poll(c, mem) {
    const get = async (p: string) => (await call(c, '/api2/json' + p, { headers: { authorization: `PBSAPIToken=${c.user}:${c.secret}` }, timeout: 20_000 })).data, problems: Problem[] = [], now = Date.now(), since = Math.floor(now / 1000) - 2 * 86400;
    const raw = await get('/status/datastore-usage') as any[]; if (!raw.length) throw new Error('No datastore is visible. The token needs the role Audit.');
    const stores = raw.map((s) => ({ id: s.store, n: s.store, used: pct(s.used, s.total), free: num(s.avail), total: num(s.total), full: s.estimated_full_date ?? s['estimated-full-date'] ?? null, err: clip(s.error) }));
    for (const s of stores) { if (s.full != null) { const d = days(s.full * 1000); s.full = d > 0 && d < 1500 ? d : null; } if (s.err) problems.push({ key: `pbs:${c.id}:${s.id}`, sev: 3, src: 'Backup Server', host: c.name, text: `Datastore ${s.n} is not available` }); }
    if (!mem.groups || now - mem.at > 5 * 60_000) { mem.groups = []; for (const s of stores) if (!s.err) { const base = `/admin/datastore/${encodeURIComponent(s.id)}`, spaces = [...new Set<string>(['', ...((await get(base + '/namespace').catch(() => [])) || []).map((x: any) => String(x.ns || ''))])].slice(0, 20); for (const ns of spaces) for (const g of (await get(`${base}/groups${ns ? '?ns=' + encodeURIComponent(ns) : ''}`).catch(() => [])) || []) if (g['backup-id'] != null) mem.groups.push({ store: s.id, n: `${ns ? clip(ns, 60) + '/' : ''}${g['backup-type']}/${g['backup-id']}`, at: g['last-backup'] * 1000, count: g['backup-count'], who: clip(g.comment, 60) }); } mem.at = now; }
    const list = (await get(`/nodes/localhost/tasks?since=${since}&limit=200`).catch(() => [])) as any[], running = list.filter((t) => !t.endtime && /^backup/.test(t.worker_type || '')).map((t) => ({ id: clip(t.worker_id, 60), at: t.starttime * 1000 }));
    const tasks = list.filter((t) => t.endtime && /^(backup|garbage_collection|verif|prune|sync)/.test(t.worker_type || '')).map((t) => ({ t: t.worker_type, id: clip(t.worker_id, 60), at: t.starttime * 1000, ok: /^(OK|WARNINGS)/.test(t.status || ''), text: clip(t.status) })), seen = new Set<string>();
    for (const t of tasks) { const k = t.t + t.id; if (seen.has(k)) continue; seen.add(k); if (!t.ok) problems.push({ key: `bk:${c.id}:${t.id.split(':')[0]}:${t.t}:${t.at}`, sev: 2, src: 'Backup Server', host: c.name, since: t.at, text: `${t.t === 'backup' ? 'Backup' : t.t.startsWith('verif') ? 'Verification' : t.t === 'garbage_collection' ? 'Garbage collection' : t.t.startsWith('sync') ? 'Sync' : 'Prune'} of ${t.id || 'the datastore'} failed` }); }
    const stale = Number(c.opt.stale) || 0; if (stale) for (const g of mem.groups) if (now - g.at > stale * 864e5) problems.push({ key: `pbs:${c.id}:${g.store}:${g.n}`, sev: 2, src: 'Backup Server', host: c.name, text: `The last backup of ${g.n} is ${Math.floor((now - g.at) / 864e5)} days old` });
    return { problems, data: { stores, running, tasks: tasks.slice(0, 40), groups: [...mem.groups].sort((a, b) => a.at - b.at).slice(0, 200) }, hosts: [nas(c, 'Proxmox Backup Server', stores.map((s) => ({ ...s, bad: !!s.err })))] };
  }
};

// ---------- NAS: TrueNAS und Synology
export const truenas: Plugin = {
  type: 'truenas', name: 'TrueNAS', group: 'host', example: 'https://192.168.1.40', user: 'User of the API key, e.g. truenas_admin', secret: 'API key', hint: 'Needs TrueNAS 25.04 or later and https, because TrueNAS revokes API keys that arrive unencrypted. Becomes a tank island, one tank per pool. A read-only user is enough.',
  async poll(c) {
    const u = new URL(c.url); if (u.protocol !== 'https:' && !['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname)) throw new Error('Please use https://. TrueNAS revokes API keys that arrive unencrypted.');
    const [info, pools, alerts, temps] = await rpc(c, '/api/current', async (ask) => { const r = await ask('auth.login_ex', [{ mechanism: 'API_KEY_PLAIN', username: c.user || 'truenas_admin', api_key: c.secret }]); if (r?.response_type !== 'SUCCESS') throw new HttpError(401, ''); return [await ask('system.info'), await ask('pool.query'), await ask('alert.list').catch(() => []), await ask('disk.temperatures').catch(() => ({}))]; });
    const l = pools.map((p: any) => ({ id: String(p.id), n: p.name, used: pct(p.allocated, p.size), free: num(p.free), total: num(p.size), bad: p.healthy === false || p.status !== 'ONLINE', st: clip(p.status, 20).toLowerCase(), text: clip(p.status_detail) })), problems: Problem[] = l.filter((p: any) => p.bad).map((p: any) => ({ key: `nas:${c.id}:${p.id}`, sev: 3, host: c.name, src: 'TrueNAS', text: `Pool ${p.n} is ${p.st === 'online' ? 'unhealthy' : p.st}` }));
    const list = alerts.filter((a: any) => !a.dismissed && !/^(INFO|NOTICE)$/.test(a.level)).map((a: any) => ({ id: a.uuid, bad: !/^WARNING$/.test(a.level), n: clip(a.formatted || a.text, 160) })); for (const a of list) problems.push({ key: `nas:${c.id}:alert:${a.id}`, sev: a.bad ? 3 : 2, host: c.name, src: 'TrueNAS', text: a.n });
    return { problems, data: { model: clip(info.system_product || 'TrueNAS', 60), version: clip(info.version, 40), up: num(info.uptime_seconds), cpu: null, ram: null, temp: null, pools: l, disks: Object.entries(temps || {}).map(([n, t]) => ({ n, temp: num(t), ok: true })) }, hosts: [nas(c, 'TrueNAS ' + clip(info.version, 30), l)] };
  }
};
export const synology: Plugin = {
  type: 'synology', name: 'Synology', group: 'host', example: 'https://192.168.1.40:5001', user: 'User name', secret: 'Password', hint: 'Becomes a tank island, one tank per volume. The user must belong to the administrators group, otherwise DSM does not reveal its storage. Create a separate user without two-factor sign-in and without access to your shared folders and applications.',
  async poll(c, mem) {
    const ask = async (path: string, form: Record<string, string>, what = '') => { const r = await call(c, '/webapi/' + path, { method: 'POST', form, timeout: 15_000 }); if (r?.success) return r.data; const e = r?.error?.code; if (what === 'login') throw e === 403 || e === 406 ? new Error('This user has two-factor sign-in. Please create a separate user without it.') : e === 407 ? new Error('DSM has blocked the address of Homefleet after failed sign-ins.') : new HttpError(401, ''); throw Object.assign(new Error(e === 105 ? 'DSM denies access. The user must belong to the administrators group.' : `DSM reports error ${e}.`), { dsm: e }); };
    const login = async () => { const a = (await ask('query.cgi', { api: 'SYNO.API.Info', version: '1', method: 'query', query: 'SYNO.API.Auth' }))?.['SYNO.API.Auth'], path = /^[\w./]+$/.test(a?.path || '') && !a.path.includes('..') ? a.path : 'entry.cgi'; mem.sid = (await ask(path, { api: 'SYNO.API.Auth', version: String(Math.min(6, a?.maxVersion || 6)), method: 'login', account: c.user, passwd: c.secret, session: 'Homefleet', format: 'sid' }, 'login')).sid; };
    const get = (api: string, version: string, method: string) => ask('entry.cgi', { api, version, method, _sid: mem.sid }); const all = async () => { const s = await get('SYNO.Storage.CGI.Storage', '1', 'load_info'); return [s, await get('SYNO.Core.System.Utilization', '1', 'get').catch(() => null), await get('SYNO.DSM.Info', '2', 'getinfo').catch(() => null)]; };
    if (!mem.sid) await login(); let r: any[]; try { r = await all(); } catch (e: any) { if (![106, 107, 119].includes(e.dsm)) throw e; await login(); r = await all(); }
    const [s, u, i] = r, l = (s.volumes || []).map((v: any) => { const m = /(\d+)$/.exec(v.id || v.vol_path || ''); return { id: String(v.id), n: v.vol_desc ? clip(v.vol_desc, 30) : 'Volume ' + (m?.[1] || v.id), used: pct(v.size?.used, v.size?.total), free: v.size ? Number(v.size.total) - Number(v.size.used) : null, total: num(v.size?.total), bad: /degrade|crash|fail|readonly|error/i.test(v.status || ''), st: clip(v.status, 24).replace(/_/g, ' ').replace(/degrade$/, 'degraded') }; });
    const disks = (s.disks || []).map((d: any) => ({ n: clip(d.name || d.id, 40), temp: num(d.temp), ok: !/crash|fail|critical|warning/i.test(d.status || '') && !/fail|warning/i.test(d.smart_status || '') && !d.exceed_bad_sector_thr && !d.below_remain_life_thr })), problems: Problem[] = l.filter((p: any) => p.bad).map((p: any) => ({ key: `nas:${c.id}:${p.id}`, sev: 3, host: c.name, src: 'Synology', text: `${p.n} is ${p.st}` }));
    for (const d of disks) if (!d.ok) problems.push({ key: `nas:${c.id}:disk:${d.n}`, sev: 3, host: c.name, src: 'Synology', text: `${d.n} is failing` }); if (i?.temperature_warn) problems.push({ key: `nas:${c.id}:temp`, sev: 2, host: c.name, src: 'Synology', text: `The system temperature is ${i.temperature} °C` });
    const cpu = u?.cpu ? Math.min(100, (Number(u.cpu.user_load) || 0) + (Number(u.cpu.system_load) || 0) + (Number(u.cpu.other_load) || 0)) : null, ram = num(u?.memory?.real_usage);
    return { problems, data: { model: clip(i?.model || 'Synology', 40), version: clip(i?.version_string, 40), up: num(i?.uptime), cpu, ram, temp: num(i?.temperature), pools: l, disks }, hosts: [nas(c, clip([i?.model, i?.version_string].filter(Boolean).join(', ') || 'Synology', 60), l, { cpu, ram, temp: num(i?.temperature) ?? undefined })] };
  }
};

// ---------- Reverse Proxys
export const traefik: Plugin = {
  type: 'traefik', name: 'Traefik', group: 'dienst', example: 'http://192.168.1.10:8080', user: 'User name (if protected)', secret: 'Password', secretOptional: true, hint: 'Traefik only answers if its API is turned on (api: {}). Protect it with basic authentication or make it reachable only on your own network. Servers are only shown as down if you use health checks in Traefik.',
  async poll(c) {
    const o = { headers: c.secret ? basic(c.user, c.secret) : {} }, page = async (p: string) => { const out: any[] = []; for (let i = 1; i <= 10; i++) { const r = await call<any[]>(c, `${p}?per_page=100&page=${i}`, o).catch((e) => { if (i > 1 && e instanceof HttpError && e.status === 400) return []; throw e; }); out.push(...r); if (r.length < 100) break; } return out; };
    const [R, V] = await Promise.all([page('/api/http/routers'), page('/api/http/services')]), sv = new Map(V.map((v) => [v.name, v])), problems: Problem[] = [];
    const routes = R.filter((r) => !/@internal$/.test(r.name)).map((r) => { const v = sv.get(r.service?.includes('@') ? r.service : `${r.service}@${r.provider}`), up = Object.values(v?.serverStatus || {}), down = up.filter((x) => x !== 'UP').length, n = [...String(r.rule || '').matchAll(/Host(?:SNI)?\(([^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/[`"']([^`"']+)[`"']/g)].map((q) => q[1])).join(', ') || r.name.split('@')[0], bad = r.status === 'disabled' ? 'is turned off because of an error' : up.length && down === up.length ? 'has no working server' : ''; return { id: r.name, n: clip(n, 80), to: clip(r.service?.split('@')[0], 60), tls: !!r.tls, on: r.status !== 'disabled', bad, part: down && !bad ? `${down} of ${up.length} servers down` : '' }; }).sort((a, b) => +!!b.bad - +!!a.bad || a.n.localeCompare(b.n));
    for (const r of routes) if (r.bad) problems.push({ key: `px:${c.id}:${r.id}`, sev: 2, src: 'Traefik', text: `${r.n} ${r.bad}` }); return { problems, data: { routes, certs: [] } };
  }
};
export const npm: Plugin = {
  type: 'npm', name: 'Nginx Proxy Manager', group: 'dienst', example: 'http://192.168.1.10:81', user: 'E-mail address', secret: 'Password', hint: 'Create a separate user in Nginx Proxy Manager that may only view proxy hosts and certificates, with visibility for all items.',
  async poll(c, mem) {
    const login = async () => { const r = await call(c, '/api/tokens', { method: 'POST', body: { identity: c.user, secret: c.secret } }).catch((e) => { throw e instanceof HttpError && e.status === 400 ? new HttpError(401, '') : e; }); if (!r?.token) throw new Error('This user has two-factor sign-in. Please create a separate user without it.'); mem.t = r.token; mem.exp = Math.min(Date.parse(r.expires) || Infinity, Date.now() + 12 * 36e5) - 60_000; };
    if (!mem.t || Date.now() > mem.exp) await login(); const all = () => Promise.all(['proxy-hosts', 'certificates'].map((p) => call<any[]>(c, '/api/nginx/' + p, { headers: { authorization: 'Bearer ' + mem.t } }))); const [H, C] = await all().catch(async (e) => { if (!(e instanceof HttpError) || e.status !== 401) throw e; await login(); return all(); }), problems: Problem[] = [];
    const routes = H.map((h) => { const bad = h.enabled && h.meta?.nginx_online === false ? 'is not accepted by nginx' : ''; return { id: String(h.id), n: clip((h.domain_names || []).join(', '), 80), to: clip(`${h.forward_host}:${h.forward_port}`, 60), tls: !!h.certificate_id, on: !!h.enabled, bad, part: '' }; }).sort((a, b) => +!!b.bad - +!!a.bad || a.n.localeCompare(b.n)), certs = C.map((x) => ({ id: String(x.id), n: clip(x.nice_name || (x.domain_names || []).join(', '), 80), days: x.expires_on ? days(Date.parse(String(x.expires_on).replace(' ', 'T') + (/[Zz]|[+-]\d\d:?\d\d$/.test(x.expires_on) ? '' : 'Z'))) : null })).sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));
    for (const r of routes) if (r.bad) problems.push({ key: `px:${c.id}:${r.id}`, sev: 2, src: 'Nginx Proxy Manager', text: `${r.n} ${r.bad}` }); for (const x of certs) if (x.days != null && x.days < 14) problems.push({ key: `px:${c.id}:cert:${x.id}`, sev: x.days < 0 ? 3 : 2, src: 'Nginx Proxy Manager', text: x.days < 0 ? `The certificate for ${x.n} has expired` : `The certificate for ${x.n} expires in ${x.days} days` });
    return { problems, data: { routes, certs } };
  }
};

// ---------- VPN
export const tailscale: Plugin = {
  type: 'tailscale', name: 'Tailscale', group: 'dienst', example: 'https://api.tailscale.com', preset: 'https://api.tailscale.com', user: 'OAuth client ID (leave empty for an access token)', secret: 'OAuth client secret or API access token', hint: 'Best is an OAuth client with the scope devices:core:read, because it does not expire. An access token stops working after 90 days at the latest. Homefleet asks the servers of Tailscale for this.',
  async poll(c, mem) {
    if (c.user && !(mem.exp > Date.now())) { const r = await call(c, '/api/v2/oauth/token', { method: 'POST', form: { client_id: c.user, client_secret: c.secret, grant_type: 'client_credentials' } }); mem.t = r.access_token; mem.exp = Date.now() + (Number(r.expires_in) || 3600) * 900; }
    const l = (await call(c, '/api/v2/tailnet/-/devices?fields=all', { headers: { authorization: 'Bearer ' + (c.user ? mem.t : c.secret) } })).devices as any[], problems: Problem[] = [];
    const peers = l.map((d) => { const exp = d.keyExpiryDisabled || !d.expires || d.expires.startsWith('0001') ? null : days(Date.parse(d.expires)), seen = Date.parse(d.lastSeen || '') || null, on = d.connectedToControl ?? (!!seen && Date.now() - seen < 5 * 60_000); return { id: String(d.nodeId || d.id), n: clip(d.hostname || d.name?.split('.')[0], 50), os: clip(d.os, 20), ip: clip(d.addresses?.[0], 45), on, seen: on ? null : seen, exp, upd: !!d.updateAvailable, off: d.authorized === false }; }).sort((a, b) => +b.on - +a.on || a.n.localeCompare(b.n));
    for (const p of peers) if (p.exp != null && p.exp >= 0 && p.exp < 7) problems.push({ key: `vp:${c.id}:${p.id}`, sev: 1, src: 'Tailscale', text: `The Tailscale key of ${p.n} expires ${p.exp ? `in ${p.exp} day${p.exp > 1 ? 's' : ''}` : 'today'}` });
    // Öffentliche Adressen bleiben auf dem Server und dienen nur dazu, das Land zu bestimmen.
    const at = new Map(l.map((d) => [String(d.nodeId || d.id), (d.clientConnectivity?.endpoints || []).map(bare).find((x: string) => x && !local(x))])); return { problems, data: { peers }, keep: peers.filter((p) => !p.off).map((p) => ({ k: 'device', id: p.id, n: p.n, on: p.on, ip: at.get(p.id) })) };
  }
};
export const wireguard: Plugin = {
  type: 'wireguard', name: 'WireGuard (wg-easy)', group: 'dienst', example: 'http://192.168.1.10:51821', user: 'User name', secret: 'Password', hint: 'WireGuard itself has no interface, so Homefleet asks wg-easy. Works with version 15 and later and a user without two-factor sign-in. Over http, wg-easy only answers if INSECURE=true is set there.',
  async poll(c) {
    const l = await call<any[]>(c, '/api/client', { headers: basic(c.user, c.secret) }); if (!Array.isArray(l)) throw new Error('The response does not look like wg-easy 15.');
    return { keep: l.filter((p) => p.enabled && p.endpoint).map((p) => ({ k: 'device', id: String(p.id), n: clip(p.name, 50), on: Date.now() - (Date.parse(p.latestHandshakeAt || '') || 0) < 3 * 60_000, ip: p.endpoint })), data: { peers: l.map((p) => { const seen = Date.parse(p.latestHandshakeAt || '') || null, on = !!p.enabled && !!seen && Date.now() - seen < 3 * 60_000; return { id: String(p.id), n: clip(p.name, 50), os: '', ip: clip(p.ipv4Address, 45), on, seen: on ? null : seen, exp: null, upd: false, off: !p.enabled, rx: num(p.transferRx), tx: num(p.transferTx) }; }).sort((a, b) => +b.on - +a.on || a.n.localeCompare(b.n)) } };
  }
};

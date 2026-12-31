import { basic, call, HttpError, pool } from '../http.ts';
import type { Conn, Host, Metric, Net, Plugin, Problem, Unit } from '../types.ts';

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.max(0, (a / b) * 100)) : undefined);

// Zählerstände in Byte je Sekunde umrechnen. Steht ein Zähler kurz still, gilt der letzte Wert noch eine Minute.
type Meter = Map<string, { rx: number; tx: number; at: number; net?: Net }>;
export function rate(was: Meter, now: Meter, k: string, rx: unknown, tx: unknown, at = Date.now()): Net | undefined {
  if (typeof rx !== 'number' || typeof tx !== 'number') return; const p = was.get(k); let net: Net | undefined, t = at;
  if (p && at > p.at) { if (rx === p.rx && tx === p.tx && at - p.at < 60_000) { net = p.net; t = p.at; } else if (rx >= p.rx && tx >= p.tx) net = { rx: (rx - p.rx) / (at - p.at) * 1000, tx: (tx - p.tx) / (at - p.at) * 1000 }; }
  now.set(k, { rx, tx, at: t, net }); return net;
}
const total = (l: (Net | undefined)[]): Net | undefined => { const v = l.filter((n) => !!n); return v.length ? { rx: v.reduce((s, n) => s + (n.rx || 0), 0), tx: v.reduce((s, n) => s + (n.tx || 0), 0) } : undefined; };

// ---------- Docker: jeder Host ein Schiff
const key = (c: Conn): Record<string, string> => (c.secret ? { authorization: 'Bearer ' + c.secret } : {});
export const docker: Plugin = {
  type: 'docker', name: 'Docker', group: 'host', example: 'http://docker-tor:2375', secret: 'Key (GATE_KEY)', secretOptional: true, hint: 'Address of the included Docker gate. The connection name becomes the name of the ship. To allow actions, the gate also needs ACTIONS=1.',
  acts: 'Start, stop and restart containers',
  async poll(c, mem) {
    const [list, info] = await Promise.all([call<any[]>(c, '/containers/json?all=1', { headers: key(c) }), call(c, '/info', { headers: key(c) }).catch(() => null)]);
    const prev = mem.prev || {}, next: Record<string, [number, number]> = {}, use: Record<string, { cpu?: number; mem?: number; ram?: number; net?: Net }> = {}, meter: Meter = new Map();
    await pool(list.filter((x) => x.State === 'running'), 8, async (x) => {
      try {
        const s = await call(c, `/containers/${x.Id}/stats?stream=false&one-shot=true`, { headers: key(c), timeout: 6000 }), t = s.cpu_stats?.cpu_usage?.total_usage || 0, y = s.cpu_stats?.system_cpu_usage || 0, p = prev[x.Id]; next[x.Id] = [t, y];
        const used = Math.max(0, (s.memory_stats?.usage || 0) - (s.memory_stats?.stats?.inactive_file ?? s.memory_stats?.stats?.total_inactive_file ?? 0));
        use[x.Id] = { cpu: p && y > p[1] ? pct(t - p[0], y - p[1]) : undefined, mem: used, ram: pct(used, s.memory_stats?.limit || 0) }; const N: any[] = Object.values(s.networks || {}); if (N.length) use[x.Id].net = rate(mem.net || new Map(), meter, x.Id, N.reduce((a, n) => a + (n.rx_bytes || 0), 0), N.reduce((a, n) => a + (n.tx_bytes || 0), 0));
      } catch { /* Der Container kann inzwischen beendet sein. */ }
    });
    mem.prev = next; mem.net = meter;
    const units: Unit[] = list.map((x) => {
      const n = String(x.Names?.[0] || x.Id.slice(0, 12)).replace(/^\//, ''), ports = [...new Set((x.Ports || []).filter((p: any) => p.PublicPort).map((p: any) => p.PublicPort))];
      return { n, k: 'ct', id: x.Id, img: String(x.Image).replace(/^sha256:(.{12}).*/, '$1'), port: ports.slice(0, 4).join(', '), info: x.Status, st: x.State === 'running' ? 'run' : x.State === 'restarting' ? 'restart' : 'stop', bad: x.State === 'restarting' || /unhealthy/.test(x.Status), cpu: use[x.Id]?.cpu, ram: use[x.Id]?.ram, net: use[x.Id]?.net } as Unit;
    }).sort((a, b) => a.n.localeCompare(b.n));
    const all = Object.values(use), cpus = all.filter((u) => u.cpu !== undefined);
    const host: Host = { id: c.name, type: 'docker', conn: c.id, online: true, units, can: c.actions, cpu: cpus.length ? Math.min(100, cpus.reduce((s, u) => s + u.cpu!, 0)) : null, ram: info?.MemTotal ? pct(all.reduce((s, u) => s + (u.mem || 0), 0), info.MemTotal) : null, disk: null, net: total(all.map((u) => u.net)), info: info ? `${info.OperatingSystem}, Docker ${info.ServerVersion}` : 'Docker' };
    return { hosts: [host], problems: units.filter((u) => u.bad).map((u): Problem => ({ key: `ct:${c.id}:${u.n}`, sev: 2, host: c.name, src: 'Docker', text: u.st === 'restart' ? `${u.n} keeps restarting` : `${u.n} reports as unhealthy` })) };
  },
  async act(c, _m, name, id) { if (!['start', 'stop', 'restart'].includes(name) || !/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Unknown action.'); try { await call(c, `/containers/${id}/${name}`, { method: 'POST', headers: key(c), timeout: 40_000 }); } catch (e) { if (!(e instanceof HttpError && e.status === 304)) throw e; } },
  async detail(c, _m, what, id) {
    if (what !== 'logs' || !/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Unknown query.');
    const b = await call<Buffer>(c, `/containers/${id}/logs?stdout=1&stderr=1&tail=80`, { headers: key(c), raw: true, max: 2_000_000 }); let out = '', i = 0;
    // Ohne TTY steckt vor jedem Stück ein Kopf aus acht Bytes.
    if (b.length > 8 && b[0] <= 2 && !b[1] && !b[2] && !b[3]) while (i + 8 <= b.length) { const n = b.readUInt32BE(i + 4); out += b.subarray(i + 8, i + 8 + n).toString('utf8'); i += 8 + n; } else out = b.toString('utf8');
    return out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f]/g, '').slice(-16_000);
  }
};

// ---------- Proxmox: jeder Knoten eine Bohrinsel
const pve = (c: Conn) => ({ authorization: `PVEAPIToken=${c.user}=${c.secret}` });
export const proxmox: Plugin = {
  type: 'proxmox', name: 'Proxmox VE', group: 'host', example: 'https://192.168.1.10:8006', user: 'Token ID, e.g. homefleet@pve!dashboard', secret: 'Token secret', hint: 'The token needs the PVEAuditor role on “/”. Each node becomes an oil rig.',
  acts: 'Start, shut down and restart VMs and CTs (the token then needs VM.PowerMgmt). Reactions can also shut down a whole node, which needs Sys.PowerMgmt',
  async poll(c, mem) {
    const meter: Meter = new Map(), res = (await call(c, '/api2/json/cluster/resources', { headers: pve(c) })).data as any[], problems: Problem[] = [];
    const nodes = res.filter((x) => x.type === 'node'); if (!nodes.length) throw new Error('The token cannot see any nodes. Is the PVEAuditor role on “/” missing?');
    const backups: any[] = [], running: any[] = [], now = Date.now(), on = nodes.filter((n) => n.status === 'online'), path = (n: any) => `/api2/json/nodes/${encodeURIComponent(n.node)}`, get = async (p: string) => (await call(c, p, { headers: pve(c), timeout: 20_000 }).catch(() => null))?.data || [];
    await pool(on, 4, async (n) => { try { for (const t of (await call(c, `/api2/json/nodes/${encodeURIComponent(n.node)}/tasks?typefilter=vzdump&limit=50`, { headers: pve(c) })).data) if (t.endtime) backups.push({ node: n.node, id: t.id || '', at: t.starttime * 1000, end: t.endtime * 1000, ok: t.status === 'OK', text: String(t.status || '').slice(0, 140) }); } catch { /* Recht fehlt: dann ohne Sicherungen */ } });
    await pool(on, 4, async (n) => { for (const t of await get(`${path(n)}/tasks?source=active&typefilter=vzdump`)) if (!t.endtime) running.push({ node: n.node, id: t.id || '', at: t.starttime * 1000 }); });
    // Aufträge und vorhandene Sicherungen ändern sich selten. Ohne das Recht, Speicher einzusehen, bleibt die Liste leer.
    if (!mem.bk || now - mem.bkAt > 5 * 60_000) {
      const files = new Map<string, { at: number; via: string }>(), seen = new Set<string>(), jobs = (await get('/api2/json/cluster/backup') as any[]).filter((j) => j.enabled !== 0);
      await pool(res.filter((x) => x.type === 'storage' && /\bbackup\b/.test(x.content || '') && x.status !== 'unknown' && on.some((n) => n.node === x.node) && !(x.shared && seen.has(x.storage)) && seen.add(x.storage)).slice(0, 40), 3, async (x) => { for (const f of await get(`${path(x)}/storage/${encodeURIComponent(x.storage)}/content?content=backup`)) { const k = String(f.vmid), at = f.ctime * 1000; if (f.vmid && at > (files.get(k)?.at || 0)) files.set(k, { at, via: x.storage }); } });
      mem.bk = { files, jobs }; mem.bkAt = now;
    }
    backups.sort((a, b) => b.at - a.at); const guests = res.filter((x) => (x.type === 'qemu' || x.type === 'lxc') && !x.template).map((x) => {
      const id = String(x.vmid), list = (t: any) => String(t || '').split(/[,;\s]+/).includes(id), job = mem.bk.jobs.some((j: any) => (!j.node || j.node === x.node) && (j.all ? !list(j.exclude) : j.pool ? j.pool === x.pool : list(j.vmid))), f = mem.bk.files.get(id);
      // Sammelläufe nennen ihre Gäste nicht. Sie zählen nur für Gäste, die in einem Auftrag stehen.
      const t = backups.find((b) => b.ok && b.node === x.node && (b.id === id || (!b.id && job))); return { id, job, last: Math.max(f?.at || 0, t?.end || 0) || null, via: f && f.at >= (t?.at || 0) ? f.via : '' };
    }); const fail = backups.filter((b) => !b.ok && b.at > Date.now() - 36 * 36e5 && !backups.some((o) => o.ok && o.node === b.node && o.id === b.id && o.at > b.at));
    fail.forEach((b) => problems.push({ key: `bk:${c.id}:${b.node}:${b.id}:${b.at}`, sev: 2, host: b.node, src: 'Proxmox', text: `Backup ${b.id ? 'of ' + b.id + ' ' : ''}failed`, since: b.end }));
    const hosts = nodes.map((n): Host => ({
      id: n.node, type: 'proxmox', conn: c.id, online: n.status === 'online', can: c.actions, cpu: n.cpu === undefined ? null : n.cpu * 100, ram: pct(n.mem, n.maxmem) ?? null, disk: pct(n.disk, n.maxdisk) ?? null, info: 'Proxmox VE',
      units: res.filter((x) => (x.type === 'qemu' || x.type === 'lxc') && x.node === n.node && !x.template).sort((a, b) => a.vmid - b.vmid).map((x): Unit => ({ n: String(x.name || x.vmid), k: x.type === 'lxc' ? 'lxc' : 'vm', id: `${x.node}/${x.type}/${x.vmid}`, st: x.status === 'running' ? 'run' : 'stop', img: `ID ${x.vmid}`, cpu: x.status === 'running' ? (x.cpu || 0) * 100 : 0, ram: pct(x.mem, x.maxmem), net: x.status === 'running' ? rate(mem.net || new Map(), meter, x.id || String(x.vmid), x.netin, x.netout) : undefined }))
    })); mem.net = meter; for (const h of hosts) h.net = total(h.units!.map((u) => u.net));
    const seen = new Set<string>(), storage = res.filter((x) => x.type === 'storage' && x.maxdisk && !(x.shared && seen.has(x.storage)) && seen.add(x.storage)).map((x) => ({ n: x.storage, node: x.shared ? '' : x.node, used: x.disk || 0, total: x.maxdisk }));
    return { hosts, problems, data: { backups: backups.slice(0, 40), storage, guests, running } };
  },
  async act(c, _m, name, id) { const n = name === 'shutdown' && /^node\/([\w.-]+)$/.exec(id); if (n) return void (await call(c, `/api2/json/nodes/${n[1]}/status`, { method: 'POST', headers: pve(c), form: { command: 'shutdown' }, timeout: 20_000 })); const m = /^([\w.-]+)\/(qemu|lxc)\/(\d+)$/.exec(id), a = ({ start: 'start', stop: 'shutdown', restart: 'reboot' } as any)[name]; if (!m || !a) throw new Error('Unknown action.'); await call(c, `/api2/json/nodes/${m[1]}/${m[2]}/${m[3]}/status/${a}`, { method: 'POST', headers: pve(c), timeout: 20_000 }); }
};

// ---------- Beszel: Messwerte für alle Hosts
async function bz(c: Conn, mem: Record<string, any>, path: string): Promise<any> {
  const login = async () => { mem.tok = c.user ? (await call(c, '/api/collections/users/auth-with-password', { method: 'POST', body: { identity: c.user, password: c.secret } }).catch((e) => { throw e instanceof HttpError && e.status === 400 ? new HttpError(401, '') : e; })).token : c.secret; };
  if (!mem.tok) await login();
  try { return await call(c, path, { headers: { authorization: mem.tok } }); } catch (e) { if (!(e instanceof HttpError && (e.status === 401 || e.status === 403)) || !c.user) throw e; await login(); return call(c, path, { headers: { authorization: mem.tok } }); }
}
export const beszel: Plugin = {
  type: 'beszel', name: 'Beszel', group: 'dienst', example: 'http://192.168.1.20:8090', user: 'Email (leave empty for an API key)', secret: 'Password or API key', hint: 'Ideally a separate account with the “readonly” role and the systems shared with it.',
  async poll(c, mem) {
    const [sys, cts] = await Promise.all([bz(c, mem, '/api/collections/systems/records?perPage=200&sort=name'), bz(c, mem, '/api/collections/containers/records?perPage=500&sort=name').catch(() => ({ items: [] }))]);
    if (!sys.items.length) throw new Error('No systems visible. Is the login valid, and are the systems shared with this account?');
    const metrics: Record<string, Metric> = {}, problems: Problem[] = [], rows: any[] = [];
    for (const s of sys.items) {
      const i = s.info || {}, up = s.status === 'up', known = up || s.status === 'down';
      const units = cts.items.filter((x: any) => x.system === s.id).map((x: any): Unit => ({ n: x.name, k: 'ct', st: /exited|dead|created/i.test(x.status || '') ? 'stop' : 'run', img: x.image, info: x.status, cpu: x.cpu }));
      const disks = [{ n: i.rdn || 'System', k: 'disk', st: 'run', fill: i.dp } as Unit, ...Object.entries(i.efs || {}).map(([n, v]) => ({ n, k: 'disk', st: 'run', fill: Number(v) }) as Unit)];
      metrics[s.name] = { online: known ? up : undefined, ...(up ? { cpu: i.cpu, ram: i.mp, disk: i.dp, temp: i.dt > 0 ? i.dt : undefined, net: i.bb || i.b ? { sum: i.bb || i.b * 1048576 } : undefined } : {}), units: units.length ? units : undefined, disks };
      rows.push({ id: s.id, n: s.name, st: s.status, cpu: up ? i.cpu : null, ram: up ? i.mp : null, disk: up ? i.dp : null, up: i.u, temp: i.dt || null, load: i.la?.[0] ?? null });
      if (s.status === 'down') problems.push({ key: `bz:${c.id}:${s.id}`, sev: 3, host: s.name, src: 'Beszel', text: `${s.name} is offline` });
    }
    return { metrics, problems, data: { systems: rows } };
  }
};

// ---------- Patchhaven: offene Updates je Host
export const patchhaven: Plugin = {
  type: 'patchhaven', name: 'Patchhaven', group: 'dienst', example: 'http://192.168.1.20:3000', user: 'API key', secret: 'API secret', hint: 'In Patchhaven, create a key with the “host: get” permission under Settings, Integrations, API.',
  async poll(c) {
    const r = await call(c, '/api/v1/api/hosts?include=stats', { headers: basic(c.user, c.secret) }), ups: Record<string, { n: number; sec: number }> = {}, problems: Problem[] = [];
    const hosts = r.hosts.map((h: any) => {
      const n = h.friendly_name || h.hostname, x = { n: h.updates_count || 0, sec: h.security_updates_count || 0 }; ups[n] = x; if (h.hostname) ups[h.hostname] ??= x;
      if (x.sec) problems.push({ key: `ph:${c.id}:${h.id}`, sev: 1, host: n, src: 'Patchhaven', text: x.sec === 1 ? '1 security update pending' : `${x.sec} security updates pending` });
      return { id: h.id, n, os: [h.os_type, h.os_version].filter(Boolean).join(' '), ups: x.n, sec: x.sec, total: h.total_packages || 0, reboot: !!h.needs_reboot, state: h.reporting_state || h.effective_status || '', at: Date.parse(h.last_update) || null };
    }).sort((a: any, b: any) => b.sec - a.sec || b.ups - a.ups || a.n.localeCompare(b.n));
    return { ups, problems, data: { hosts } };
  },
  async detail(c, _m, what, id) { if (what !== 'packages' || !/^[\w-]{1,64}$/.test(id)) throw new Error('Unknown query.'); const r = await call(c, `/api/v1/api/hosts/${id}/packages?updates_only=true`, { headers: basic(c.user, c.secret) }); return (r.packages || []).map((p: any) => ({ n: p.name, from: p.current_version, to: p.available_version, sec: !!p.is_security_update })).sort((a: any, b: any) => +b.sec - +a.sec).slice(0, 200); }
};

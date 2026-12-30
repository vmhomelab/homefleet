import { basic, call, HttpError, pool } from '../http.ts';
import type { Conn, Host, Metric, Plugin, Problem, Unit } from '../types.ts';

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.max(0, (a / b) * 100)) : undefined);

// ---------- Docker: jeder Host ein Schiff
const key = (c: Conn): Record<string, string> => (c.secret ? { authorization: 'Bearer ' + c.secret } : {});
export const docker: Plugin = {
  type: 'docker', name: 'Docker', group: 'host', example: 'http://docker-tor:2375', secret: 'Schlüssel (GATE_KEY)', secretOptional: true, hint: 'Adresse des mitgelieferten Docker-Tors. Der Name der Verbindung wird der Name des Schiffs. Zum Schalten braucht auch das Tor die Freigabe ACTIONS=1.',
  acts: 'Container starten, stoppen und neu starten',
  async poll(c, mem) {
    const [list, info] = await Promise.all([call<any[]>(c, '/containers/json?all=1', { headers: key(c) }), call(c, '/info', { headers: key(c) }).catch(() => null)]);
    const prev = mem.prev || {}, next: Record<string, [number, number]> = {}, use: Record<string, { cpu?: number; mem?: number; ram?: number }> = {};
    await pool(list.filter((x) => x.State === 'running'), 8, async (x) => {
      try {
        const s = await call(c, `/containers/${x.Id}/stats?stream=false&one-shot=true`, { headers: key(c), timeout: 6000 }), t = s.cpu_stats?.cpu_usage?.total_usage || 0, y = s.cpu_stats?.system_cpu_usage || 0, p = prev[x.Id]; next[x.Id] = [t, y];
        const used = Math.max(0, (s.memory_stats?.usage || 0) - (s.memory_stats?.stats?.inactive_file ?? s.memory_stats?.stats?.total_inactive_file ?? 0));
        use[x.Id] = { cpu: p && y > p[1] ? pct(t - p[0], y - p[1]) : undefined, mem: used, ram: pct(used, s.memory_stats?.limit || 0) };
      } catch { /* Der Container kann inzwischen beendet sein. */ }
    });
    mem.prev = next;
    const units: Unit[] = list.map((x) => {
      const n = String(x.Names?.[0] || x.Id.slice(0, 12)).replace(/^\//, ''), ports = [...new Set((x.Ports || []).filter((p: any) => p.PublicPort).map((p: any) => p.PublicPort))];
      return { n, k: 'ct', id: x.Id, img: String(x.Image).replace(/^sha256:(.{12}).*/, '$1'), port: ports.slice(0, 4).join(', '), info: x.Status, st: x.State === 'running' ? 'run' : x.State === 'restarting' ? 'restart' : 'stop', bad: x.State === 'restarting' || /unhealthy/.test(x.Status), cpu: use[x.Id]?.cpu, ram: use[x.Id]?.ram } as Unit;
    }).sort((a, b) => a.n.localeCompare(b.n));
    const all = Object.values(use), cpus = all.filter((u) => u.cpu !== undefined);
    const host: Host = { id: c.name, type: 'docker', conn: c.id, online: true, units, can: c.actions, cpu: cpus.length ? Math.min(100, cpus.reduce((s, u) => s + u.cpu!, 0)) : null, ram: info?.MemTotal ? pct(all.reduce((s, u) => s + (u.mem || 0), 0), info.MemTotal) : null, disk: null, info: info ? `${info.OperatingSystem}, Docker ${info.ServerVersion}` : 'Docker' };
    return { hosts: [host], problems: units.filter((u) => u.bad).map((u): Problem => ({ key: `ct:${c.id}:${u.n}`, sev: 2, host: c.name, src: 'Docker', text: u.st === 'restart' ? `${u.n} startet immer wieder neu` : `${u.n} meldet sich als nicht gesund` })) };
  },
  async act(c, _m, name, id) { if (!['start', 'stop', 'restart'].includes(name) || !/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Unbekannte Aktion.'); try { await call(c, `/containers/${id}/${name}`, { method: 'POST', headers: key(c), timeout: 40_000 }); } catch (e) { if (!(e instanceof HttpError && e.status === 304)) throw e; } },
  async detail(c, _m, what, id) {
    if (what !== 'logs' || !/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Unbekannte Abfrage.');
    const b = await call<Buffer>(c, `/containers/${id}/logs?stdout=1&stderr=1&tail=80`, { headers: key(c), raw: true, max: 2_000_000 }); let out = '', i = 0;
    // Ohne TTY steckt vor jedem Stück ein Kopf aus acht Bytes.
    if (b.length > 8 && b[0] <= 2 && !b[1] && !b[2] && !b[3]) while (i + 8 <= b.length) { const n = b.readUInt32BE(i + 4); out += b.subarray(i + 8, i + 8 + n).toString('utf8'); i += 8 + n; } else out = b.toString('utf8');
    return out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f]/g, '').slice(-16_000);
  }
};

// ---------- Proxmox: jeder Knoten eine Bohrinsel
const pve = (c: Conn) => ({ authorization: `PVEAPIToken=${c.user}=${c.secret}` });
export const proxmox: Plugin = {
  type: 'proxmox', name: 'Proxmox VE', group: 'host', example: 'https://192.168.1.10:8006', user: 'Token-ID, z. B. homefleet@pve!dashboard', secret: 'Token-Secret', hint: 'Der Token braucht die Rolle PVEAuditor auf „/“. Jeder Knoten wird eine Bohrinsel.',
  acts: 'VMs und CTs starten, herunterfahren und neu starten (Token braucht dann VM.PowerMgmt)',
  async poll(c) {
    const res = (await call(c, '/api2/json/cluster/resources', { headers: pve(c) })).data as any[], problems: Problem[] = [];
    const nodes = res.filter((x) => x.type === 'node'); if (!nodes.length) throw new Error('Der Token sieht keine Knoten. Fehlt die Rolle PVEAuditor auf „/“?');
    const backups: any[] = [];
    await pool(nodes.filter((n) => n.status === 'online'), 4, async (n) => { try { for (const t of (await call(c, `/api2/json/nodes/${encodeURIComponent(n.node)}/tasks?typefilter=vzdump&limit=12`, { headers: pve(c) })).data) if (t.endtime) backups.push({ node: n.node, id: t.id || '', at: t.starttime * 1000, end: t.endtime * 1000, ok: t.status === 'OK', text: String(t.status || '').slice(0, 140) }); } catch { /* Recht fehlt: dann ohne Sicherungen */ } });
    backups.sort((a, b) => b.at - a.at); const fail = backups.filter((b) => !b.ok && b.at > Date.now() - 36 * 36e5 && !backups.some((o) => o.ok && o.node === b.node && o.id === b.id && o.at > b.at));
    fail.forEach((b) => problems.push({ key: `bk:${c.id}:${b.node}:${b.id}:${b.at}`, sev: 2, host: b.node, src: 'Proxmox', text: `Sicherung ${b.id ? 'von ' + b.id + ' ' : ''}fehlgeschlagen`, since: b.end }));
    const hosts = nodes.map((n): Host => ({
      id: n.node, type: 'proxmox', conn: c.id, online: n.status === 'online', can: c.actions, cpu: n.cpu === undefined ? null : n.cpu * 100, ram: pct(n.mem, n.maxmem) ?? null, disk: pct(n.disk, n.maxdisk) ?? null, info: 'Proxmox VE',
      units: res.filter((x) => (x.type === 'qemu' || x.type === 'lxc') && x.node === n.node && !x.template).sort((a, b) => a.vmid - b.vmid).map((x): Unit => ({ n: String(x.name || x.vmid), k: x.type === 'lxc' ? 'lxc' : 'vm', id: `${x.node}/${x.type}/${x.vmid}`, st: x.status === 'running' ? 'run' : 'stop', img: `ID ${x.vmid}`, cpu: x.status === 'running' ? (x.cpu || 0) * 100 : 0, ram: pct(x.mem, x.maxmem) }))
    }));
    const seen = new Set<string>(), storage = res.filter((x) => x.type === 'storage' && x.maxdisk && !(x.shared && seen.has(x.storage)) && seen.add(x.storage)).map((x) => ({ n: x.storage, node: x.shared ? '' : x.node, used: x.disk || 0, total: x.maxdisk }));
    return { hosts, problems, data: { backups: backups.slice(0, 40), storage } };
  },
  async act(c, _m, name, id) { const m = /^([\w.-]+)\/(qemu|lxc)\/(\d+)$/.exec(id), a = ({ start: 'start', stop: 'shutdown', restart: 'reboot' } as any)[name]; if (!m || !a) throw new Error('Unbekannte Aktion.'); await call(c, `/api2/json/nodes/${m[1]}/${m[2]}/${m[3]}/status/${a}`, { method: 'POST', headers: pve(c), timeout: 20_000 }); }
};

// ---------- Beszel: Messwerte für alle Hosts
async function bz(c: Conn, mem: Record<string, any>, path: string): Promise<any> {
  const login = async () => { mem.tok = c.user ? (await call(c, '/api/collections/users/auth-with-password', { method: 'POST', body: { identity: c.user, password: c.secret } }).catch((e) => { throw e instanceof HttpError && e.status === 400 ? new HttpError(401, '') : e; })).token : c.secret; };
  if (!mem.tok) await login();
  try { return await call(c, path, { headers: { authorization: mem.tok } }); } catch (e) { if (!(e instanceof HttpError && (e.status === 401 || e.status === 403)) || !c.user) throw e; await login(); return call(c, path, { headers: { authorization: mem.tok } }); }
}
export const beszel: Plugin = {
  type: 'beszel', name: 'Beszel', group: 'dienst', example: 'http://192.168.1.20:8090', user: 'E-Mail (leer lassen bei API-Schlüssel)', secret: 'Passwort oder API-Schlüssel', hint: 'Am besten ein eigenes Konto mit der Rolle „readonly“, dem die Systeme freigegeben sind.',
  async poll(c, mem) {
    const [sys, cts] = await Promise.all([bz(c, mem, '/api/collections/systems/records?perPage=200&sort=name'), bz(c, mem, '/api/collections/containers/records?perPage=500&sort=name').catch(() => ({ items: [] }))]);
    if (!sys.items.length) throw new Error('Keine Systeme sichtbar. Ist der Zugang gültig, und sind die Systeme für dieses Konto freigegeben?');
    const metrics: Record<string, Metric> = {}, problems: Problem[] = [], rows: any[] = [];
    for (const s of sys.items) {
      const i = s.info || {}, up = s.status === 'up', known = up || s.status === 'down';
      const units = cts.items.filter((x: any) => x.system === s.id).map((x: any): Unit => ({ n: x.name, k: 'ct', st: /exited|dead|created/i.test(x.status || '') ? 'stop' : 'run', img: x.image, info: x.status, cpu: x.cpu }));
      const disks = [{ n: i.rdn || 'System', k: 'disk', st: 'run', fill: i.dp } as Unit, ...Object.entries(i.efs || {}).map(([n, v]) => ({ n, k: 'disk', st: 'run', fill: Number(v) }) as Unit)];
      metrics[s.name] = { online: known ? up : undefined, ...(up ? { cpu: i.cpu, ram: i.mp, disk: i.dp } : {}), units: units.length ? units : undefined, disks };
      rows.push({ n: s.name, st: s.status, cpu: up ? i.cpu : null, ram: up ? i.mp : null, disk: up ? i.dp : null, up: i.u, temp: i.dt || null, load: i.la?.[0] ?? null });
      if (s.status === 'down') problems.push({ key: `bz:${c.id}:${s.id}`, sev: 3, host: s.name, src: 'Beszel', text: `${s.name} ist offline` });
    }
    return { metrics, problems, data: { systems: rows } };
  }
};

// ---------- Patchhaven: offene Updates je Host
export const patchhaven: Plugin = {
  type: 'patchhaven', name: 'Patchhaven', group: 'dienst', example: 'http://192.168.1.20:3000', user: 'API-Schlüssel (Key)', secret: 'API-Secret', hint: 'In Patchhaven unter Einstellungen, Integrationen, API einen Schlüssel mit dem Recht „host: get“ anlegen.',
  async poll(c) {
    const r = await call(c, '/api/v1/api/hosts?include=stats', { headers: basic(c.user, c.secret) }), ups: Record<string, { n: number; sec: number }> = {}, problems: Problem[] = [];
    const hosts = r.hosts.map((h: any) => {
      const n = h.friendly_name || h.hostname, x = { n: h.updates_count || 0, sec: h.security_updates_count || 0 }; ups[n] = x; if (h.hostname) ups[h.hostname] ??= x;
      if (x.sec) problems.push({ key: `ph:${c.id}:${h.id}`, sev: 1, host: n, src: 'Patchhaven', text: x.sec === 1 ? '1 Sicherheitsupdate offen' : `${x.sec} Sicherheitsupdates offen` });
      return { id: h.id, n, os: [h.os_type, h.os_version].filter(Boolean).join(' '), ups: x.n, sec: x.sec, total: h.total_packages || 0, reboot: !!h.needs_reboot, state: h.reporting_state || h.effective_status || '', at: Date.parse(h.last_update) || null };
    }).sort((a: any, b: any) => b.sec - a.sec || b.ups - a.ups || a.n.localeCompare(b.n));
    return { ups, problems, data: { hosts } };
  },
  async detail(c, _m, what, id) { if (what !== 'packages' || !/^[\w-]{1,64}$/.test(id)) throw new Error('Unbekannte Abfrage.'); const r = await call(c, `/api/v1/api/hosts/${id}/packages?updates_only=true`, { headers: basic(c.user, c.secret) }); return (r.packages || []).map((p: any) => ({ n: p.name, from: p.current_version, to: p.available_version, sec: !!p.is_security_update })).sort((a: any, b: any) => +b.sec - +a.sec).slice(0, 200); }
};

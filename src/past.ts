import { gunzipSync, gzipSync } from 'node:zlib';
import type { Engine } from './engine.ts';

type State = ReturnType<Engine['state']>;
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

// Was von den Daten eines Dienstes ins Archiv kommt: nur, was Kacheln und Meer davon zeigen. DNS-Protokolle, Adressen und Paketlisten bleiben draußen.
const KEEP: Record<string, Record<string, string[] | true>> = {
  patchhaven: { hosts: ['id', 'n', 'os', 'ups', 'sec', 'reboot', 'fixing'] }, prtg: { n: true }, kuma: { monitors: ['n', 'st'] }, zabbix: { list: ['ack'] }, beszel: { systems: ['n', 'st'] }, adguard: { total: true, blocked: true, on: true }, pihole: { total: true, blocked: true, on: true },
  homeassistant: { weather: true, sun: true, items: ['g'] }, nut: { upses: true }, jellyfin: { playing: ['n'] }, plex: { playing: ['n'] }, truenas: { pools: ['n', 'used', 'bad'] }, synology: { pools: ['n', 'used', 'bad'] },
  pbs: { tasks: ['ok'], groups: ['at'] }, traefik: { routes: ['bad'] }, npm: { routes: ['bad'] }, cloudflare: { tunnels: ['st'], total: true }, tailscale: { peers: ['on'] }, wireguard: { peers: ['on'] }, unifi: { clients: true, devices: ['n', 'on'] }, proxmox: { storage: ['used', 'total'] },
  printbuddy: { printers: ['id', 'n', 'on', 'state', 'job', 'pct', 'left', 'layer', 'layers', 'nozzle', 'bed'] }, netdata: { now: true }
};
/** Verkleinert ein Gesamtbild für das Archiv. */
export function freeze(s: State): Buffer {
  const v = {
    at: s.at, hosts: s.hosts.map((h) => ({ ...pick(h, ['id', 'type', 'kind', 'conn', 'dev', 'online', 'cpu', 'ram', 'disk', 'info', 'on', 'ups', 'sec', 'own', 'off', 'full', 'maint', 'net', 'facts', 'asleep', 'watt', 'bk', 'saving', 'needs', 'temp', 'fixing']), units: (h.units || []).slice(0, 100).map((u) => pick(u, ['n', 'k', 'st', 'cpu', 'ram', 'fill', 'bad', 'img', 'bk'])) })),
    problems: s.problems.map((p) => pick(p, ['key', 'sev', 'host', 'src', 'text', 'since', 'ack', 'hits'])),
    svc: s.svc.map((x) => { const d: any = x.data, k = KEEP[x.type]; return { ...pick(x, ['id', 'type', 'name', 'ok', 'at', 'off', 'maint']), data: d && k ? Object.fromEntries(Object.entries(k).filter(([n]) => d[n] !== undefined).map(([n, f]) => [n, f === true ? d[n] : d[n].map((o: any) => pick(o, f))])) : null }; })
  };
  return gzipSync(JSON.stringify(v, (_k, n) => (typeof n === 'number' && !Number.isInteger(n) ? Math.round(n * 10) / 10 : n)));
}
export const thaw = (b: Uint8Array) => JSON.parse(gunzipSync(b).toString('utf8'));

const PRIVATE = /\b[a-z][a-z+.-]*:\/\/\S+|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b|\[?\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){3,7}\]?/gi;
export const scrub = (t: string) => t.replace(PRIVATE, '…');
/** Ansicht für Konten, die nur lesen: ohne Adressen, Fehlertexte und das Surfverhalten einzelner Geräte. */
export function forReader(s: any) {
  return {
    ...s, cause: undefined, hosts: s.hosts.map((h: any) => ({ ...h, can: undefined, wake: undefined })),
    problems: s.problems.map((p: any) => ({ ...p, text: p.key.startsWith('conn:') ? 'No connection to ' + (s.svc.find((v: any) => 'conn:' + v.id === p.key)?.name || p.src) : scrub(p.text) })),
    svc: s.svc.map((v: any) => { const d = v.data && { ...v.data }; if (d && (v.type === 'adguard' || v.type === 'pihole')) for (const k of ['log', 'topClients', 'topBlocked']) if (d[k]) d[k] = []; if (d?.acts) delete d.acts; if (d && Array.isArray(d.peers)) d.peers = d.peers.map(({ ip: _i, ...p }: any) => p); if (d && v.type === 'unifi') d.devices = d.devices.map(({ ip: _i, ...x }: any) => x); if (d && (v.type === 'traefik' || v.type === 'npm' || v.type === 'cloudflare')) d.routes = d.routes?.map((r: any) => ({ ...r, to: '' }));
      return { ...v, url: '', can: false, error: v.error ? 'No connection' : '', data: d }; })
  };
}

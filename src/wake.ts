import dgram from 'node:dgram';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { isIPv4 } from 'node:net';

export const macOf = (t: unknown) => { const h = String(t ?? '').replace(/[\s:.-]/g, '').toLowerCase(); return /^[0-9a-f]{12}$/.test(h) ? h.match(/../g)!.join(':') : ''; };
/** Weckpaket: sechsmal FF, danach sechzehnmal die Hardware-Adresse */
export const packet = (mac: string) => { const b = Buffer.from(mac.replaceAll(':', ''), 'hex'); return Buffer.concat([Buffer.alloc(6, 255), ...Array(16).fill(b)]); };
export function broadcast(mac: string, to = '', port = 9) {
  return new Promise<void>((ok, no) => { const s = dgram.createSocket('udp4'), end = (e?: Error | null) => { try { s.close(); } catch { /* schon zu */ } e ? no(e) : ok(); }; s.on('error', end); s.bind(0, () => { s.setBroadcast(true); const p = packet(mac); s.send(p, port, to || '255.255.255.255', (e) => (e ? end(e) : setTimeout(() => s.send(p, port, to || '255.255.255.255', end), 120))); }); });
}
export const RELAY = process.env.WAKE_SOCKET || '/run/homefleet/wake.sock';
/** Aus einem Docker-Netz kommt kein Rundruf ins Heimnetz. Steht der Helfer daneben bereit, sendet er das Paket. */
export async function wake(mac: string, to = '', relay = RELAY) {
  if (!existsSync(relay)) return broadcast(mac, to);
  await new Promise<void>((ok, no) => { const r = http.request({ socketPath: relay, path: `/wake?mac=${mac}&to=${to}`, method: 'POST', timeout: 5000 }, (a) => { a.resume(); a.statusCode === 204 ? ok() : no(new Error('The wake helper could not send the packet.')); }); r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', () => no(new Error('The wake helper is not responding.'))); r.end(); });
}
/** Der Helfer kann nur eines: ein Weckpaket ins eigene Netz senden. */
export const createRelay = (port = 9) => http.createServer((q, s) => {
  const u = new URL(q.url || '/', 'http://x'), mac = macOf(u.searchParams.get('mac')), to = u.searchParams.get('to') || '', end = (c: number) => { s.writeHead(c); s.end(); }; q.resume();
  if (q.method !== 'POST' || u.pathname !== '/wake' || !mac || (to && !isIPv4(to))) return end(400); broadcast(mac, to, port).then(() => end(204), () => end(502));
});

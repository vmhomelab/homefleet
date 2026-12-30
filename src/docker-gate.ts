// Docker-Tor: steht vor dem Docker-Socket und lässt nur durch, was Homefleet braucht.
// Anlegen, Löschen, Umgebungsvariablen lesen oder Befehle ausführen ist hier nicht möglich.
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ID = '[a-f0-9]{12,64}', READ = [/^\/containers\/json\?all=1$/, /^\/info$/, new RegExp(`^/containers/${ID}/stats\\?stream=false&one-shot=true$`), new RegExp(`^/containers/${ID}/logs\\?[a-z0-9=&]*$`)], ACT = new RegExp(`^/containers/${ID}/(start|stop|restart)$`);
const hash = (s: string) => createHash('sha256').update(s).digest();
export const allowed = (method: string, url: string, actions: boolean) => (method === 'GET' ? READ.some((r) => r.test(url)) && !/follow=(1|true)/.test(url) : method === 'POST' && actions && ACT.test(url));

export function createGate(o: { socket?: string; actions?: boolean; key?: string } = {}) {
  return http.createServer((q, s) => {
    const url = q.url || '', no = (c: number) => { s.writeHead(c, { 'content-type': 'application/json' }); s.end('{}'); };
    if (url === '/health') return no(200);
    if (o.key && !timingSafeEqual(hash(q.headers.authorization || ''), hash('Bearer ' + o.key))) return no(401);
    if (!allowed(q.method || '', url, !!o.actions)) return no(403);
    // Kopfzeilen und Inhalt der Anfrage werden bewusst nicht weitergereicht.
    const r = http.request({ socketPath: o.socket || '/var/run/docker.sock', path: url, method: q.method, headers: { host: 'docker' }, timeout: 60_000 }, (a) => { s.writeHead(a.statusCode || 502, { 'content-type': a.headers['content-type'] || 'application/json' }); a.pipe(s); });
    r.on('timeout', () => r.destroy()); r.on('error', () => (s.headersSent ? s.destroy() : no(502))); s.on('close', () => r.destroy()); q.resume(); r.end();
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ACTIONS, GATE_KEY, PORT } = process.env, actions = ACTIONS === '1', server = createGate({ actions, key: GATE_KEY });
  server.listen(Number(PORT) || 2375, () => console.log(`Docker-Tor offen, ${actions ? 'lesen, starten, stoppen und neu starten' : 'nur lesen'}${GATE_KEY ? ', mit Schlüssel' : ''}`)); for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => process.exit(0));
}

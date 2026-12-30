import http from 'node:http';
import https from 'node:https';
import type { Conn } from './types.ts';

export class HttpError extends Error { status: number; constructor(status: number, text: string) { super(text); this.status = status; } }
type Opt = { method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number; raw?: boolean; max?: number; form?: Record<string, string> };

/** Öffnet eine Anfrage an einen Dienst. Weiterleitungen werden nicht verfolgt, damit kein Schlüssel an eine fremde Adresse gerät. */
export function open(c: Conn, path: string, o: Opt = {}): Promise<http.IncomingMessage> {
  return new Promise((ok, no) => {
    const sock = c.url.startsWith('unix://') ? c.url.slice(7) : '', base = sock ? 'http://docker' : c.url.replace(/^tcp:/, 'http:').replace(/\/+$/, '');
    const u = new URL(base + path), body = o.form ? new URLSearchParams(o.form).toString() : o.body === undefined ? undefined : JSON.stringify(o.body), lib = u.protocol === 'https:' ? https : http;
    const r = lib.request(u, {
      method: o.method || 'GET', ...(sock ? { socketPath: sock } : {}), ...(u.protocol === 'https:' ? { rejectUnauthorized: !c.insecure } : {}),
      headers: { accept: 'application/json', 'user-agent': 'homefleet', ...(body ? { 'content-type': o.form ? 'application/x-www-form-urlencoded' : 'application/json', 'content-length': String(Buffer.byteLength(body)) } : {}), ...o.headers }
    }, ok);
    r.setTimeout(o.timeout || 10_000, () => r.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    r.on('error', no); r.end(body);
  });
}
export async function call<T = any>(c: Conn, path: string, o: Opt = {}): Promise<T> {
  const r = await open(c, path, o), max = o.max || 12_000_000, parts: Buffer[] = []; let n = 0;
  const stop = setTimeout(() => r.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), (o.timeout || 10_000) * 2);
  try { for await (const p of r) { n += p.length; if (n > max) { r.destroy(); throw new Error('The response is too large.'); } parts.push(p); } } finally { clearTimeout(stop); }
  const s = r.statusCode || 0, buf = Buffer.concat(parts);
  if (s < 200 || s > 299) throw new HttpError(s, 'HTTP ' + s);
  if (o.raw) return buf as T;
  if (!buf.length) return null as T;
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new Error('The response was not JSON. Is the address correct?'); }
}
export const basic = (user: string, pass: string) => ({ authorization: 'Basic ' + Buffer.from(user + ':' + pass).toString('base64') });

/** Übersetzt technische Fehler. Adresse und Schlüssel kommen darin nie vor. */
export function explain(e: any): string {
  if (e instanceof HttpError) {
    if (e.status === 401) return 'Sign-in rejected. Please check the credentials.';
    if (e.status === 403) return 'Access denied. The key lacks a permission.';
    if (e.status === 404) return 'API not found (404). Is the address correct, and is the API enabled?';
    if (e.status >= 300 && e.status < 400) return 'The service redirects. Please enter the final address, often with https://.';
    if (e.status === 429) return 'Too many requests. Please poll less often.';
    return 'The service reports an error (HTTP ' + e.status + ').';
  }
  const code = String(e?.code || '');
  if (code === 'ECONNREFUSED') return 'Connection refused. Is the service running, and is the port correct?';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The name cannot be resolved.';
  if (['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) return 'No response. Is the device reachable?';
  if (['ECONNRESET', 'EPIPE', 'HPE_INVALID_CONSTANT', 'EPROTO', 'ERR_SSL_WRONG_VERSION_NUMBER'].includes(code)) return 'The connection was interrupted. http:// or https:// may be wrong.';
  if (/CERT|SELF_SIGNED|ERR_TLS/.test(code)) return 'The certificate is not trusted. For self-signed certificates, turn on “Skip certificate check” for this connection.';
  if (code === 'EACCES') return 'No access to the Docker socket.';
  if (code === 'ENOENT') return 'The Docker socket is not mounted.';
  return e?.message && !e.code ? String(e.message).slice(0, 160) : 'Unexpected error' + (code ? ' (' + code + ')' : '') + '.';
}
export async function pool<T, R>(list: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await f(list[k]); } })); return out;
}

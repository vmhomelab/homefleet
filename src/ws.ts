import http from 'node:http';
import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { HttpError } from './http.ts';
import type { Conn } from './types.ts';

/** JSON-RPC über WebSocket, gerade so viel wie TrueNAS braucht. Öffnet, stellt die Fragen nacheinander, schließt. */
export async function rpc<T>(c: Conn, path: string, run: (ask: (method: string, params?: unknown[]) => Promise<any>) => Promise<T>): Promise<T> {
  const u = new URL(c.url + path), lib = u.protocol === 'https:' ? https : http, late = () => Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
  const [s, head] = await new Promise<[import('node:stream').Duplex, Buffer]>((ok, no) => { const r = lib.request(u, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64') }, ...(u.protocol === 'https:' ? { rejectUnauthorized: !c.insecure } : {}) }); r.setTimeout(10_000, () => r.destroy(late())); r.on('upgrade', (_q, sock, h) => { r.setTimeout(0); ok([sock, h]); }); r.on('response', (q) => { q.resume(); no(new HttpError(q.statusCode || 0, 'HTTP')); }); r.on('error', no); r.end(); });
  const open = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>(); let buf = head, text: Buffer[] = [], id = 0; const fail = (e: Error) => { for (const w of open.values()) w.no(e); open.clear(); };
  const write = (op: number, d: Buffer) => { const k = randomBytes(4), n = d.length, h = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | op, 0xfe, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 0xff, 0, 0, 0, 0]), Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])]); s.write(Buffer.concat([h, k, d.map((b, i) => b ^ k[i & 3])])); };
  const read = () => { for (;;) {
    if (buf.length < 2) return; let n = buf[1] & 127, o = 2; if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); o = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); o = 10; } if (n > 12_000_000) { s.destroy(); return fail(new Error('The response is too large.')); } if (buf.length < o + n) return;
    const op = buf[0] & 15, end = buf[0] & 128, d = buf.subarray(o, o + n); buf = buf.subarray(o + n); if (op === 9) write(10, d); else if (op === 8) { s.end(); return fail(Object.assign(new Error('closed'), { code: 'ECONNRESET' })); } else if (op < 3) { text.push(d); if (end) { const t = Buffer.concat(text).toString(); text = []; try { const j = JSON.parse(t), w = open.get(j.id); if (w) { open.delete(j.id); if (j.error) w.no(new Error(j.error.data?.reason ? String(j.error.data.reason).slice(0, 120) : 'The service rejected the query.')); else w.ok(j.result); } } catch { /* keine Antwort auf eine Frage */ } } }
  } };
  s.on('data', (d: Buffer) => { buf = Buffer.concat([buf, d]); read(); }); s.on('error', fail); s.on('close', () => fail(Object.assign(new Error('closed'), { code: 'ECONNRESET' }))); const stop = setTimeout(() => { s.destroy(); fail(late()); }, 25_000);
  try { return await run((method, params = []) => new Promise((ok, no) => { if (s.destroyed) return no(Object.assign(new Error('closed'), { code: 'ECONNRESET' })); open.set(++id, { ok, no }); write(1, Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }))); })); } finally { clearTimeout(stop); s.destroy(); }
}

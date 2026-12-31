import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MAIN, type Store } from './store.ts';
import { qr } from './qr.ts';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', sha = (t: string) => createHash('sha256').update(t).digest('hex');
export const b32 = (b: Uint8Array) => { let n = 0, v = 0, o = ''; for (const x of b) { v = (v << 8) | x; n += 8; while (n >= 5) { o += ABC[(v >>> (n - 5)) & 31]; n -= 5; } v &= 0xff; } return n ? o + ABC[(v << (5 - n)) & 31] : o; };
/** Einmalcode nach RFC 6238: SHA-1, sechs Stellen, alle 30 Sekunden neu */
export const totp = (key: Uint8Array, step: number) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', key).update(c).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
type Saved = { s: string; last: number; codes: string[] };

export function createSecond(store: Store) {
  const wait = new Map<string, { s: Buffer; t: number }>(), k = (n: string) => '2fa:' + n.toLowerCase(), get = (n: string): Saved | null => { const v = store.get(k(n)); if (!v) return null; const t = store.unseal(v); if (!t) throw new Error('locked'); return JSON.parse(t); }, put = (n: string, v: Saved) => store.set(k(n), store.seal(JSON.stringify(v)));
  /** Schritt, zu dem der Code passt. Eine halbe Minute Abweichung der Uhren ist erlaubt. */
  const fits = (s: Buffer, code: string, after: number) => { const now = Math.floor(Date.now() / 30_000); let hit = 0; for (const x of [now - 1, now, now + 1]) if (timingSafeEqual(Buffer.from(totp(s, x)), Buffer.from(code)) && x > after) hit ||= x; return hit; };
  return {
    on: (n: string) => !!store.get(k(n)),
    info(n: string) { let left = 0; try { left = get(n)?.codes.length || 0; } catch { /* Schlüssel gewechselt */ } return { on: !!store.get(k(n)), left }; },
    start(n: string) { const s = randomBytes(20), t = b32(s), uri = `otpauth://totp/${encodeURIComponent('Homefleet:' + n)}?secret=${t}&issuer=Homefleet`; wait.set(n, { s, t: Date.now() }); return { secret: t.match(/.{4}/g)!.join(' '), uri, qr: qr(uri) }; },
    /** Erst ein richtiger Code schaltet ein. Zurück kommen die Ersatzcodes, gespeichert wird nur ihr Fingerabdruck. */
    enable(n: string, code: string): string[] | null { const w = wait.get(n); if (!w || Date.now() - w.t > 15 * 60_000) { wait.delete(n); throw new Error('Please start again.'); } const c = code.replace(/\D/g, ''), hit = c.length === 6 ? fits(w.s, c, 0) : 0; if (!hit) return null; const codes = Array.from({ length: 8 }, () => b32(randomBytes(8)).slice(0, 12).match(/.{4}/g)!.join('-')); put(n, { s: w.s.toString('base64'), last: hit, codes: codes.map((x) => sha(x)) }); wait.delete(n); return codes; },
    /** Jeder Code gilt nur einmal, auch die Ersatzcodes. */
    check(n: string, code: string): boolean {
      let v: Saved | null; try { v = get(n); } catch { return false; } if (!v) return true; const t = code.trim().toUpperCase(), c = t.replace(/\s/g, '');
      if (/^\d{6}$/.test(c)) { const hit = fits(Buffer.from(v.s, 'base64'), c, v.last); if (!hit) return false; put(n, { ...v, last: hit }); return true; }
      const h = sha((t.replace(/[^A-Z2-7]/g, '').match(/.{1,4}/g) || []).join('-')); if (!v.codes.includes(h)) return false; put(n, { ...v, codes: v.codes.filter((x) => x !== h) }); store.event(1, `A recovery code of ${n === MAIN ? 'the main account' : n} was used, ${v.codes.length - 1} left`); return true;
    },
    drop(n: string) { store.unset(k(n)); }
  };
}

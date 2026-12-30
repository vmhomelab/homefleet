import net from 'node:net';
import tls from 'node:tls';

export type Mail = { host: string; port: number; tls: 'tls' | 'starttls' | 'none'; user: string; secret: string; from: string; to: string; subject: string; text: string; insecure?: boolean };
const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64'), word = (t: string) => (/^[\x20-\x7e]*$/.test(t) ? t : (t.match(/.{1,14}/gsu) || []).map((p) => `=?UTF-8?B?${b64(p)}?=`).join('\r\n '));

/** Verschickt eine einfache Textmail. Kennwörter gehen nur über eine verschlüsselte Verbindung. */
export async function sendMail(m: Mail): Promise<void> {
  if (m.tls === 'none' && m.secret) throw new Error('Without encryption, Homefleet does not send a password. Please choose TLS or STARTTLS.');
  const opt = { servername: net.isIP(m.host) ? undefined : m.host, rejectUnauthorized: !m.insecure };
  let s: net.Socket = m.tls === 'tls' ? tls.connect({ host: m.host, port: m.port, ...opt }) : net.connect(m.port, m.host), buf = '', lines: string[] = [], wake: (() => void) | null = null, err: Error | null = null;
  const listen = () => { s.setEncoding('utf8'); s.on('data', (d) => { buf += d; if (buf.length > 100_000) s.destroy(); const l = buf.split(/\r?\n/); buf = l.pop()!; lines.push(...l); wake?.(); }); s.on('error', (e) => { err ||= e; wake?.(); }); s.on('close', () => { err ||= Object.assign(new Error('closed'), { code: 'ECONNRESET' }); wake?.(); }); };
  listen(); const timer = setTimeout(() => s.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), 20_000);
  const reply = async () => { for (;;) { const i = lines.findIndex((l) => /^\d{3}( |$)/.test(l)); if (i >= 0) return lines.splice(0, i + 1); if (err) throw err; await new Promise<void>((r) => { wake = r; }); wake = null; } };
  const say = async (t: string | null, want: number, what = '') => { if (t !== null) s.write(t + '\r\n'); const r = await reply(), code = Number(r.at(-1)!.slice(0, 3)); if (code !== want) throw new Error(code === 535 || code === 534 ? 'The mail server rejected the sign-in.' : `The mail server refused ${what || 'the connection'} (${code}).`); return r; };
  try {
    await say(null, 220); let caps = (await say('EHLO homefleet', 250)).join('\n');
    if (m.tls === 'starttls') { if (!/STARTTLS/i.test(caps)) throw new Error('The mail server does not offer STARTTLS.'); await say('STARTTLS', 220); s.removeAllListeners(); const raw = s; lines = []; buf = ''; s = tls.connect({ socket: raw, ...opt }); listen(); await new Promise<void>((ok, no) => { s.once('secureConnect', ok); s.once('error', no); s.once('close', () => no(err || new Error('The connection was interrupted.'))); }); caps = (await say('EHLO homefleet', 250)).join('\n'); }
    if (m.secret) { if (/AUTH[ =].*PLAIN/i.test(caps)) await say('AUTH PLAIN ' + b64(`\0${m.user}\0${m.secret}`), 235, 'the sign-in'); else { await say('AUTH LOGIN', 334, 'the sign-in'); await say(b64(m.user), 334, 'the sign-in'); await say(b64(m.secret), 235, 'the sign-in'); } }
    await say(`MAIL FROM:<${m.from}>`, 250, 'the sender'); const to = m.to.split(',').map((t) => t.trim()).filter(Boolean); for (const t of to) await say(`RCPT TO:<${t}>`, 250, 'the recipient'); await say('DATA', 354);
    const head = ['From: Homefleet <' + m.from + '>', 'To: ' + to.join(', '), 'Subject: ' + word(m.subject), 'Date: ' + new Date().toUTCString().replace('GMT', '+0000'), `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@homefleet>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'];
    await say(head.join('\r\n') + '\r\n\r\n' + (b64(m.text).match(/.{1,76}/g) || []).join('\r\n') + '\r\n.', 250, 'the message'); s.write('QUIT\r\n');
  } finally { clearTimeout(timer); s.on('error', () => {}); s.end(); setTimeout(() => s.destroy(), 500).unref(); }
}

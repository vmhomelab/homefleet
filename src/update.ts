import type { Store } from './store.ts';
import { nameOf } from './release.ts';

export type News = { version: string; name: string; notes: string[] };
const IMAGE = 'vmhomelabde/homefleet', H = 36e5, SEMVER = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/, clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n) : '');
/** Ist a neuer als b? Nur fertige Versionen zählen, Vorabversionen nie. */
export function newer(a: string, b: string) { const x = SEMVER.exec(a), y = SEMVER.exec(b.replace(/-.*$/, '')); if (!x || !y) return false; for (let i = 1; i < 4; i++) if (+x[i] !== +y[i]) return +x[i] > +y[i]; return false; }

/** Fragt Docker Hub, welche Version "latest" ist. Die Angaben stehen als Anmerkungen am Image, heruntergeladen wird es nicht. */
export async function latest(auth = 'https://auth.docker.io', hub = 'https://registry-1.docker.io'): Promise<News | null> {
  const get = async (u: string, headers: Record<string, string> = {}) => { let r: Response; try { r = await fetch(u, { headers, signal: AbortSignal.timeout(15_000) }); } catch { throw new Error('Docker Hub cannot be reached.'); } if (!r.ok) throw new Error(r.status === 429 ? 'Docker Hub allows no more requests right now.' : `Docker Hub reports an error (HTTP ${r.status}).`); try { return (await r.json()) as any; } catch { throw new Error('Docker Hub sent an answer that cannot be read.'); } };
  const { token } = await get(`${auth}/token?service=registry.docker.io&scope=repository:${IMAGE}:pull`), a = (await get(`${hub}/v2/${IMAGE}/manifests/latest`, { authorization: 'Bearer ' + token, accept: 'application/vnd.oci.image.index.v1+json' })).annotations || {};
  const version = clip(a['org.opencontainers.image.version'], 20); if (!SEMVER.test(version)) return null;
  return { version, name: clip(a['de.homefleet.name'], 40), notes: clip(a['de.homefleet.notes'], 1200).split(' | ').map((x) => x.trim()).filter(Boolean).slice(0, 5) };
}

/** Sucht zweimal am Tag nach einer neuen Version, aber nur im Kanal "latest". */
export function createUpdates(store: Store, version: string, channel: string, o: { auth?: string; hub?: string; first?: number } = {}) {
  let found: News | null = null, at = 0, error = '', busy: Promise<void> | null = null, stopped = false; const able = channel === 'latest', on = () => able && JSON.parse(store.get('updates') || '{}').on !== false;
  const check = () => (busy ||= (async () => { try { const n = await latest(o.auth, o.hub); if (!stopped) { found = n; error = ''; } } catch (e: any) { error = e.message; } at = Date.now(); busy = null; })());
  const auto = () => { if (on()) void check(); }, first = setTimeout(auto, o.first ?? 20_000), timer = setInterval(auto, 12 * H); first.unref(); timer.unref();
  const news = () => (on() && found && newer(found.version, version) ? found : undefined);
  return {
    news, info: () => ({ version, name: nameOf(version), channel, on: on(), at, error, news: news() }),
    async set(v: boolean) { store.set('updates', JSON.stringify({ on: v })); if (v && able) await check(); },
    /** Von Hand, höchstens einmal in der halben Minute */
    async now() { if (on() && Date.now() - at > 30_000) await check(); },
    stop() { stopped = true; clearTimeout(first); clearInterval(timer); },
  };
}

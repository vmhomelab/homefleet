import { call } from '../http.ts';
import type { Conn, Plugin } from '../types.ts';
import { cloudflare } from './cloudflare.ts';
import { beszel, docker, patchhaven, proxmox } from './hosts.ts';
import { homeassistant, jellyfin, npm, nut, pbs, plex, synology, tailscale, traefik, truenas, wireguard } from './more.ts';
import { adguard, kuma, netdata, pihole, printbuddy, prtg, unifi, zabbix } from './services.ts';

// Neue Dienste kommen hier dazu: Plugin schreiben, in die Liste eintragen, fertig.
const model = [{ key: 'model', label: 'Model', placeholder: 'empty = first available' }];
export const aiKey = (c: Conn): Record<string, string> => (c.secret ? { authorization: 'Bearer ' + c.secret } : {});
const ollama: Plugin = { type: 'ollama', name: 'Ollama', group: 'ki', example: 'http://192.168.1.12:11434', secret: 'Key', secretOptional: true, opts: model, hint: 'Answers questions on the Assistant page. The model only gets to read the current state and cannot switch anything.', async poll(c) { const l = (await call(c, '/api/tags', { headers: aiKey(c) })).models.map((m: any) => m.name); if (!l.length) throw new Error('Ollama has not loaded a model yet.'); return { data: { models: l } }; } };
const openai: Plugin = { type: 'openai', name: 'Hermes Agent', group: 'ki', example: 'http://192.168.1.12:8642', secret: 'API_SERVER_KEY', secretOptional: true, opts: model, hint: 'Also works for other services with an OpenAI-compatible API. Note: Hermes is itself an agent with its own tools. You set what it may do in Hermes, not here.', async poll(c) { const l = (await call(c, '/v1/models', { headers: aiKey(c) })).data.map((m: any) => m.id); return { data: { models: l } }; } };
export const PLUGINS: Record<string, Plugin> = Object.fromEntries([docker, proxmox, beszel, truenas, synology, patchhaven, kuma, unifi, pihole, adguard, homeassistant, nut, pbs, traefik, npm, cloudflare, tailscale, wireguard, jellyfin, plex, printbuddy, prtg, zabbix, netdata, ollama, openai].map((p) => [p.type, p]));

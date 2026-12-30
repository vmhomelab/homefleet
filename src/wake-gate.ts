import { rmSync } from 'node:fs';
import { createRelay, RELAY } from './wake.ts';

// Läuft im Netz des Rechners und nimmt Aufträge nur über eine Datei entgegen, die sich beide Container teilen.
rmSync(RELAY, { force: true }); const server = createRelay();
server.listen(RELAY, () => console.log('Wake helper is ready')); for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => { server.close(); process.exit(0); });

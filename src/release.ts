import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

/** Jede Hauptversion fährt unter einem eigenen Namen. Eine neue bekommt hier ihren, sonst schlägt der Test fehl. */
export const NAMES: Record<number, string> = { 1: 'Maiden Voyage', 2: 'Flagship', 3: 'Iron Convoy', 4: 'Grand Armada', 5: 'Leviathan' };
/** Was die aktuelle Version bringt, höchstens fünf kurze Sätze. Steht bei allen, die noch eine ältere Version haben. */
export const NOTES = ['Patchhaven is now a harbour behind your fleet', 'Every pending update is a crate on the quay', 'A workshop boat visits the host while updates are being installed', 'A blue flag marks hosts that need a restart', 'Point at a flag to see what it means'];
export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const nameOf = (v: string) => NAMES[Number.parseInt(v, 10)] || '';

// Für den Bau des Images: gibt Version, Name und Neuerungen als Zeilen für GitHub aus.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`version=${VERSION}\nname=${nameOf(VERSION)}\nnotes=${NOTES.join(' | ')}`);

// Baut den geheimen Kalender: verschlüsselt inhalte/ nach app/k/<ID>/.
//
//   npm run inhalte
//
// inhalte/ liegt nur auf diesem Rechner (siehe .gitignore). Darin:
//   kalender.json   Kalender-Datei mit lokalen Pfaden, z. B. "src": "bilder/06.jpeg"
//   bilder/, musik/ die Medien
//   geheimnis.json  Kalender-ID und Schlüssel, entsteht beim ersten Lauf.
//                   Gut aufheben: Ohne ihn lässt sich der Kalender nicht mehr ändern,
//                   ohne allen einen neuen Link zu schicken.
//
// Ins Repository kommen nur die verschlüsselten Dateien in app/k/<ID>/.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encrypt, newId, newKey } from './lib/vault.mjs';
import { normalizeConfig } from '../app/js/config.js';

const ROOT = new URL('../', import.meta.url);
const SOURCE = new URL('inhalte/', ROOT);
const SECRET_FILE = new URL('geheimnis.json', SOURCE);
const APP_URL = process.env.APP_URL || 'https://mxlnk.github.io/adventskalender/';
const THUMB_SIZE = 420;

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
};

const source = JSON.parse(await readFile(new URL('kalender.json', SOURCE), 'utf8'));
const secret = await loadSecret();
const outDir = new URL(`app/k/${secret.id}/`, ROOT);
await mkdir(outDir, { recursive: true });

const written = new Set();
const tmp = await mkdtemp(join(tmpdir(), 'adventskalender-'));
const doors = [];
try {
  for (const door of source.doors ?? []) doors.push(await buildDoor(door));
} finally {
  await rm(tmp, { recursive: true, force: true });
}

const config = {
  version: source.version ?? null,
  title: source.title ?? null,
  year: source.year ?? null,
  doors,
};
// Mit denselben Regeln prüfen wie die App, bevor etwas verschlüsselt wird.
normalizeConfig(config, `https://beispiel.invalid/k/${secret.id}/kalender.bin`);

const encryptedConfig = encrypt(secret.key, Buffer.from(JSON.stringify(config)));
await writeFile(new URL('kalender.bin', outDir), encryptedConfig.data);
written.add('kalender.bin');

// Alte Dateien entfernen, die keine Tür mehr braucht.
for (const name of await readdir(outDir)) {
  if (!written.has(name)) await rm(new URL(name, outDir));
}

console.log(`${doors.length} Türchen verschlüsselt nach app/k/${secret.id}/ (${written.size} Dateien).`);
console.log('\nGeheimer Link (nur privat verschicken):');
console.log(`  ${new URL(`#c=${secret.id}&k=${secret.key}`, APP_URL).href}`);
console.log('Lokal testen (npm run serve):');
console.log(`  http://localhost:8080/app/#c=${secret.id}&k=${secret.key}`);

// ------------------------------------------------------------ Helfer

async function loadSecret() {
  if (existsSync(SECRET_FILE)) return JSON.parse(await readFile(SECRET_FILE, 'utf8'));
  const created = { id: newId(), key: newKey() };
  await writeFile(SECRET_FILE, `${JSON.stringify(created, null, 2)}\n`);
  console.log('Neuer Schlüssel in inhalte/geheimnis.json. Diese Datei gut aufheben.');
  return created;
}

async function buildDoor(door) {
  const out = { day: door.day };
  for (const field of ['title', 'text', 'audioCredit']) if (door[field]) out[field] = door[field];

  const media = await addFile(door.src, `Tag ${door.day}: "src"`);
  out.src = media.src;
  if (media.mime) out.mime = media.mime;
  out.type = door.type ?? (media.mime?.startsWith('video/') ? 'video' : 'image');

  if (door.thumb) {
    out.thumb = (await addFile(door.thumb, `Tag ${door.day}: "thumb"`)).src;
  } else if (out.type === 'image' && isLocal(door.src)) {
    const thumb = await makeThumb(door.src);
    if (thumb) out.thumb = thumb;
  }

  if (door.audio) {
    const audio = await addFile(door.audio, `Tag ${door.day}: "audio"`);
    out.audio = audio.src;
    if (audio.mime) out.audioMime = audio.mime;
  }
  return out;
}

/** Verschlüsselt eine lokale Datei. Adressen mit https:// bleiben, wie sie sind. */
async function addFile(path, label) {
  if (!path) throw new Error(`${label} fehlt.`);
  if (!isLocal(path)) return { src: path, mime: null };
  const file = new URL(path, SOURCE);
  if (!existsSync(file)) throw new Error(`${label}: Datei inhalte/${path} nicht gefunden.`);
  const mime = MIME[extname(path).toLowerCase()];
  if (!mime) throw new Error(`${label}: Dateityp ${extname(path)} wird nicht unterstützt.`);
  return { src: await store(await readFile(file)), mime };
}

async function store(bytes) {
  const { name, data } = encrypt(secret.key, bytes);
  await writeFile(new URL(name, outDir), data);
  written.add(name);
  return name;
}

// Kleines Vorschaubild für das geöffnete Fenster, mit sips (macOS).
async function makeThumb(path) {
  const target = join(tmp, `thumb-${written.size}.jpg`);
  const result = spawnSync('sips', [
    '-Z', String(THUMB_SIZE), '-s', 'format', 'jpeg', '-s', 'formatOptions', '70',
    fileURLToPath(new URL(path, SOURCE)), '--out', target,
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.log(`Hinweis: Kein Vorschaubild für ${path} (sips nicht verfügbar).`);
    return null;
  }
  return store(await readFile(target));
}

function isLocal(path) {
  return !/^https?:\/\//i.test(path);
}

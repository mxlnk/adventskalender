// Bereitet app/ fürs Deployment vor:
// - schreibt den öffentlichen Push-Schlüssel und die Build-Kennung nach app/env.js
// - stempelt die Build-Kennung in den Service Worker, damit Browser die neue
//   Version erkennen und den alten Cache wegräumen
import { readFile, writeFile } from 'node:fs/promises';

const build = (process.env.BUILD_ID || 'local').slice(0, 12);
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';

const envFile = new URL('../app/env.js', import.meta.url);
await writeFile(envFile, `window.APP_ENV = ${JSON.stringify({ vapidPublicKey, build })};\n`);

const swFile = new URL('../app/sw.js', import.meta.url);
const sw = await readFile(swFile, 'utf8');
if (!sw.includes('__BUILD__')) throw new Error('Platzhalter __BUILD__ fehlt in app/sw.js');
await writeFile(swFile, sw.replace('__BUILD__', build));

console.log(`Build ${build}, Push ${vapidPublicKey ? 'eingerichtet' : 'nicht eingerichtet'}`);

// Liefert abspielbare Adressen für Bilder, Videos und Musik.
//
// Unverschlüsselte Kalender verweisen direkt auf ihre Dateien. Bei einem
// geheimen Kalender lädt das Modul die Datei, entschlüsselt sie und gibt eine
// blob:-Adresse zurück. Ergebnisse bleiben im Speicher, damit jedes Türchen nur
// einmal entschlüsselt wird.
import { importKey, decryptBytes } from './crypto.js';

let keyText = null;
let keyPromise = null;
const pending = new Map(); // src -> Promise<url>
const ready = new Map(); // src -> url

export function setKey(key) {
  if (key === keyText) return;
  for (const url of ready.values()) URL.revokeObjectURL(url);
  pending.clear();
  ready.clear();
  keyText = key ?? null;
  keyPromise = keyText ? importKey(keyText) : null;
}

/** Sofort verfügbare Adresse oder null, wenn die Datei erst entschlüsselt werden muss. */
export function peek(src) {
  if (!src) return null;
  if (!keyText) return src;
  return ready.get(src) ?? null;
}

export function resolve(src, mime) {
  if (!src) return Promise.resolve(null);
  if (!keyText) return Promise.resolve(src);
  if (!pending.has(src)) {
    const job = (async () => {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`Datei nicht gefunden (${response.status}).`);
      const plain = await decryptBytes(await keyPromise, await response.arrayBuffer());
      const url = URL.createObjectURL(new Blob([plain], { type: mime || '' }));
      ready.set(src, url);
      return url;
    })();
    // Fehlgeschlagene Versuche vergessen, damit der nächste neu lädt.
    job.catch(() => pending.delete(src));
    pending.set(src, job);
  }
  return pending.get(src);
}

/** Lädt Dateien im Hintergrund vor, Fehler zeigen sich erst beim Öffnen. */
export function prefetch(items) {
  for (const { src, mime } of items) {
    if (src) resolve(src, mime).catch(() => {});
  }
}

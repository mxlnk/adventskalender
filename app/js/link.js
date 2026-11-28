// Geheime Links: https://…/adventskalender/#c=<Kalender-ID>&k=<Schlüssel>
//
// Die ID wählt den Ordner app/k/<ID>/, der Schlüssel entschlüsselt ihn. Beides
// steht nur im #-Teil, den Browser nicht an den Server senden. Ohne DOM-Zugriff,
// damit die Tests das Modul laden können.

const ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Liefert { url, key } für einen geheimen Link, sonst null. */
export function parseSecretLink(text, base) {
  let url;
  try {
    url = new URL(String(text).trim(), base);
  } catch {
    return null;
  }
  const params = new URLSearchParams(url.hash.slice(1));
  const id = params.get('c');
  const key = params.get('k');
  if (!id || !key || !ID_PATTERN.test(id) || !KEY_PATTERN.test(key)) return null;
  const appBase = new URL('./', url);
  return { url: new URL(`k/${id}/kalender.bin`, appBase).href, key };
}

/** Baut aus einer gespeicherten Quelle wieder einen Link zum Weitergeben. */
export function shareLink(source, appBase) {
  if (source?.kind !== 'url') return null;
  if (source.key) {
    const match = /\/k\/([A-Za-z0-9_-]+)\/kalender\.bin$/.exec(new URL(source.url).pathname);
    return match ? new URL(`#c=${match[1]}&k=${source.key}`, appBase).href : null;
  }
  return new URL(`?config=${encodeURIComponent(source.url)}`, appBase).href;
}

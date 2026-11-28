// Entschlüsselt die Inhalte eines geheimen Kalenders.
//
// Bilder, Musik und Kalender-Datei liegen verschlüsselt im öffentlichen
// Repository und auf GitHub Pages. Den Schlüssel kennt nur, wer den geheimen
// Link hat: Er steht im #-Teil der Adresse, den der Browser nie an den Server
// schickt. Verschlüsselt wird mit scripts/lib/vault.mjs.
//
// Dateiformat: 12 Byte IV, danach der AES-256-GCM-Chiffretext samt 16 Byte Tag.

const IV_BYTES = 12;
const TAG_BYTES = 16;

export async function importKey(base64url) {
  const raw = base64UrlToBytes(base64url);
  if (raw.length !== 32) throw new Error('Der Schlüssel im Link ist unvollständig.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
}

export async function decryptBytes(key, buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error('Die Datei ist beschädigt.');
  try {
    return await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES) },
      key,
      bytes.slice(IV_BYTES),
    );
  } catch {
    // GCM prüft die Echtheit mit: falscher Schlüssel und kaputte Datei sehen gleich aus.
    throw new Error('Der Schlüssel passt nicht zu diesem Kalender.');
  }
}

export function base64UrlToBytes(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

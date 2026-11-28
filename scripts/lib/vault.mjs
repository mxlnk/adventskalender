// Verschlüsselung für geheime Kalender (Gegenstück: app/js/crypto.js).
//
// AES-256-GCM mit einem IV, der aus dem Inhalt abgeleitet ist (HMAC). Gleicher
// Inhalt ergibt dadurch dieselbe Datei: Ein erneuter Build ändert im Git nur,
// was sich wirklich geändert hat. Ein IV wiederholt sich nur bei identischem
// Inhalt, und dann ist auch der Chiffretext identisch, also ohne Schaden.
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

export function newKey() {
  return randomBytes(32).toString('base64url');
}

export function newId() {
  return randomBytes(9).toString('base64url');
}

/** Verschlüsselt `plaintext` und liefert den Dateinamen und die Bytes (IV + Chiffretext + Tag). */
export function encrypt(keyText, plaintext) {
  const key = Buffer.from(keyText, 'base64url');
  if (key.length !== 32) throw new Error('Der Schlüssel muss 32 Byte lang sein.');
  const ivKey = createHash('sha256').update('adventskalender-iv').update(key).digest();
  const mac = createHmac('sha256', ivKey).update(plaintext).digest();
  const iv = mac.subarray(0, 12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    name: `${mac.subarray(12, 24).toString('hex')}.bin`,
    data: Buffer.concat([iv, body, cipher.getAuthTag()]),
  };
}

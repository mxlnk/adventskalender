import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, newId, newKey } from '../scripts/lib/vault.mjs';
import { importKey, decryptBytes } from '../app/js/crypto.js';
import { parseSecretLink, shareLink } from '../app/js/link.js';

test('was das Build-Skript verschlüsselt, entschlüsselt die App', async () => {
  const keyText = newKey();
  const plain = Buffer.from('Frohe Weihnachten, Oma!');
  const { name, data } = encrypt(keyText, plain);
  assert.match(name, /^[0-9a-f]{24}\.bin$/);
  const decrypted = await decryptBytes(await importKey(keyText), data);
  assert.equal(Buffer.from(decrypted).toString(), plain.toString());
});

test('gleicher Inhalt ergibt dieselbe Datei, anderer Inhalt eine andere', () => {
  const keyText = newKey();
  const a = encrypt(keyText, Buffer.from('Bild A'));
  assert.deepEqual(encrypt(keyText, Buffer.from('Bild A')), a);
  assert.notEqual(encrypt(keyText, Buffer.from('Bild B')).name, a.name);
});

test('mit falschem Schlüssel gibt es eine verständliche Meldung', async () => {
  const { data } = encrypt(newKey(), Buffer.from('geheim'));
  await assert.rejects(decryptBytes(await importKey(newKey()), data), /Schlüssel passt nicht/);
});

test('geheime Links werden erkannt und wieder zusammengesetzt', () => {
  const id = newId();
  const key = newKey();
  const link = `https://mxlnk.github.io/adventskalender/#c=${id}&k=${key}`;
  const parsed = parseSecretLink(link);
  assert.deepEqual(parsed, {
    url: `https://mxlnk.github.io/adventskalender/k/${id}/kalender.bin`,
    key,
  });
  assert.equal(shareLink({ kind: 'url', ...parsed }, 'https://mxlnk.github.io/adventskalender/'), link);

  assert.equal(parseSecretLink('https://mxlnk.github.io/adventskalender/'), null);
  assert.equal(parseSecretLink(`https://x.de/#c=${id}&k=zu-kurz`), null);
  assert.equal(parseSecretLink(`https://x.de/#c=../../etc&k=${key}`), null);
  assert.equal(parseSecretLink('kein Link'), null);
});

test('Links für unverschlüsselte Kalender nutzen ?config=', () => {
  const link = shareLink({ kind: 'url', url: 'https://bucket.s3.amazonaws.com/k.json', key: null }, 'https://mxlnk.github.io/adventskalender/');
  assert.equal(link, 'https://mxlnk.github.io/adventskalender/?config=https%3A%2F%2Fbucket.s3.amazonaws.com%2Fk.json');
  assert.equal(shareLink({ kind: 'file', name: 'k.json' }, 'https://x/'), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseConfig, isNewer, compareVersions, ConfigError,
} from '../app/js/config.js';

const minimal = (doors, extra = {}) => JSON.stringify({ doors, ...extra });

test('liest eine gültige Konfiguration und erkennt Videos an der Endung', () => {
  const cfg = parseConfig(minimal([
    { day: 1, src: 'https://example.com/a.jpg', title: ' Hallo ' },
    { day: 2, src: 'https://example.com/b.MP4?x=1' },
  ], { version: 3, year: 2026 }));
  assert.equal(cfg.version, 3);
  assert.equal(cfg.year, 2026);
  assert.equal(cfg.doors[1].type, 'image');
  assert.equal(cfg.doors[1].title, 'Hallo');
  assert.equal(cfg.doors[2].type, 'video');
});

test('löst relative Adressen gegen die Herkunft oder updateUrl auf', () => {
  const fromUrl = parseConfig(minimal([{ day: 1, src: 'bilder/1.jpg' }]), 'https://bucket.s3.amazonaws.com/advent/kalender.json');
  assert.equal(fromUrl.doors[1].src, 'https://bucket.s3.amazonaws.com/advent/bilder/1.jpg');

  const fromFile = parseConfig(minimal([{ day: 1, src: 'bilder/1.jpg', thumb: 'klein/1.jpg' }], {
    updateUrl: 'https://cdn.example.com/k/kalender.json',
  }));
  assert.equal(fromFile.doors[1].src, 'https://cdn.example.com/k/bilder/1.jpg');
  assert.equal(fromFile.doors[1].thumb, 'https://cdn.example.com/k/klein/1.jpg');
});

test('lehnt fehlerhafte Konfigurationen mit verständlicher Meldung ab', () => {
  const cases = [
    ['{kaputt', /kein gültiges JSON/],
    ['[]', /JSON-Objekt/],
    ['{}', /"doors" fehlt/],
    [minimal([{ day: 0, src: 'https://x/y.jpg' }]), /1 bis 24/],
    [minimal([{ day: 3 }]), /Tag 3: "src" fehlt/],
    [minimal([{ day: 3, src: 'relativ.jpg' }]), /vollständige Adresse/],
    [minimal([{ day: 3, src: 'ftp://x/y.jpg' }]), /https:\/\//],
    [minimal([{ day: 3, src: 'https://x/y.jpg', type: 'audio' }]), /"image" oder "video"/],
    [minimal([{ day: 4, src: 'https://x/a.jpg' }, { day: 4, src: 'https://x/b.jpg' }]), /doppelt/],
    [minimal([], { year: 'nächstes' }), /Jahreszahl/],
  ];
  for (const [text, message] of cases) {
    assert.throws(() => parseConfig(text), (error) => error instanceof ConfigError && message.test(error.message), text);
  }
});

test('vergleicht Versionen numerisch und als Text', () => {
  assert.equal(compareVersions(2, 10), -1);
  assert.equal(compareVersions('v10', 'v9'), 1);
  assert.equal(compareVersions('2026-12-03', '2026-12-01'), 1);
  assert.equal(compareVersions('1.10', '1.9'), 1);
  assert.equal(compareVersions(3, '3'), 0);
});

test('isNewer: höhere Version gewinnt, niedrigere nie, sonst entscheidet der Inhalt', () => {
  const base = parseConfig(minimal([{ day: 1, src: 'https://x/1.jpg' }], { version: 2 }));
  const sameVersionChanged = parseConfig(minimal([{ day: 1, src: 'https://x/neu.jpg' }], { version: 2 }));
  const higher = parseConfig(minimal([{ day: 1, src: 'https://x/1.jpg' }], { version: 3 }));
  const lowerChanged = parseConfig(minimal([{ day: 1, src: 'https://x/neu.jpg' }], { version: 1 }));
  const unversionedChanged = parseConfig(minimal([{ day: 1, src: 'https://x/neu.jpg' }]));

  assert.equal(isNewer(base, null), true);
  assert.equal(isNewer(base, base), false);
  assert.equal(isNewer(higher, base), true);
  assert.equal(isNewer(lowerChanged, base), false);
  assert.equal(isNewer(sameVersionChanged, base), true);
  assert.equal(isNewer(unversionedChanged, base), true);
});

test('die Beispiel-Konfiguration ist gültig und vollständig', async () => {
  const text = await readFile(new URL('../examples/kalender.json', import.meta.url), 'utf8');
  const cfg = parseConfig(text);
  assert.equal(Object.keys(cfg.doors).length, 24);
});

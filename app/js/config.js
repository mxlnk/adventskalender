// Kalender-Konfiguration einlesen, prüfen und Versionen vergleichen.
// Das Modul greift nicht auf DOM oder Browser-Speicher zu, damit die Tests es
// direkt in Node laden können.

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|webm)$/i;

/**
 * Liest den Text einer Konfigurationsdatei ein.
 * `baseUrl` ist die Adresse, von der die Datei kam. Relative Medien-Adressen
 * ("bilder/01.jpg") werden dagegen aufgelöst, damit Konfiguration und Medien im
 * selben S3-Ordner liegen können.
 */
export function parseConfig(text, baseUrl = null) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    throw new ConfigError('Die Datei ist kein gültiges JSON.');
  }
  return normalizeConfig(data, baseUrl);
}

export function normalizeConfig(data, baseUrl = null) {
  if (!isPlainObject(data)) {
    throw new ConfigError('Die Konfiguration muss ein JSON-Objekt sein.');
  }
  const updateUrl = resolveUrl(data.updateUrl, null, '"updateUrl"', false);
  // Eine per Datei geteilte Konfiguration hat keine eigene Adresse. Dann gilt
  // updateUrl als Bezugspunkt, denn dort liegt die Datei später auch.
  const base = baseUrl || updateUrl;

  if (!Array.isArray(data.doors)) {
    throw new ConfigError('Die Liste "doors" fehlt.');
  }
  const doors = {};
  data.doors.forEach((entry, index) => {
    const door = normalizeDoor(entry, index, base);
    if (doors[door.day]) {
      throw new ConfigError(`Tag ${door.day} kommt in "doors" doppelt vor.`);
    }
    doors[door.day] = door;
  });

  return {
    version: normalizeVersion(data.version),
    title: optionalString(data.title, '"title"'),
    year: normalizeYear(data.year),
    updateUrl,
    doors,
  };
}

function normalizeDoor(entry, index, base) {
  const where = `Eintrag ${index + 1} in "doors"`;
  if (!isPlainObject(entry)) throw new ConfigError(`${where} ist kein Objekt.`);

  const day = Number(entry.day);
  if (!Number.isInteger(day) || day < 1 || day > 24) {
    throw new ConfigError(`${where}: "day" muss eine ganze Zahl von 1 bis 24 sein.`);
  }
  const label = `Tag ${day}`;
  const src = resolveUrl(entry.src, base, `${label}: "src"`, true);
  const mime = optionalString(entry.mime, `${label}: "mime"`);
  const type = entry.type ?? guessType(src, mime);
  if (type !== 'image' && type !== 'video') {
    throw new ConfigError(`${label}: "type" muss "image" oder "video" sein.`);
  }
  return {
    day,
    type,
    src,
    mime,
    thumb: resolveUrl(entry.thumb, base, `${label}: "thumb"`, false),
    title: optionalString(entry.title, `${label}: "title"`),
    text: optionalString(entry.text, `${label}: "text"`),
    // Hintergrundmusik zu einem Bild
    audio: resolveUrl(entry.audio, base, `${label}: "audio"`, false),
    audioMime: optionalString(entry.audioMime, `${label}: "audioMime"`),
    audioCredit: optionalString(entry.audioCredit, `${label}: "audioCredit"`),
  };
}

function guessType(src, mime) {
  if (mime) return mime.startsWith('video/') ? 'video' : 'image';
  return VIDEO_EXTENSIONS.test(new URL(src).pathname) ? 'video' : 'image';
}

function resolveUrl(value, base, label, required) {
  if (value == null || value === '') {
    if (required) throw new ConfigError(`${label} fehlt.`);
    return null;
  }
  if (typeof value !== 'string') throw new ConfigError(`${label} muss eine Adresse sein.`);
  let url;
  try {
    url = base ? new URL(value.trim(), base) : new URL(value.trim());
  } catch {
    throw new ConfigError(
      base
        ? `${label} ist keine gültige Adresse.`
        : `${label} braucht eine vollständige Adresse mit https://.`,
    );
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConfigError(`${label} muss mit https:// beginnen.`);
  }
  return url.href;
}

function normalizeVersion(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return value.trim();
  throw new ConfigError('"version" muss eine Zahl oder ein Text sein.');
}

function normalizeYear(value) {
  if (value == null || value === '') return null;
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new ConfigError('"year" muss eine Jahreszahl sein, zum Beispiel 2026.');
  }
  return year;
}

function optionalString(value, label) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new ConfigError(`${label} muss ein Text sein.`);
  return value.trim() || null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Vergleicht zwei Versionsangaben. Zahlen numerisch, Texte mit natürlicher Sortierung ("v10" > "v9"). */
export function compareVersions(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.sign(a - b);
  return Math.sign(String(a).localeCompare(String(b), 'en', { numeric: true }));
}

/**
 * Entscheidet, ob `candidate` die aktuelle Konfiguration ersetzen soll.
 * Eine höhere Version gewinnt, eine niedrigere nie. Bei gleicher oder fehlender
 * Version zählt der Inhalt: So kommen Änderungen auch dann an, wenn jemand das
 * Hochzählen der Version vergessen hat.
 */
export function isNewer(candidate, current) {
  if (!current) return true;
  if (candidate.version != null && current.version != null) {
    const cmp = compareVersions(candidate.version, current.version);
    if (cmp !== 0) return cmp > 0;
  }
  return configHash(candidate) !== configHash(current);
}

export function configHash(config) {
  return cyrb53(JSON.stringify(config)).toString(36);
}

// Kleiner, schneller String-Hash (cyrb53). Kryptografische Sicherheit ist hier
// nicht nötig, er erkennt nur geänderte Inhalte.
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

// Datumslogik und Anordnung der Fenster. Ohne DOM-Zugriffe, damit testbar.
//
// Alle Berechnungen nutzen die lokale Zeit des Geräts: Türchen 5 geht am
// 5. Dezember um Mitternacht dort auf, wo das Telefon gerade ist.

export const DAYS = 24;

export function calendarYear(config, now) {
  return config?.year ?? now.getFullYear();
}

export function unlockDate(day, year) {
  return new Date(year, 11, day);
}

export function isUnlocked(day, now, year) {
  return now.getTime() >= unlockDate(day, year).getTime();
}

/** Wie oft noch schlafen, bis `day` aufgeht. 0, wenn das Türchen schon offen ist. */
export function sleepsUntil(day, now, year) {
  // Über UTC-Tageszahlen rechnen, damit die Zeitumstellung nichts verschiebt.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const target = Date.UTC(year, 11, day);
  return Math.max(0, Math.round((target - today) / 86_400_000));
}

/** Das höchste bereits geöffnete Türchen (0 vor dem 1. Dezember, 24 ab Heiligabend). */
export function latestDay(now, year) {
  if (!isUnlocked(1, now, year)) return 0;
  if (now.getFullYear() > year) return DAYS;
  return Math.min(now.getDate(), DAYS);
}

/**
 * Reihenfolge der Tage 1–23 auf der Fassade. Tür 24 ist immer die Haustür.
 * Gemischt wie bei einem gedruckten Kalender, aber pro Jahr stabil, damit die
 * Fenster nicht bei jedem Start woanders sitzen.
 */
export function windowOrder(seed) {
  const days = Array.from({ length: DAYS - 1 }, (_, i) => i + 1);
  const random = mulberry32(seed);
  for (let i = days.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [days[i], days[j]] = [days[j], days[i]];
  }
  return days;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Liest "2026-12-05" als lokales Datum (mittags, damit Zeitzonen nichts verschieben). */
export function parsePreviewDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, 12);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** Vorschau-Wert für einen Dezembertag, im Format von ?datum=, z. B. "2026-12-05". */
export function previewValue(year, day) {
  return `${year}-12-${String(day).padStart(2, '0')}`;
}

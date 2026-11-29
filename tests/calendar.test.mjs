import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isUnlocked, sleepsUntil, latestDay, windowOrder, parsePreviewDate, calendarYear, previewValue,
} from '../app/js/calendar.js';

test('previewValue ergibt ein Datum, das parsePreviewDate versteht', () => {
  assert.equal(previewValue(2026, 5), '2026-12-05');
  assert.equal(previewValue(2026, 24), '2026-12-24');
  assert.equal(parsePreviewDate(previewValue(2026, 1)).getDate(), 1);
});

const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

test('ein Türchen geht um Mitternacht Ortszeit auf', () => {
  assert.equal(isUnlocked(5, at(2026, 12, 4, 23, 59), 2026), false);
  assert.equal(isUnlocked(5, at(2026, 12, 5, 0, 0), 2026), true);
  assert.equal(isUnlocked(1, at(2027, 1, 2), 2026), true);
  assert.equal(isUnlocked(1, at(2026, 11, 30, 23, 59), 2026), false);
});

test('zählt die Nächte bis zum Türchen', () => {
  assert.equal(sleepsUntil(1, at(2026, 11, 28, 9), 2026), 3);
  assert.equal(sleepsUntil(1, at(2026, 11, 30, 23), 2026), 1);
  assert.equal(sleepsUntil(24, at(2026, 12, 1, 8), 2026), 23);
  assert.equal(sleepsUntil(3, at(2026, 12, 5), 2026), 0);
});

test('latestDay liefert das neueste offene Türchen', () => {
  assert.equal(latestDay(at(2026, 11, 28), 2026), 0);
  assert.equal(latestDay(at(2026, 12, 1, 0, 1), 2026), 1);
  assert.equal(latestDay(at(2026, 12, 13), 2026), 13);
  assert.equal(latestDay(at(2026, 12, 31), 2026), 24);
  assert.equal(latestDay(at(2027, 2, 1), 2026), 24);
});

test('calendarYear nimmt das Jahr aus der Konfiguration, sonst das aktuelle', () => {
  assert.equal(calendarYear({ year: 2030 }, at(2026, 12, 1)), 2030);
  assert.equal(calendarYear({ year: null }, at(2026, 12, 1)), 2026);
  assert.equal(calendarYear(null, at(2026, 12, 1)), 2026);
});

test('windowOrder mischt 1–23 stabil pro Jahr', () => {
  const order = windowOrder(2026);
  assert.equal(order.length, 23);
  assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: 23 }, (_, i) => i + 1));
  assert.deepEqual(windowOrder(2026), order);
  assert.notDeepEqual(windowOrder(2027), order);
});

test('parsePreviewDate akzeptiert nur echte Kalendertage', () => {
  assert.equal(parsePreviewDate('2026-12-05').getDate(), 5);
  assert.equal(parsePreviewDate('2026-02-30'), null);
  assert.equal(parsePreviewDate('5.12.2026'), null);
  assert.equal(parsePreviewDate(null), null);
});

import { parseConfig, isNewer, compareVersions, configHash, ConfigError } from './config.js';
import {
  DAYS, calendarYear, isUnlocked, sleepsUntil, latestDay, windowOrder, parsePreviewDate, previewValue,
} from './calendar.js';
import { importKey, decryptBytes } from './crypto.js';
import { parseSecretLink, shareLink } from './link.js';
import * as media from './media.js';
import * as store from './storage.js';
import * as push from './push.js';

const env = window.APP_ENV ?? {};
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const UPDATE_INTERVAL = 30 * 60 * 1000;
const MAX_CONFIG_BYTES = 1024 * 1024;
const APP_BASE = new URL('./', location.href).href;
const INSTALL_HINT_KEY = 'ak.install-hint-dismissed';

const $ = (selector) => document.querySelector(selector);

const state = {
  record: store.loadConfigRecord(), // { config, hash, loadedAt, checkedAt }
  source: store.loadSource(), // { kind, url | name, key?, at }
  previewDate: null,
  opened: new Set(),
  houseYear: null,
  checking: null,
  installPrompt: null,
  viewerDay: null,
};

const config = () => state.record?.config ?? null;
const now = () => state.previewDate ?? new Date();
const year = () => calendarYear(config(), now());
const iosBrowser = () => push.isIOS() && !push.isStandalone();

// ---------------------------------------------------------------- Start
// init() läuft am Dateiende, wenn alle Konstanten des Moduls existieren.

function init() {
  const params = new URLSearchParams(location.search);
  applyPreviewParam(params);
  state.opened = store.loadOpened(year(), Boolean(state.previewDate));
  media.setKey(state.source?.key ?? null);

  buildHouse();
  render();
  bindEvents();
  registerServiceWorker();

  const secret = parseSecretLink(location.href, location.href);
  const configParam = params.get('config');
  const focusDay = Number(params.get('tuerchen')) || null;
  cleanUrl(params);

  if (secret) {
    openDeepLink(location.hash, secret);
  } else if (configParam) {
    openDeepLink(configParam, { url: new URL(configParam, location.href).href, key: null });
  } else {
    checkForUpdates({ silent: true });
  }
  if (focusDay) highlightWindow(focusDay);

  // Ein neuer geheimer Link in der Adresszeile ändert nur den #-Teil, ohne neu zu laden.
  window.addEventListener('hashchange', () => {
    const link = parseSecretLink(location.href, location.href);
    if (link) openDeepLink(location.hash, link);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    render();
    checkForUpdates({ silent: true });
  });
  // Rendert neu, falls die App über Mitternacht offen bleibt.
  setInterval(render, 60 * 1000);
  setInterval(() => checkForUpdates({ silent: true }), UPDATE_INTERVAL);
}

function openDeepLink(marker, target) {
  if (marker === store.loadDeepLink()) {
    checkForUpdates({ silent: true });
    return;
  }
  // Erst nach Erfolg merken: Scheitert das Laden (etwa wegen CORS), soll
  // derselbe Link nach der Korrektur wieder greifen.
  loadFromUrl(target.url, target.key).then((ok) => {
    if (ok) store.saveDeepLink(marker);
  });
}

function applyPreviewParam(params) {
  if (params.has('datum')) {
    const value = params.get('datum');
    const valid = Boolean(parsePreviewDate(value));
    store.savePreview(valid ? value : null);
    // Wer einen Vorschau-Link hat, bekommt die Vorschau auch in den Einstellungen.
    if (valid) store.savePreviewTools(true);
  }
  const saved = store.loadPreview();
  state.previewDate = saved ? parsePreviewDate(saved) : null;
}

function cleanUrl(params) {
  // In Safari auf dem iPhone bleibt der Kalender-Link in der Adresse stehen:
  // Falls iOS beim Hinzufügen zum Home-Bildschirm die aktuelle Adresse
  // übernimmt, lädt die installierte App den Kalender dann von selbst.
  const keepLink = iosBrowser();
  const keep = new URLSearchParams();
  if (keepLink && params.has('config')) keep.set('config', params.get('config'));
  const query = keep.toString();
  const hash = keepLink && parseSecretLink(location.href, location.href) ? location.hash : '';
  const target = location.pathname + (query ? `?${query}` : '') + hash;
  if (target !== location.pathname + location.search + location.hash) {
    history.replaceState(null, '', target);
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').catch((error) => {
    console.warn('Service Worker nicht registriert', error);
  });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'open-day') highlightWindow(Number(event.data.day));
  });
}

// ---------------------------------------------------------------- Haus

function buildHouse() {
  const order = windowOrder(year());
  $('#gable-slot').replaceChildren(makeWindow(order[0]));
  $('#floors').replaceChildren(...order.slice(1, 21).map((day) => makeWindow(day)));
  $('#ground').replaceChildren(makeWindow(order[21]), makeWindow(DAYS, true), makeWindow(order[22]));
  state.houseYear = year();
}

function makeWindow(day, isDoor = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = isDoor ? 'win win--door' : 'win';
  button.dataset.day = String(day);
  button.innerHTML = `
    <span class="win__room"></span>
    <span class="win__shutter win__shutter--l" aria-hidden="true"><span class="win__num">${day}</span></span>
    <span class="win__shutter win__shutter--r" aria-hidden="true"><span class="win__num">${day}</span></span>`;
  return button;
}

function windows() {
  return document.querySelectorAll('.win');
}

// ---------------------------------------------------------------- Darstellung

function render() {
  if (state.houseYear !== year()) {
    state.opened = store.loadOpened(year(), Boolean(state.previewDate));
    buildHouse();
  }
  const cfg = config();
  const today = now();
  const latest = cfg ? latestDay(today, year()) : 0;

  for (const button of windows()) renderWindow(button, cfg, today, latest);

  const title = cfg?.title || 'Adventskalender';
  $('#title').textContent = title;
  document.title = title;
  $('#subtitle').textContent = subtitleText(cfg, today, latest);
  renderWelcome(cfg);

  const banner = $('#preview-banner');
  banner.hidden = !state.previewDate;
  if (state.previewDate) {
    $('#preview-text').textContent = `Vorschau für den ${formatDay(state.previewDate)}. Geöffnete Türchen werden nicht gespeichert.`;
  }
  updateBadge(cfg, latest);
  prefetchToday(cfg, latest);
}

function renderWindow(button, cfg, today, latest) {
  const day = Number(button.dataset.day);
  const door = cfg?.doors[day] ?? null;
  const unlocked = Boolean(cfg) && isUnlocked(day, today, year());
  const opened = unlocked && state.opened.has(day);

  button.classList.toggle('win--open', opened);
  button.classList.toggle('win--ready', unlocked && !opened);
  button.classList.toggle('win--today', unlocked && !opened && day === latest);
  renderRoom(button, opened ? door : null);

  let label = `Türchen ${day}`;
  if (!cfg) label += ', noch kein Inhalt geladen';
  else if (opened) label += door?.title ? `, offen: ${door.title}` : ', offen';
  else if (unlocked) label += ', kann geöffnet werden';
  else label += `, geht in ${sleepsUntil(day, today, year())} Tagen auf`;
  button.setAttribute('aria-label', label);
}

function renderRoom(button, door) {
  const room = button.querySelector('.win__room');
  const key = door ? `${door.type}|${door.thumb ?? door.src}` : '';
  if (room.dataset.key === key) return;
  room.dataset.key = key;
  room.replaceChildren();
  if (!door) return;

  const preview = door.thumb ?? (door.type === 'image' ? door.src : null);
  if (preview) {
    const img = document.createElement('img');
    img.className = 'win__photo';
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove(), { once: true });
    assignMedia(img, 'src', preview, door.thumb ? 'image/jpeg' : door.mime, () => img.remove());
    room.append(img);
  }
  if (door.type === 'video') {
    room.insertAdjacentHTML('beforeend',
      '<span class="win__play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>');
  }
}

/** Setzt eine Medien-Adresse, bei geheimen Kalendern nach dem Entschlüsseln. */
function assignMedia(element, property, src, mime, onError) {
  const ready = media.peek(src);
  if (ready) {
    element[property] = ready;
    return;
  }
  media.resolve(src, mime).then((url) => { element[property] = url; }, onError);
}

// Das heutige Türchen schon im Hintergrund entschlüsseln, damit Bild und Musik
// beim Tippen sofort da sind.
function prefetchToday(cfg, latest) {
  const door = cfg?.doors[latest];
  if (!door || state.opened.has(latest)) return;
  media.prefetch([
    { src: door.src, mime: door.mime },
    { src: door.audio, mime: door.audioMime },
  ]);
}

function subtitleText(cfg, today, latest) {
  if (!cfg) return 'Noch ist kein Kalender geladen.';
  if (latest === 0) {
    const sleeps = sleepsUntil(1, today, year());
    return sleeps === 1
      ? 'Noch 1× schlafen bis zum ersten Türchen.'
      : `Noch ${sleeps}× schlafen bis zum ersten Türchen.`;
  }
  if (!state.opened.has(latest) && cfg.doors[latest]) return `Heute ist Türchen ${latest} dran.`;
  if (latest < DAYS) return `Morgen geht es mit Türchen ${latest + 1} weiter.`;
  return 'Frohe Weihnachten!';
}

function updateBadge(cfg, latest) {
  if (!('setAppBadge' in navigator)) return;
  let waiting = 0;
  for (let day = 1; day <= latest; day++) {
    if (cfg?.doors[day] && !state.opened.has(day)) waiting++;
  }
  const call = waiting ? navigator.setAppBadge(waiting) : navigator.clearAppBadge();
  call.catch(() => {});
}

function highlightWindow(day) {
  const button = document.querySelector(`.win[data-day="${day}"]`);
  if (!button) return;
  button.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  button.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- Willkommen und Installation

const SHARE_GLYPH = '<span class="share-glyph" aria-label="Teilen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg></span>';

function renderWelcome(cfg) {
  const welcome = $('#welcome');
  let mode = null;
  if (!cfg) mode = 'empty';
  else if (iosBrowser() && !sessionStorage.getItem(INSTALL_HINT_KEY)) mode = 'install';
  welcome.hidden = !mode;
  if (!mode || welcome.dataset.mode === mode) return;
  welcome.dataset.mode = mode;

  const steps = $('#welcome-steps');
  const actions = [];
  if (mode === 'empty') {
    $('#welcome-title').textContent = 'Hier fehlt noch der Inhalt';
    $('#welcome-text').textContent = 'Kopiere den Link zum Kalender, den du bekommen hast, und füge ihn hier ein. Oder öffne die Kalender-Datei.';
    steps.innerHTML = iosBrowser()
      ? `<li>Am iPhone gehört der Kalender zuerst auf den Home-Bildschirm: Tippe in Safari auf ${SHARE_GLYPH} Teilen.</li>
         <li>Wähle „Zum Home-Bildschirm“.</li>
         <li>Öffne den Kalender über das neue Symbol und füge dort den Link ein.</li>`
      : '';
    actions.push(actionButton('Link einfügen', 'paste-link', true), actionButton('Datei öffnen', 'open-file'));
  } else {
    const link = shareLink(state.source, APP_BASE);
    $('#welcome-title').textContent = 'Auf den Home-Bildschirm legen';
    $('#welcome-text').textContent = 'Dann öffnet sich der Kalender wie eine App und kann dich jeden Morgen an das neue Türchen erinnern.';
    steps.innerHTML = `
      ${link ? '<li>Tippe unten auf „Link kopieren“.</li>' : ''}
      <li>Tippe in Safari auf ${SHARE_GLYPH} Teilen und dann auf „Zum Home-Bildschirm“.</li>
      <li>Öffne den Kalender über das neue Symbol.${link ? ' Ist er leer, tippe dort auf „Link einfügen“.' : ''}</li>`;
    if (link) actions.push(actionButton('Link kopieren', 'copy-link', true));
    actions.push(actionButton('Später', 'dismiss-install'));
  }
  steps.hidden = !steps.innerHTML.trim();
  $('#welcome-actions').replaceChildren(...actions);
}

function showWelcome() {
  const welcome = $('#welcome');
  welcome.hidden = false;
  welcome.scrollIntoView({ block: 'end', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
}

/** Versteht geheime Links, App-Links mit ?config= und direkte Adressen. */
function resolveInput(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  const secret = parseSecretLink(value, APP_BASE);
  if (secret) return secret;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const inner = url.searchParams.get('config');
    return { url: inner ? new URL(inner, url).href : url.href, key: null };
  } catch {
    return null;
  }
}

async function pasteLink() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // Kein Zugriff auf die Zwischenablage: Dann von Hand einfügen.
  }
  const target = resolveInput(text);
  if (!target) {
    openSettings({ showUrlForm: true });
    toast('In der Zwischenablage ist kein Kalender-Link. Füge ihn hier ins Feld ein.', { long: true });
    return;
  }
  await loadFromUrl(target.url, target.key);
}

async function copyLink() {
  const link = shareLink(state.source, APP_BASE);
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    toast('Der Link ist kopiert.');
  } catch {
    window.prompt('Link zum Kopieren:', link);
  }
}

// ---------------------------------------------------------------- Türchen öffnen

async function onWindowTap(button) {
  const cfg = config();
  if (!cfg) {
    showWelcome();
    return;
  }
  const day = Number(button.dataset.day);
  if (!isUnlocked(day, now(), year())) {
    nudge(button);
    const sleeps = sleepsUntil(day, now(), year());
    toast(sleeps === 1
      ? `Noch 1× schlafen, dann darfst du Türchen ${day} öffnen.`
      : `Noch ${sleeps}× schlafen, dann darfst du Türchen ${day} öffnen.`);
    return;
  }
  const door = cfg.doors[day];
  if (!door) {
    toast(`Türchen ${day} ist noch leer. Schau später noch einmal vorbei.`);
    return;
  }
  // Musik muss noch innerhalb des Tipps starten, sonst blockiert iOS sie.
  state.viewerDay = day;
  startMusic(door);
  if (!state.opened.has(day)) {
    state.opened.add(day);
    store.saveOpened(year(), Boolean(state.previewDate), state.opened);
    render();
    if (!reducedMotion.matches) await wait(950);
  }
  if (state.viewerDay === day) openViewer(door);
}

function nudge(button) {
  button.classList.remove('win--nope');
  void button.offsetWidth; // Animation neu starten
  button.classList.add('win--nope');
}

function openViewer(door) {
  const viewer = $('#viewer');
  const container = $('#viewer-media');
  container.replaceChildren();
  const fail = () => showMediaError(container, door.type === 'video' ? 'Das Video' : 'Das Bild');

  if (door.type === 'video') {
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.addEventListener('error', fail, { once: true });
    if (door.thumb) assignMedia(video, 'poster', door.thumb, 'image/jpeg', () => {});
    assignMedia(video, 'src', door.src, door.mime, fail);
    container.append(video);
  } else {
    const img = document.createElement('img');
    img.alt = door.title ?? `Bild hinter Türchen ${door.day}`;
    img.decoding = 'async';
    img.addEventListener('error', fail, { once: true });
    assignMedia(img, 'src', door.src, door.mime, fail);
    container.append(img);
  }

  $('#viewer-date').textContent = formatDay(new Date(year(), 11, door.day));
  $('#viewer-title').textContent = door.title ?? `Türchen ${door.day}`;
  const text = $('#viewer-text');
  text.textContent = door.text ?? '';
  text.hidden = !door.text;
  const credit = $('#viewer-credit');
  credit.textContent = door.audio && door.audioCredit ? `Musik: ${door.audioCredit}` : '';
  credit.hidden = !credit.textContent;
  updateMusicButton();
  viewer.showModal();
}

function showMediaError(container, what) {
  const message = document.createElement('p');
  message.className = 'viewer__error';
  message.textContent = `${what} konnte nicht geladen werden. Prüfe die Internetverbindung und versuche es später noch einmal.`;
  container.replaceChildren(message);
}

// ---------------------------------------------------------------- Musik

let silentUrl = null;

function startMusic(door) {
  const audio = $('#viewer-audio');
  audio.pause();
  if (!door.audio || door.type === 'video') {
    audio.removeAttribute('src');
    audio.dataset.day = '';
    return;
  }
  audio.dataset.day = String(door.day);
  audio.loop = true;
  const ready = media.peek(door.audio);
  if (ready) {
    audio.src = ready;
  } else {
    // iOS erlaubt das spätere Abspielen nur einem Element, das schon einmal
    // innerhalb eines Tipps gestartet wurde. Bis die Musik entschlüsselt ist,
    // läuft deshalb Stille.
    audio.src = silence();
    media.resolve(door.audio, door.audioMime).then((url) => {
      if (audio.dataset.day !== String(door.day)) return;
      audio.src = url;
      audio.play().catch(() => {}).finally(updateMusicButton);
    }, () => {
      if (audio.dataset.day === String(door.day)) stopMusic();
    });
  }
  audio.play().catch(() => {}).finally(updateMusicButton);
}

function stopMusic() {
  const audio = $('#viewer-audio');
  audio.pause();
  audio.dataset.day = '';
  audio.removeAttribute('src');
  audio.load();
  updateMusicButton();
}

function toggleMusic() {
  const audio = $('#viewer-audio');
  if (!audio.dataset.day) return;
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

function updateMusicButton() {
  const audio = $('#viewer-audio');
  const button = $('#music-toggle');
  button.hidden = !audio.dataset.day;
  const playing = !audio.paused;
  button.classList.toggle('is-playing', playing);
  button.setAttribute('aria-label', playing ? 'Musik pausieren' : 'Musik abspielen');
}

/** Eine kurze, stille WAV-Datei. */
function silence() {
  if (silentUrl) return silentUrl;
  const samples = 800;
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  new Uint8Array(buffer, 44).fill(128);
  silentUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  return silentUrl;
}

// ---------------------------------------------------------------- Kalender laden

function applyConfig(cfg, source) {
  const at = Date.now();
  state.record = { config: cfg, hash: configHash(cfg), loadedAt: at, checkedAt: at };
  store.saveConfigRecord(state.record);
  if (source) {
    state.source = { ...source, at };
    store.saveSource(state.source);
    media.setKey(state.source.key ?? null);
  }
  navigator.storage?.persist?.().catch(() => {});
  render();
  renderSettings();
}

async function fetchConfig(url, key) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new Error(navigator.onLine === false
      ? 'Keine Internetverbindung.'
      : 'Die Adresse ist nicht erreichbar. Entweder stimmt sie nicht, oder der Speicher erlaubt keine Zugriffe von dieser App (CORS).');
  }
  if (response.status === 404 && key) throw new Error('Diesen Kalender gibt es unter dem Link nicht.');
  if (!response.ok) throw new Error(`Die Adresse antwortet mit Fehler ${response.status}.`);
  let text;
  if (key) {
    const plain = await decryptBytes(await importKey(key), await response.arrayBuffer());
    text = new TextDecoder().decode(plain);
  } else {
    text = await response.text();
  }
  return parseConfig(text, response.url || url);
}

async function loadFromUrl(url, key = null) {
  try {
    const cfg = await fetchConfig(url, key);
    applyConfig(cfg, { kind: 'url', url, key });
    toast(cfg.title ? `„${cfg.title}“ ist geladen.` : 'Der Kalender ist geladen.');
    return true;
  } catch (error) {
    toast(`Laden fehlgeschlagen: ${error.message}`, { long: true });
    return false;
  }
}

async function loadFromFile(file) {
  try {
    if (file.size > MAX_CONFIG_BYTES) {
      throw new ConfigError('Die Datei ist zu groß für eine Kalender-Datei. Hast du ein Bild oder Video gewählt?');
    }
    const cfg = parseConfig(await file.text());
    const current = config();
    if (current && cfg.version != null && current.version != null
        && compareVersions(cfg.version, current.version) < 0) {
      const ok = window.confirm(`Diese Datei ist älter als dein Kalender (Version ${cfg.version} statt ${current.version}). Trotzdem laden?`);
      if (!ok) return;
    }
    applyConfig(cfg, { kind: 'file', name: file.name });
    toast(cfg.title ? `„${cfg.title}“ ist geladen.` : 'Der Kalender ist geladen.');
    if (cfg.updateUrl) checkForUpdates({ silent: true });
  } catch (error) {
    toast(`Die Datei passt nicht: ${error.message}`, { long: true });
  }
}

/** Die Adresse, unter der neue Versionen liegen: die geladene URL oder updateUrl aus der Datei. */
function updateUrl() {
  if (state.source?.kind === 'url') return state.source.url;
  return config()?.updateUrl ?? null;
}

async function checkForUpdates({ silent }) {
  const url = updateUrl();
  if (!url) {
    if (!silent) toast('Dieser Kalender hat keine Update-Adresse. Neue Inhalte kommen als neue Datei.');
    return;
  }
  if (state.checking) return state.checking;
  if (!silent) setChecking(true);
  const key = state.source?.kind === 'url' ? state.source.key ?? null : null;

  state.checking = (async () => {
    try {
      const remote = await fetchConfig(url, key);
      if (isNewer(remote, config())) {
        applyConfig(remote, null);
        toast('Neue Inhalte sind da.');
      } else {
        state.record = { ...state.record, checkedAt: Date.now() };
        store.saveConfigRecord(state.record);
        if (!silent) toast('Der Kalender ist aktuell.');
      }
    } catch (error) {
      console.warn('Update-Prüfung fehlgeschlagen', error);
      if (!silent) toast(`Prüfen fehlgeschlagen: ${error.message}`, { long: true });
    } finally {
      state.checking = null;
      setChecking(false);
      renderSettings();
    }
  })();
  return state.checking;
}

function setChecking(busy) {
  const button = $('#check-updates');
  button.disabled = busy;
  button.textContent = busy ? 'Suche läuft …' : 'Nach neuen Inhalten suchen';
}

// ---------------------------------------------------------------- Einstellungen

function openSettings({ showUrlForm = false } = {}) {
  renderSettings();
  $('#url-form').hidden = !showUrlForm;
  const dialog = $('#settings');
  if (!dialog.open) dialog.showModal();
  if (showUrlForm) {
    const input = $('#url-input');
    input.value = state.source?.kind === 'url' && !state.source.key ? state.source.url : '';
    input.focus();
  }
}

function renderSettings() {
  const facts = [];
  const cfg = config();
  if (!cfg) {
    facts.push(['Inhalt', 'Noch keiner geladen']);
  } else {
    if (state.source?.kind === 'url') {
      facts.push(['Quelle', state.source.key ? 'Geheimer Link' : shortUrl(state.source.url)]);
    } else if (state.source?.kind === 'file') {
      facts.push(['Quelle', `Datei „${state.source.name}“`]);
    }
    if (cfg.version != null) facts.push(['Version', String(cfg.version)]);
    facts.push(['Türchen mit Inhalt', `${Object.keys(cfg.doors).length} von ${DAYS}`]);
    const url = updateUrl();
    if (url && state.source?.kind !== 'url') facts.push(['Updates von', shortUrl(url)]);
    if (url && state.record.checkedAt) facts.push(['Zuletzt geprüft', formatTime(state.record.checkedAt)]);
  }
  $('#source-facts').replaceChildren(...facts.flatMap(([term, value]) => {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = value;
    return [dt, dd];
  }));
  $('#check-updates').hidden = !updateUrl();
  $('#copy-link').hidden = !shareLink(state.source, APP_BASE);
  $('#install-section').hidden = !state.installPrompt;
  $('#build-info').textContent = `App-Stand ${String(env.build ?? 'dev').slice(0, 7)}`;
  renderPreviewTools();
  renderPush();
}

// Die Vorschau ist für die Person gedacht, die den Kalender verschenkt. Damit
// der Beschenkte nicht aus Versehen vorblättert, erscheint sie erst nach dem
// Freischalten (fünfmal auf den App-Stand tippen oder ein Link mit ?datum=).
function renderPreviewTools() {
  const section = $('#preview-section');
  section.hidden = !store.loadPreviewTools();
  if (section.hidden) return;

  const select = $('#preview-day');
  if (!select.options.length) {
    select.append(...Array.from({ length: DAYS }, (_, index) => new Option(`${index + 1}. Dezember`, String(index + 1))));
  }
  select.value = String(state.previewDate?.getDate() ?? DAYS);
  $('#preview-end').hidden = !state.previewDate;
}

function startPreview(day) {
  const value = previewValue(calendarYear(config(), new Date()), day);
  store.savePreview(value);
  // Jede Vorschau beginnt mit geschlossenen Türchen.
  store.saveOpened(null, true, new Set());
  state.previewDate = parsePreviewDate(value);
  state.houseYear = null;
  $('#settings').close();
  render();
}

let unlockTaps = [];

function countUnlockTap() {
  if (store.loadPreviewTools()) return;
  const time = Date.now();
  unlockTaps = [...unlockTaps.filter((tap) => time - tap < 4000), time];
  if (unlockTaps.length < 5) return;
  unlockTaps = [];
  store.savePreviewTools(true);
  renderPreviewTools();
  toast('Die Vorschau steht jetzt in den Einstellungen.');
}

async function renderPush() {
  const text = $('#push-text');
  const actions = $('#push-actions');
  let info;
  try {
    info = await push.getPushState();
  } catch (error) {
    console.warn(error);
    info = { state: 'unsupported' };
  }
  const buttons = [];
  switch (info.state) {
    case 'unconfigured':
      text.textContent = 'Erinnerungen sind für diesen Kalender nicht eingerichtet.';
      break;
    case 'needs-install':
      text.textContent = 'Erinnerungen funktionieren am iPhone nur, wenn der Kalender auf dem Home-Bildschirm liegt. Füge ihn dort hinzu und öffne ihn über das neue Symbol.';
      break;
    case 'unsupported':
      text.textContent = 'Dieser Browser kann keine Erinnerungen empfangen.';
      break;
    case 'denied':
      text.textContent = 'Mitteilungen sind blockiert. Erlaube sie in den Einstellungen deines Geräts für diese App.';
      break;
    case 'enabled':
      text.textContent = 'Die Erinnerung ist eingeschaltet. Schick den Code einmal an die Person, die dir den Kalender geschenkt hat. Erst dann kommen die Mitteilungen an.';
      if (navigator.share) buttons.push(actionButton('Code teilen', 'share-code', true));
      buttons.push(actionButton('Code kopieren', 'copy-code', !navigator.share));
      actions.dataset.code = info.code;
      break;
    default:
      text.textContent = 'Jeden Morgen eine Mitteilung, wenn ein neues Türchen aufgeht.';
      buttons.push(actionButton('Erinnerung einschalten', 'enable-push', true));
  }
  actions.replaceChildren(...buttons);
}

function actionButton(label, action, primary = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = primary ? 'btn btn--primary' : 'btn';
  button.dataset.action = action;
  button.textContent = label;
  return button;
}

async function enablePush() {
  try {
    await push.enablePush();
    toast('Die Erinnerung ist eingeschaltet.');
  } catch (error) {
    const messages = {
      denied: 'Mitteilungen sind blockiert. Erlaube sie in den Einstellungen deines Geräts.',
      dismissed: 'Ohne Erlaubnis für Mitteilungen gibt es keine Erinnerung.',
      'no-service-worker': 'Die App ist noch nicht bereit. Öffne sie neu und versuche es dann noch einmal.',
    };
    toast(messages[error.message] ?? `Einschalten fehlgeschlagen: ${error.message}`, { long: true });
  }
  renderPush();
}

async function shareCode() {
  const code = $('#push-actions').dataset.code;
  try {
    await navigator.share({ title: 'Code für die Adventskalender-Erinnerung', text: code });
  } catch (error) {
    if (error.name !== 'AbortError') copyCode();
  }
}

async function copyCode() {
  const code = $('#push-actions').dataset.code;
  try {
    await navigator.clipboard.writeText(code);
    toast('Der Code ist kopiert.');
  } catch {
    window.prompt('Code zum Kopieren:', code);
  }
}

// ---------------------------------------------------------------- Ereignisse

function bindEvents() {
  $('#house').addEventListener('click', (event) => {
    const button = event.target.closest('.win');
    if (button) onWindowTap(button);
  });

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const actions = {
      'open-file': () => $('#file-input').click(),
      'enter-url': () => openSettings({ showUrlForm: true }),
      'paste-link': pasteLink,
      'copy-link': copyLink,
      'dismiss-install': () => {
        sessionStorage.setItem(INSTALL_HINT_KEY, '1');
        render();
      },
      'cancel-url': () => { $('#url-form').hidden = true; },
      'check-updates': () => checkForUpdates({ silent: false }),
      'close-settings': () => $('#settings').close(),
      'close-viewer': () => $('#viewer').close(),
      'toggle-music': toggleMusic,
      'enable-push': enablePush,
      'share-code': shareCode,
      'copy-code': copyCode,
      'install': install,
      'end-preview': endPreview,
      'hide-preview-tools': () => {
        store.savePreviewTools(false);
        renderPreviewTools();
      },
    };
    actions[target.dataset.action]?.();
  });

  $('#open-settings').addEventListener('click', () => openSettings());
  $('#build-info').addEventListener('click', countUnlockTap);

  $('#preview-form').addEventListener('submit', (event) => {
    event.preventDefault();
    startPreview(Number($('#preview-day').value));
  });

  $('#file-input').addEventListener('change', (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) loadFromFile(file);
  });

  $('#url-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = resolveInput($('#url-input').value);
    if (!target) {
      toast('Das ist keine vollständige Adresse. Sie beginnt mit https://.');
      return;
    }
    const submit = event.submitter;
    if (submit) submit.disabled = true;
    const ok = await loadFromUrl(target.url, target.key);
    if (submit) submit.disabled = false;
    if (ok) $('#url-form').hidden = true;
  });

  // Klick auf den abgedunkelten Hintergrund schließt die Einstellungen.
  $('#settings').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  });

  // Musik und Video anhalten, sobald der Viewer zugeht.
  $('#viewer').addEventListener('close', () => {
    state.viewerDay = null;
    stopMusic();
    const video = $('#viewer-media video');
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    $('#viewer-media').replaceChildren();
    render();
  });

  const audio = $('#viewer-audio');
  audio.addEventListener('play', updateMusicButton);
  audio.addEventListener('pause', updateMusicButton);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    $('#install-section').hidden = false;
  });
}

async function install() {
  const prompt = state.installPrompt;
  if (!prompt) return;
  state.installPrompt = null;
  prompt.prompt();
  await prompt.userChoice.catch(() => {});
  renderSettings();
}

function endPreview() {
  store.savePreview(null);
  state.previewDate = null;
  state.houseYear = null;
  render();
  if ($('#settings').open) renderPreviewTools();
}

// ---------------------------------------------------------------- Helfer

let toastTimer = null;

function toast(message, { long = false } = {}) {
  const container = $('#toasts');
  // Ein offener <dialog> liegt in der obersten Ebene und würde die Meldung
  // verdecken. Deshalb wandert der Container in den offenen Dialog.
  const host = document.querySelector('dialog[open]') ?? document.body;
  if (container.parentElement !== host) host.append(container);
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.replaceChildren(el);
  requestAnimationFrame(() => el.classList.add('toast--in'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('toast--in');
    setTimeout(() => el.remove(), 300);
  }, long ? 7000 : 3500);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatDay(date) {
  return date.toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString('de-DE', {
    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function shortUrl(url) {
  try {
    const { host, pathname } = new URL(url);
    return host + pathname;
  } catch {
    return url;
  }
}

init();

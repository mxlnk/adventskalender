import { parseConfig, isNewer, compareVersions, configHash, ConfigError } from './config.js';
import {
  DAYS, calendarYear, isUnlocked, sleepsUntil, latestDay, windowOrder, parsePreviewDate,
} from './calendar.js';
import * as store from './storage.js';
import * as push from './push.js';

const env = window.APP_ENV ?? {};
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const UPDATE_INTERVAL = 30 * 60 * 1000;
const MAX_CONFIG_BYTES = 1024 * 1024;

const $ = (selector) => document.querySelector(selector);

const state = {
  record: store.loadConfigRecord(), // { config, hash, loadedAt, checkedAt }
  source: store.loadSource(),
  previewDate: null,
  opened: new Set(),
  houseYear: null,
  checking: null,
  installPrompt: null,
};

const config = () => state.record?.config ?? null;
const now = () => state.previewDate ?? new Date();
const year = () => calendarYear(config(), now());

// ---------------------------------------------------------------- Start

init();

function init() {
  const params = new URLSearchParams(location.search);
  applyPreviewParam(params);
  state.opened = store.loadOpened(year(), Boolean(state.previewDate));

  buildHouse();
  render();
  bindEvents();
  registerServiceWorker();

  const deepLink = params.get('config');
  const focusDay = Number(params.get('tuerchen')) || null;
  cleanUrl(params);

  if (deepLink && deepLink !== store.loadDeepLink()) {
    // Erst nach Erfolg merken: Scheitert das Laden (etwa wegen CORS), soll
    // derselbe Link nach der Korrektur wieder greifen.
    loadFromUrl(new URL(deepLink, location.href).href).then((ok) => {
      if (ok) store.saveDeepLink(deepLink);
    });
  } else {
    checkForUpdates({ silent: true });
  }
  if (focusDay) highlightWindow(focusDay);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    render();
    checkForUpdates({ silent: true });
  });
  // Rendert neu, falls die App über Mitternacht offen bleibt.
  setInterval(render, 60 * 1000);
  setInterval(() => checkForUpdates({ silent: true }), UPDATE_INTERVAL);
}

function applyPreviewParam(params) {
  if (params.has('datum')) {
    const value = params.get('datum');
    store.savePreview(parsePreviewDate(value) ? value : null);
  }
  const saved = store.loadPreview();
  state.previewDate = saved ? parsePreviewDate(saved) : null;
}

function cleanUrl(params) {
  // Auf dem iPhone bleibt ?config= in Safari stehen: Falls iOS beim Hinzufügen
  // zum Home-Bildschirm die aktuelle Adresse übernimmt, lädt die installierte
  // App den Kalender dann von selbst.
  const keep = new URLSearchParams();
  if (params.has('config') && push.isIOS() && !push.isStandalone()) {
    keep.set('config', params.get('config'));
  }
  const query = keep.toString();
  const target = location.pathname + (query ? `?${query}` : '');
  if (target !== location.pathname + location.search) history.replaceState(null, '', target);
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
  $('#welcome').hidden = Boolean(cfg);
  $('#welcome-install').hidden = !(push.isIOS() && !push.isStandalone());

  const banner = $('#preview-banner');
  banner.hidden = !state.previewDate;
  if (state.previewDate) {
    $('#preview-text').textContent = `Vorschau für den ${formatDay(state.previewDate)}. Geöffnete Türchen werden nicht gespeichert.`;
  }
  updateBadge(cfg, latest);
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
    img.loading = 'lazy';
    img.src = preview;
    img.addEventListener('error', () => img.remove(), { once: true });
    room.append(img);
  }
  if (door.type === 'video') {
    room.insertAdjacentHTML('beforeend',
      '<span class="win__play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>');
  }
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
  if (!state.opened.has(day)) {
    state.opened.add(day);
    store.saveOpened(year(), Boolean(state.previewDate), state.opened);
    render();
    if (!reducedMotion.matches) await wait(950);
  }
  openViewer(door);
}

function nudge(button) {
  button.classList.remove('win--nope');
  void button.offsetWidth; // Animation neu starten
  button.classList.add('win--nope');
}

function openViewer(door) {
  const viewer = $('#viewer');
  const media = $('#viewer-media');
  media.replaceChildren();

  if (door.type === 'video') {
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    if (door.thumb) video.poster = door.thumb;
    video.src = door.src;
    video.addEventListener('error', () => showMediaError(media, 'Das Video'), { once: true });
    media.append(video);
  } else {
    const img = document.createElement('img');
    img.alt = door.title ?? `Bild hinter Türchen ${door.day}`;
    img.decoding = 'async';
    img.src = door.src;
    img.addEventListener('error', () => showMediaError(media, 'Das Bild'), { once: true });
    media.append(img);
  }

  $('#viewer-date').textContent = formatDay(new Date(year(), 11, door.day));
  $('#viewer-title').textContent = door.title ?? `Türchen ${door.day}`;
  const text = $('#viewer-text');
  text.textContent = door.text ?? '';
  text.hidden = !door.text;
  viewer.showModal();
}

function showMediaError(container, what) {
  const message = document.createElement('p');
  message.className = 'viewer__error';
  message.textContent = `${what} konnte nicht geladen werden. Prüfe die Internetverbindung und versuche es später noch einmal.`;
  container.replaceChildren(message);
}

function closeViewer() {
  const viewer = $('#viewer');
  viewer.close();
}

// ---------------------------------------------------------------- Kalender laden

function applyConfig(cfg, source) {
  const at = Date.now();
  state.record = { config: cfg, hash: configHash(cfg), loadedAt: at, checkedAt: at };
  store.saveConfigRecord(state.record);
  if (source) {
    state.source = { ...source, at };
    store.saveSource(state.source);
  }
  navigator.storage?.persist?.().catch(() => {});
  render();
  renderSettings();
}

async function fetchConfig(url) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new Error(navigator.onLine === false
      ? 'Keine Internetverbindung.'
      : 'Die Adresse ist nicht erreichbar. Entweder stimmt sie nicht, oder der Speicher erlaubt keine Zugriffe von dieser App (CORS).');
  }
  if (!response.ok) throw new Error(`Die Adresse antwortet mit Fehler ${response.status}.`);
  const text = await response.text();
  return parseConfig(text, response.url || url);
}

async function loadFromUrl(url) {
  try {
    const cfg = await fetchConfig(url);
    applyConfig(cfg, { kind: 'url', url });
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

  state.checking = (async () => {
    try {
      const remote = await fetchConfig(url);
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
    input.value = state.source?.kind === 'url' ? state.source.url : '';
    input.focus();
  }
}

function renderSettings() {
  const facts = [];
  const cfg = config();
  if (!cfg) {
    facts.push(['Inhalt', 'Noch keiner geladen']);
  } else {
    if (state.source?.kind === 'url') facts.push(['Quelle', shortUrl(state.source.url)]);
    else if (state.source?.kind === 'file') facts.push(['Quelle', `Datei „${state.source.name}“`]);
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
  $('#install-section').hidden = !state.installPrompt;
  $('#build-info').textContent = `App-Stand ${String(env.build ?? 'dev').slice(0, 7)}`;
  renderPush();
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
      'cancel-url': () => { $('#url-form').hidden = true; },
      'check-updates': () => checkForUpdates({ silent: false }),
      'close-settings': () => $('#settings').close(),
      'close-viewer': closeViewer,
      'enable-push': enablePush,
      'share-code': shareCode,
      'copy-code': copyCode,
      'install': install,
      'end-preview': endPreview,
    };
    actions[target.dataset.action]?.();
  });

  $('#open-settings').addEventListener('click', () => openSettings());

  $('#file-input').addEventListener('change', (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) loadFromFile(file);
  });

  $('#url-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = $('#url-input').value.trim();
    let url;
    try {
      url = new URL(raw).href;
    } catch {
      toast('Das ist keine vollständige Adresse. Sie beginnt mit https://.');
      return;
    }
    const submit = event.submitter;
    if (submit) submit.disabled = true;
    const ok = await loadFromUrl(url);
    if (submit) submit.disabled = false;
    if (ok) $('#url-form').hidden = true;
  });

  // Klick auf den abgedunkelten Hintergrund schließt die Einstellungen.
  $('#settings').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  });

  // Video anhalten und Download abbrechen, sobald der Viewer zugeht.
  $('#viewer').addEventListener('close', () => {
    const video = $('#viewer-media video');
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    $('#viewer-media').replaceChildren();
    render();
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    $('#install-section').hidden = false;
  });
}

function showWelcome() {
  const welcome = $('#welcome');
  welcome.hidden = false;
  welcome.scrollIntoView({ block: 'end', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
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

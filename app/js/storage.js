// Alles, was die App auf dem Gerät behält, liegt im localStorage.
// Installierte iOS-Web-Apps haben einen eigenen Speicher, getrennt von Safari.

const KEYS = {
  config: 'ak.config',
  source: 'ak.source',
  deepLink: 'ak.deeplink',
  preview: 'ak.preview',
  previewOpened: 'ak.preview.opened',
  previewTools: 'ak.preview.tools',
};

function read(key, fallback, storage = localStorage) {
  try {
    const raw = storage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value, storage = localStorage) {
  try {
    if (value == null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn('Speichern fehlgeschlagen', key, error);
  }
}

/** { config, hash, loadedAt, checkedAt } */
export const loadConfigRecord = () => read(KEYS.config, null);
export const saveConfigRecord = (record) => write(KEYS.config, record);

/** { kind: 'file', name, at } oder { kind: 'url', url, at } */
export const loadSource = () => read(KEYS.source, null);
export const saveSource = (source) => write(KEYS.source, source);

/** Der zuletzt verarbeitete ?config=-Link, damit er nicht bei jedem Start erneut greift. */
export const loadDeepLink = () => read(KEYS.deepLink, null);
export const saveDeepLink = (url) => write(KEYS.deepLink, url);

/** Vorschau-Datum gilt nur für diesen Tab. */
export const loadPreview = () => read(KEYS.preview, null, sessionStorage);
export const savePreview = (value) => write(KEYS.preview, value, sessionStorage);

/** Ob die Vorschau in den Einstellungen auftaucht. Bleibt auf dem Gerät, bis man sie ausblendet. */
export const loadPreviewTools = () => read(KEYS.previewTools, false) === true;
export const savePreviewTools = (on) => write(KEYS.previewTools, on ? true : null);

// Geöffnete Türchen gelten pro Kalenderjahr. Im Vorschau-Modus landen sie nur
// im Tab-Speicher, damit eine Vorschau die echten Türchen nicht verrät.
export function loadOpened(year, preview) {
  const days = preview
    ? read(KEYS.previewOpened, [], sessionStorage)
    : read(`ak.opened.${year}`, []);
  return new Set(Array.isArray(days) ? days : []);
}

export function saveOpened(year, preview, set) {
  const days = [...set].sort((a, b) => a - b);
  if (preview) write(KEYS.previewOpened, days, sessionStorage);
  else write(`ak.opened.${year}`, days);
}

// Push-Erinnerungen im Browser.
//
// Die App hat keinen eigenen Server. Sie abonniert Push beim Browser-Hersteller
// (Apple, Google, Mozilla) und zeigt das Abo als "Code" an. Diesen Code schickt
// die beschenkte Person zurück; er landet als GitHub-Secret beim Workflow, der
// jeden Morgen die Erinnerung verschickt (siehe scripts/send-push.mjs).

const env = window.APP_ENV ?? {};
const vapidKey = env.vapidPublicKey ?? '';

export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function isSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Zustand für die Einstellungen:
 * unconfigured | needs-install | unsupported | denied | available | enabled
 */
export async function getPushState() {
  if (!vapidKey) return { state: 'unconfigured' };
  if (!isSupported()) {
    // Safari auf dem iPhone kennt Push nur in der installierten Web-App (ab iOS 16.4).
    return { state: isIOS() && !isStandalone() ? 'needs-install' : 'unsupported' };
  }
  if (Notification.permission === 'denied') return { state: 'denied' };
  const registration = await readyRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription && Notification.permission === 'granted' && usesCurrentKey(subscription)) {
    return { state: 'enabled', code: subscriptionCode(subscription) };
  }
  return { state: 'available' };
}

/** Muss direkt aus einem Tipp heraus aufgerufen werden, sonst fragt iOS nicht nach. */
export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied' ? 'denied' : 'dismissed');
  }
  const registration = await readyRegistration();
  if (!registration) throw new Error('no-service-worker');

  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !usesCurrentKey(subscription)) {
    // Abo mit altem Schlüssel: Der Sende-Workflow könnte es nicht mehr erreichen.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(vapidKey),
  });

  await registration.showNotification('Erinnerung ist eingeschaltet', {
    body: 'So sieht die Mitteilung aus, wenn ein neues Türchen aufgeht.',
    icon: 'icons/icon-192.png',
    tag: 'adventskalender-test',
  });
  return subscriptionCode(subscription);
}

function subscriptionCode(subscription) {
  const { endpoint, keys } = subscription.toJSON();
  return JSON.stringify({ endpoint, keys });
}

function usesCurrentKey(subscription) {
  const key = subscription.options?.applicationServerKey;
  if (!key) return true;
  const current = base64UrlToBytes(vapidKey);
  const existing = new Uint8Array(key);
  return existing.length === current.length && existing.every((byte, i) => byte === current[i]);
}

async function readyRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  // `ready` wartet ewig, wenn die Registrierung fehlgeschlagen ist.
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

function base64UrlToBytes(value) {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

// Verschickt die Erinnerung an alle hinterlegten Push-Abos.
// Läuft im Workflow .github/workflows/push.yml, jeden Morgen vom 1. bis 24. Dezember.
//
// Umgebung:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  Schlüsselpaar (npm run push:setup)
//   PUSH_SUBSCRIPTIONS                   JSON-Liste der Codes aus der App
//   APP_URL                              Adresse der App, dient auch als VAPID-Kontakt
//   PUSH_DAY                             Türchen erzwingen (sonst: heutiges Datum in Berlin)
//   PUSH_TITLE, PUSH_BODY                Eigener Text, {tag} wird durch die Nummer ersetzt
import webpush from 'web-push';

const env = process.env;
const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch';

for (const name of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'APP_URL']) {
  if (!env[name]) fail(`${name} fehlt. Siehe README, Abschnitt „Erinnerungen“.`);
}

const day = resolveDay();
if (day == null && !manual) {
  console.log('Heute ist kein Adventstag. Nichts zu senden.');
  process.exit(0);
}

const subscriptions = parseSubscriptions(env.PUSH_SUBSCRIPTIONS);
if (subscriptions.length === 0) {
  console.log('::notice::Keine Empfänger hinterlegt (Secret PUSH_SUBSCRIPTIONS ist leer).');
  process.exit(0);
}

const payload = JSON.stringify(buildMessage(day));
// Apple verlangt als Kontakt eine https- oder mailto-Adresse. Die App-Adresse
// reicht und hält private E-Mail-Adressen aus dem öffentlichen Repository.
webpush.setVapidDetails(env.APP_URL, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);

const results = await Promise.allSettled(subscriptions.map((subscription) =>
  webpush.sendNotification(subscription, payload, { TTL: 12 * 60 * 60, urgency: 'high' })));

let delivered = 0;
results.forEach((result, index) => {
  const who = describe(subscriptions[index]);
  if (result.status === 'fulfilled') {
    delivered++;
    console.log(`zugestellt: ${who}`);
    return;
  }
  const status = result.reason?.statusCode;
  if (status === 404 || status === 410) {
    console.log(`::warning::Abo abgelaufen, bitte aus PUSH_SUBSCRIPTIONS entfernen: ${who}`);
  } else {
    console.log(`::error::Fehler ${status ?? ''} bei ${who}: ${result.reason?.body || result.reason?.message}`);
  }
});

console.log(`${delivered} von ${subscriptions.length} Erinnerungen verschickt.`);
if (delivered === 0) process.exit(1);

// ------------------------------------------------------------ Helfer

function resolveDay() {
  if (env.PUSH_DAY) {
    const forced = Number(env.PUSH_DAY);
    if (!Number.isInteger(forced) || forced < 1 || forced > 24) fail('PUSH_DAY muss 1 bis 24 sein.');
    return forced;
  }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date()).map((part) => [part.type, Number(part.value)]));
  return parts.month === 12 && parts.day <= 24 ? parts.day : null;
}

function buildMessage(tag) {
  const fill = (template) => template.replaceAll('{tag}', String(tag ?? ''));
  let title = 'Adventskalender';
  let body = 'Test: Die Erinnerungen kommen an.';
  if (tag === 24) {
    title = 'Türchen 24 ist offen';
    body = 'Frohe Weihnachten! Das letzte Türchen wartet auf dich.';
  } else if (tag) {
    title = `Türchen ${tag} ist offen`;
    body = 'Dein heutiges Türchen wartet auf dich.';
  }
  if (env.PUSH_TITLE) title = fill(env.PUSH_TITLE);
  if (env.PUSH_BODY) body = fill(env.PUSH_BODY);
  return { title, body, day: tag, url: tag ? `./?tuerchen=${tag}` : './' };
}

function parseSubscriptions(raw) {
  if (!raw || !raw.trim()) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    fail('PUSH_SUBSCRIPTIONS ist kein gültiges JSON.');
  }
  const list = Array.isArray(data) ? data : [data];
  return list.filter((entry) => {
    const ok = entry?.endpoint && entry?.keys?.p256dh && entry?.keys?.auth;
    if (!ok) console.log('::warning::Ein Eintrag in PUSH_SUBSCRIPTIONS ist kein gültiger Code und wird übersprungen.');
    return ok;
  });
}

// Die Logs eines öffentlichen Repositorys sind öffentlich: nur Dienst und Endung zeigen.
function describe(subscription) {
  try {
    return `${new URL(subscription.endpoint).host} …${subscription.endpoint.slice(-6)}`;
  } catch {
    return 'unbekannter Empfänger';
  }
}

function fail(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

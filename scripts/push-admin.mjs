// Verwaltung der Erinnerungen über die GitHub-CLI (gh muss angemeldet sein).
//
//   npm run push:setup            Schlüsselpaar erzeugen und im Repository hinterlegen
//   npm run push:add -- '<Code>'  Code aus der App hinzufügen und Secret aktualisieren
//   npm run push:sync             push-subscriptions.json erneut als Secret hochladen
//   npm run push:test [-- 5]      Test-Erinnerung jetzt verschicken (optional für Türchen 5)
//
// Die Codes liegen lokal in push-subscriptions.json (nicht im Git) und als
// Secret PUSH_SUBSCRIPTIONS. GitHub kann Secrets nicht wieder auslesen, deshalb
// ist die lokale Datei die Liste, aus der das Secret entsteht.
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import webpush from 'web-push';

const FILE = new URL('../push-subscriptions.json', import.meta.url);
const [command, ...args] = process.argv.slice(2);

const commands = { setup, add, sync, test };
if (!commands[command]) {
  console.log('Befehle: setup [--force] | add <Code> | sync | test [Türchen]');
  process.exit(1);
}
await commands[command](args);

async function setup(flags) {
  const existing = gh(['variable', 'get', 'VAPID_PUBLIC_KEY'], { allowFailure: true });
  if (existing.ok && existing.stdout.trim() && !flags.includes('--force')) {
    console.log('Die Schlüssel sind schon eingerichtet. Neue Schlüssel machen alle bisherigen Codes ungültig.');
    console.log('Wenn du das willst: npm run push:setup -- --force');
    process.exit(1);
  }
  const keys = webpush.generateVAPIDKeys();
  gh(['variable', 'set', 'VAPID_PUBLIC_KEY', '--body', keys.publicKey]);
  gh(['secret', 'set', 'VAPID_PRIVATE_KEY'], { input: keys.privateKey });
  console.log('Schlüssel hinterlegt: Variable VAPID_PUBLIC_KEY und Secret VAPID_PRIVATE_KEY.');
  console.log('Jetzt die App neu ausliefern, damit sie den Schlüssel kennt: gh workflow run deploy.yml');
}

async function add(parts) {
  const raw = parts.join(' ').trim();
  if (!raw) {
    console.log("Aufruf: npm run push:add -- '<Code aus der App>'");
    process.exit(1);
  }
  // Codes kommen oft mit etwas Text drumherum aus WhatsApp: nur das JSON nehmen.
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let subscription;
  try {
    subscription = JSON.parse(json);
  } catch {
    console.log('Das ist kein gültiger Code. Er beginnt mit {"endpoint": …');
    process.exit(1);
  }
  if (!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    console.log('Im Code fehlen endpoint oder keys.');
    process.exit(1);
  }
  const list = await readList();
  const next = list.filter((entry) => entry.endpoint !== subscription.endpoint);
  next.push({ endpoint: subscription.endpoint, keys: subscription.keys });
  await writeFile(FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`${next.length} Empfänger in push-subscriptions.json.`);
  await sync();
}

async function sync() {
  const list = await readList();
  gh(['secret', 'set', 'PUSH_SUBSCRIPTIONS'], { input: JSON.stringify(list) });
  console.log(`Secret PUSH_SUBSCRIPTIONS aktualisiert (${list.length} Empfänger).`);
}

async function test([day]) {
  const fields = day ? ['-f', `day=${day}`] : [];
  gh(['workflow', 'run', 'push.yml', ...fields]);
  console.log('Test-Erinnerung angestoßen. Verlauf: gh run list --workflow push.yml');
}

async function readList() {
  try {
    const data = JSON.parse(await readFile(FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function gh(ghArgs, { input, allowFailure = false } = {}) {
  const result = spawnSync('gh', ghArgs, {
    input,
    encoding: 'utf8',
    stdio: [input == null ? 'inherit' : 'pipe', 'pipe', 'pipe'],
  });
  const ok = result.status === 0;
  if (!ok && !allowFailure) {
    console.error(result.stderr || result.error?.message);
    process.exit(1);
  }
  return { ok, stdout: result.stdout ?? '' };
}

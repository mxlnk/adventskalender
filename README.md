# Adventskalender

Ein Adventskalender als Web-App (PWA) für iPhone und Android. Das Kalenderhaus hat 23 Fenster und eine Haustür. Hinter jedem der 24 Türchen steckt ein Bild oder ein Video. Welche Medien das sind, steht in einer Kalender-Datei. Die schickst du per WhatsApp oder legst sie unter einer öffentlichen Adresse ab, zum Beispiel auf S3.

**App:** https://mxlnk.github.io/adventskalender/

Die App selbst enthält keine Inhalte. Sie lädt die Kalender-Datei, merkt sie sich auf dem Gerät und prüft regelmäßig, ob es eine neuere Version gibt.

## Kalender-Datei

Die Kalender-Datei ist eine JSON-Datei. Ein vollständiges Beispiel mit 24 Türchen liegt in [examples/kalender.json](examples/kalender.json).

```json
{
  "version": 1,
  "title": "Für Lena",
  "year": 2026,
  "updateUrl": "https://mein-bucket.s3.eu-central-1.amazonaws.com/advent/kalender.json",
  "doors": [
    { "day": 1, "src": "bilder/01.jpg", "thumb": "klein/01.jpg", "title": "Los geht’s", "text": "Weißt du noch?" },
    { "day": 2, "type": "video", "src": "videos/02.mp4", "thumb": "klein/02.jpg" }
  ]
}
```

| Feld | Pflicht | Bedeutung |
| --- | --- | --- |
| `version` | empfohlen | Zahl oder Text. Bei jeder Änderung erhöhen, damit die App die neue Version erkennt. |
| `title` | nein | Überschrift über dem Haus. |
| `year` | empfohlen | Das Jahr, in dem die Türchen aufgehen. Ohne Angabe gilt das aktuelle Jahr. |
| `updateUrl` | nein | Adresse, unter der neuere Versionen dieser Datei liegen. Gedacht für per WhatsApp verschickte Dateien: Danach holt sich die App Änderungen selbst. |
| `doors[].day` | ja | 1 bis 24. Fehlende Tage zeigt die App als leeres Türchen an. |
| `doors[].src` | ja | Adresse des Bildes oder Videos. |
| `doors[].type` | nein | `image` oder `video`. Ohne Angabe entscheidet die Dateiendung (`.mp4`, `.mov`, `.m4v`, `.webm` sind Videos). |
| `doors[].thumb` | nein | Kleines Vorschaubild für das geöffnete Fenster und das Standbild vor einem Video. Ohne Angabe zeigt das Fenster das Bild selbst. Videos zeigen ohne `thumb` nur ein Abspiel-Symbol. |
| `doors[].title`, `doors[].text` | nein | Überschrift und Text unter dem Bild. |
| `doors[].audio` | nein | Musik zum Bild (MP3 oder M4A). Sie startet, sobald das Türchen aufgeht, läuft in Schleife und lässt sich im Bild pausieren. |
| `doors[].audioCredit` | nein | Hinweis auf die Musik, erscheint klein unter dem Bild. |

Adressen dürfen relativ sein (`bilder/01.jpg`). Sie gelten dann relativ zur Adresse der Kalender-Datei oder, bei einer verschickten Datei, relativ zu `updateUrl`.

Ein Türchen geht am jeweiligen Dezembertag um Mitternacht Ortszeit des Telefons auf. Wer die Kalender-Datei öffnet, sieht alle Adressen. Echte Geheimhaltung ist ohne eigenen Server nicht möglich.

## Geheimer Kalender (verschlüsselt auf GitHub Pages)

Für Inhalte, die nicht öffentlich sein sollen, braucht es keinen eigenen Speicher. Bilder, Musik und Kalender-Datei liegen verschlüsselt in `app/k/<ID>/` und damit öffentlich, aber unlesbar, im Repository und auf GitHub Pages. Entschlüsseln kann sie nur, wer den geheimen Link kennt:

```
https://mxlnk.github.io/adventskalender/#c=<ID>&k=<Schlüssel>
```

Der Teil hinter `#` geht nie an einen Server. Der Schlüssel steht weder im Repository noch in den Logs.

1. Lege die Quellen in `inhalte/` ab. Der Ordner ist in `.gitignore` und bleibt auf diesem Rechner:
   - `inhalte/kalender.json`: Kalender-Datei wie oben, aber mit lokalen Pfaden, z. B. `"src": "bilder/06-nikolaus.jpeg"`, `"audio": "musik/jingle-bells.mp3"`
   - `inhalte/bilder/`, `inhalte/musik/`: die Medien
2. `npm run inhalte` verschlüsselt alles nach `app/k/<ID>/`, erzeugt kleine Vorschaubilder und gibt den geheimen Link aus. Beim ersten Lauf entsteht `inhalte/geheimnis.json` mit ID und Schlüssel. **Diese Datei gut aufheben:** Ohne sie lässt sich der Kalender nicht mehr ändern, ohne allen einen neuen Link zu schicken.
3. Committen und pushen. Nach dem Deployment holt sich die App die neuen Inhalte von selbst. Eine `version` ist nicht nötig, die App erkennt Änderungen am Inhalt.

Wer die Dateien in `app/k/` ansieht, erfährt nur, wie viele Dateien es gibt und wie groß sie sind.

**Am iPhone:** Den Link per WhatsApp schicken. Er öffnet sich in Safari, und die App zeigt die Schritte zum Home-Bildschirm. Ob iOS den Link in die installierte App mitnimmt, ist nicht sicher. Deshalb gibt es dort *Link kopieren*. In der installierten App fügt *Link einfügen* ihn wieder ein.

## Medien und Datei auf S3 ablegen

1. Lege Bilder, Videos und die Kalender-Datei in einen Bucket mit öffentlichem Lesezugriff.
2. Erlaube der App in der CORS-Konfiguration des Buckets, die Kalender-Datei zu lesen. Für Bilder und Videos ist das nicht nötig, für die JSON-Datei schon:

   ```json
   [
     {
       "AllowedOrigins": ["https://mxlnk.github.io"],
       "AllowedMethods": ["GET", "HEAD"],
       "AllowedHeaders": ["*"],
       "MaxAgeSeconds": 300
     }
   ]
   ```

3. Videos als MP4 mit H.264 und AAC speichern, sonst spielt das iPhone sie nicht ab. Hochformat-Videos aus der iPhone-Kamera (HEVC) vorher umwandeln, zum Beispiel so:

   ```bash
   ffmpeg -i eingang.mov -c:v libx264 -crf 23 -preset slow -vf "scale=-2:1280" -c:a aac -movflags +faststart 02.mp4
   ```

4. Bilder auf etwa 1500 Pixel Kantenlänge verkleinern. Für `thumb` reichen 300 Pixel.

Steht CloudFront vor dem Bucket, sieht die App Änderungen erst, wenn der Cache abläuft. Für die Kalender-Datei eine kurze Cache-Zeit einstellen.

## Kalender verschicken

**Als Datei (z. B. per WhatsApp)**

1. Schicke zuerst den Link zur App. Am iPhone in Safari öffnen, dann *Teilen → Zum Home-Bildschirm*. Die installierte App hat einen eigenen Speicher. Alles, was vorher in Safari geladen wurde, kennt sie nicht.
2. Schicke die Kalender-Datei. Am iPhone in WhatsApp öffnen und *In „Dateien“ sichern* wählen.
3. In der installierten App auf *Datei öffnen* tippen und die Datei auswählen.

**Als Adresse**

In der App unter *Einstellungen → Adresse eingeben* die Adresse der Kalender-Datei eintragen. Alternativ einen Link verschicken, der die Adresse gleich mitbringt:

```
https://mxlnk.github.io/adventskalender/?config=https://mein-bucket.s3.eu-central-1.amazonaws.com/advent/kalender.json
```

Auf Android und am Computer lädt die App den Kalender damit direkt. Am iPhone öffnet der Link Safari. Ob iOS die Adresse beim Hinzufügen zum Home-Bildschirm übernimmt, ist nicht garantiert. Im Zweifel die Adresse in der installierten App eintragen.

## Inhalte aktualisieren

1. Kalender-Datei ändern und `version` erhöhen.
2. Datei erneut hochladen oder neu verschicken.

Die App prüft beim Start, beim Zurückkehren in die App und alle 30 Minuten, ob unter der Adresse eine neue Version liegt. Das gilt für Kalender, die über eine Adresse geladen wurden, und für Dateien mit `updateUrl`. Eine niedrigere Version ersetzt nie eine höhere. Bei gleicher oder fehlender Version zählt der Inhalt.

Unter *Einstellungen → Nach neuen Inhalten suchen* lässt sich die Prüfung von Hand anstoßen.

## Vorschau

Mit `?datum=2026-12-05` hinter der App-Adresse tut die App so, als wäre der 5. Dezember. Geöffnete Türchen werden in der Vorschau nicht gespeichert. Sie endet über den Link im gelben Hinweis oder wenn der Tab geschlossen wird.

In der installierten App gibt es keine Adresszeile. Dort steht die Vorschau in den Einstellungen, aber erst nach dem Freischalten, damit Beschenkte nicht vorblättern:

- fünfmal schnell auf *App-Stand* unten in den Einstellungen tippen, oder
- auf dem Gerät einmal einen Link mit `?datum=` öffnen.

Danach lässt sich unter *Vorschau* ein Tag wählen. *Vorschau ausblenden* versteckt den Abschnitt wieder.

Zum Ausprobieren mit dem Beispiel:

```
https://mxlnk.github.io/adventskalender/?config=https://raw.githubusercontent.com/mxlnk/adventskalender/main/examples/kalender.json&datum=2026-12-09
```

## Erinnerungen per Push

Die App kann jeden Morgen eine Mitteilung schicken, wenn ein neues Türchen aufgeht. Weil die App keinen eigenen Server hat, verschickt ein geplanter GitHub-Workflow ([push.yml](.github/workflows/push.yml)) die Erinnerungen, vom 1. bis 24. Dezember gegen 7:15 Uhr.

Auf die Zeitpläne von GitHub ist kein Verlass: Am 1. Dezember 2026 startete keiner der geplanten Läufe, an den Tagen danach kamen sie oft Stunden zu spät. Den Workflow stößt deshalb ein launchd-Job auf dem Mac an: um 7:13 Uhr, danach alle 15 Minuten, solange der Mac wach ist, und nach dem Anmelden. Feste Uhrzeiten allein haben nicht gereicht, weil launchd sie ab dem 2. Dezember nicht mehr ausgelöst hat. Einrichten mit `npm run push:mac`, entfernen mit `npm run push:mac:aus`. Das Protokoll steht in `~/Library/Logs/adventskalender-erinnerung.log`. Die Zeitpläne in `push.yml` bleiben als Reserve.

Pro Tag geht trotzdem nur eine Erinnerung raus. Jeder Lauf prüft zuerst einen Merker im Actions-Cache und schickt nur, wenn die Erinnerung für heute noch nicht raus ist. Zwischen 22 und 6 Uhr schickt er gar nichts.

So kommt eine Erinnerung an:

1. **Einmalig: Schlüssel einrichten.** `npm install`, dann `npm run push:setup`. Das legt die Variable `VAPID_PUBLIC_KEY` und das Secret `VAPID_PRIVATE_KEY` im Repository an. Danach die App neu ausliefern: `gh workflow run deploy.yml`.
2. **Auf dem Telefon einschalten.** In der App unter *Einstellungen → Erinnerung einschalten* tippen und Mitteilungen erlauben. Am iPhone geht das nur in der installierten App, ab iOS 16.4.
3. **Code zurückschicken.** Die App zeigt danach *Code teilen*. Diesen Code an dich schicken lassen, zum Beispiel per WhatsApp.
4. **Code hinterlegen.** `npm run push:add -- '<Code>'`. Das speichert den Code in `push-subscriptions.json` (nur lokal, nicht im Git) und aktualisiert das Secret `PUSH_SUBSCRIPTIONS`.
5. **Testen.** `npm run push:test` schickt sofort eine Test-Mitteilung. `npm run push:test -- 5` schickt die Erinnerung für Türchen 5. Vom 1. bis 24. Dezember schickt `npm run push:test` ohne Nummer die echte Erinnerung des Tages und setzt den Merker. Die Ersatztermine schicken danach nichts mehr, so lässt sich eine ausgefallene Erinnerung nachholen.

Die Datei `push-subscriptions.json` aufheben: GitHub kann Secrets nicht wieder auslesen. Schreibt der Workflow „Abo abgelaufen“ ins Log, den Code aus der Datei löschen und `npm run push:sync` ausführen.

Eigene Texte gehen über die Repository-Variablen `PUSH_TITLE` und `PUSH_BODY`. `{tag}` wird dort durch die Nummer des Türchens ersetzt.

## Entwicklung

```bash
npm install
```

```bash
npm run serve
```

Die App läuft dann unter http://localhost:8080/app/, das Beispiel lädt mit http://localhost:8080/app/?config=../examples/kalender.json.

```bash
npm test
```

Die App kommt ohne Build-Schritt aus: HTML, CSS und JavaScript-Module in [app/](app/). Beim Deployment schreibt [scripts/build-env.mjs](scripts/build-env.mjs) den öffentlichen Push-Schlüssel nach `app/env.js` und eine Build-Kennung in den Service Worker. Die Icons entstehen mit `npm run icons` aus [app/icons/icon.svg](app/icons/icon.svg).

## Deployment

Jeder Push auf `main` startet [deploy.yml](.github/workflows/deploy.yml). Der Workflow führt die Tests aus und liefert `app/` an GitHub Pages aus. In den Repository-Einstellungen muss unter *Pages* als Quelle „GitHub Actions“ eingestellt sein.

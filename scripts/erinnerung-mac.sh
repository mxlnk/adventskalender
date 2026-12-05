#!/bin/zsh
# Stößt vom 1. bis 24. Dezember die Erinnerung des Tages vom Mac aus an.
#
#   npm run push:mac         launchd-Job einrichten
#   npm run push:mac:aus     launchd-Job wieder entfernen
#   zsh scripts/erinnerung-mac.sh jetzt    das, was launchd morgens ausführt
#
# GitHub startet die geplanten Läufe von push.yml nicht zuverlässig (am
# 1. Dezember 2026 gar nicht, danach oft Stunden zu spät), manuell angestoßene
# Läufe dagegen sofort. Der Job läuft um 7:13 Uhr, danach alle 15 Minuten,
# solange der Mac wach ist, und nach dem Anmelden.
#
# Kein "Month" in StartCalendarInterval: Vom 2. bis 5. Dezember 2026 hat launchd
# die Termine mit Month = 12 nicht mehr ausgelöst, auch nicht bei wachem Mac.
# Ein Test am 5. Dezember zeigte: Derselbe Termin ohne Month läuft, mit Month
# nicht. StartInterval läuft über einen anderen Zeitgeber und ist die Reserve.
#
# Mehrfach geht trotzdem nichts raus: Das Skript fragt zuerst den Tages-Merker
# ab, den der Workflow nach dem Senden setzt, und der Workflow prüft ihn noch
# einmal. Außerhalb vom 1. bis 24. Dezember und nachts endet es sofort.
set -u

LABEL=adventskalender.erinnerung
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/adventskalender-erinnerung.log"
SCRIPT="${0:A}"
REPO_DIR="${0:A:h:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

log() { print -r -- "$(date '+%F %T') $*" >> "$LOG"; }

jetzt() {
  local heute monat tag stunde anzahl versuch
  heute=$(TZ=Europe/Berlin date +%F)
  monat=$(TZ=Europe/Berlin date +%m)
  tag=$(TZ=Europe/Berlin date +%d)
  stunde=$(TZ=Europe/Berlin date +%H)

  # Ohne Türchen-Nummer schickt der Workflow außerhalb der Adventstage eine
  # Test-Mitteilung. Die soll Oma nicht am 25. Dezember bekommen.
  if (( 10#$monat != 12 || 10#$tag > 24 )); then
    log "Kein Adventstag, nichts zu tun."
    return 0
  fi
  # Wacht der Mac nachts auf, wartet die Erinnerung bis zum Morgen.
  if (( 10#$stunde < 6 || 10#$stunde >= 22 )); then
    log "Nachtruhe, nichts angestoßen."
    return 0
  fi

  cd "$REPO_DIR" || return 1
  # Nach dem Aufwachen ist das WLAN oft noch nicht da: bis zu zehn Minuten
  # lang alle 30 Sekunden neu versuchen.
  for versuch in {1..20}; do
    if anzahl=$(gh cache list --key "erinnerung-$heute" --json key --jq length 2>>"$LOG"); then
      if (( anzahl > 0 )); then
        log "Erinnerung für $heute ist schon raus."
        return 0
      fi
      if gh workflow run push.yml >>"$LOG" 2>&1; then
        log "Erinnerung für $heute angestoßen."
        return 0
      fi
    fi
    sleep 30
  done
  log "Aufgegeben nach $versuch Versuchen. Kein Netz, oder gh ist nicht angemeldet (gh auth status)?"
  return 1
}

einrichten() {
  mkdir -p "${PLIST:h}" "${LOG:h}"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key><string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
      <string>/bin/zsh</string>
      <string>$SCRIPT</string>
      <string>jetzt</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
      <key>Hour</key><integer>7</integer>
      <key>Minute</key><integer>13</integer>
    </dict>
    <key>StartInterval</key><integer>900</integer>
    <key>RunAtLoad</key><true/>
    <key>StandardOutPath</key><string>$LOG</string>
    <key>StandardErrorPath</key><string>$LOG</string>
  </dict>
</plist>
EOF
  plutil -lint "$PLIST" >/dev/null || return 1
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null
  launchctl bootstrap "gui/$UID" "$PLIST" || return 1
  print "Eingerichtet: $PLIST"
  print "Läuft um 7:13 Uhr, alle 15 Minuten, solange der Mac wach ist, und nach dem Anmelden."
  print "Gesendet wird nur vom 1. bis 24. Dezember zwischen 6 und 22 Uhr, einmal am Tag."
  print "Protokoll: $LOG"
}

entfernen() {
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null
  rm -f "$PLIST"
  print "Entfernt. Das Protokoll bleibt in $LOG."
}

case "${1:-}" in
  jetzt) jetzt ;;
  einrichten) einrichten ;;
  entfernen) entfernen ;;
  *) print "Aufruf: zsh scripts/erinnerung-mac.sh einrichten | entfernen | jetzt"; exit 1 ;;
esac

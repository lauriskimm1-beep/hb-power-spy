#!/bin/bash
# HB Power Spy : mise à jour automatique sur Mac.
#
# À lancer une seule fois. Ce script :
#   1. crée le dossier ~/HB-Power-Spy et y met l'extension (sous-dossier hb-power-spy) ;
#   2. installe une tâche qui regarde toutes les 30 minutes si une nouvelle version est publiée
#      sur GitHub et remplace alors les fichiers du dossier.
# L'extension se recharge ensuite toute seule dans le navigateur.
#
# Pour tout enlever :
#   launchctl unload ~/Library/LaunchAgents/com.hbpowerspy.update.plist
#   rm -rf ~/Library/LaunchAgents/com.hbpowerspy.update.plist ~/HB-Power-Spy
set -euo pipefail

DIR="${HBSPY_DIR:-$HOME/HB-Power-Spy}"
LABEL="com.hbpowerspy.update"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

mkdir -p "$DIR"

cat > "$DIR/update.sh" <<'UPDATE'
#!/bin/bash
# Télécharge la dernière version de l'extension et remplace les fichiers du dossier si elle a changé.
set -u
DIR="${HBSPY_DIR:-$HOME/HB-Power-Spy}"
EXT="$DIR/hb-power-spy"
# Two addresses for the same file: if one does not answer, the other is tried.
URLS="${HBSPY_URL:-https://raw.githubusercontent.com/lauriskimm1-beep/hb-power-spy/main/dist/HB-Power-Spy-extension.zip https://github.com/lauriskimm1-beep/hb-power-spy/raw/main/dist/HB-Power-Spy-extension.zip}"
LOG="$DIR/update.log"
say() { echo "$(date '+%Y-%m-%d %H:%M') $*" >> "$LOG"; }

TMP="$(mktemp -d)" || exit 0
trap 'rm -rf "$TMP"' EXIT

GOT=""
for U in $URLS; do
  if curl -fsSL --retry 2 --retry-delay 3 --max-time 180 -o "$TMP/ext.zip" "$U" 2> /dev/null; then GOT=1; break; fi
done
if [ -z "$GOT" ]; then
  say "pas de connexion, on réessaiera"
  # Typed by hand in a terminal: say it plainly instead of a curl error.
  [ -t 1 ] && echo "GitHub ne répond pas pour le moment (connexion, VPN ou proxy). Rien n'a changé ; réessayez dans quelques minutes."
  exit 0
fi
SUM="$(shasum -a 256 "$TMP/ext.zip" | cut -d' ' -f1)"
if [ -f "$DIR/.last" ] && [ "$(cat "$DIR/.last")" = "$SUM" ] && [ -f "$EXT/manifest.json" ]; then exit 0; fi

unzip -tq "$TMP/ext.zip" > /dev/null 2>&1 || { say "zip illisible, rien changé"; exit 0; }
unzip -q "$TMP/ext.zip" -d "$TMP/x" || { say "zip illisible, rien changé"; exit 0; }
NEW="$TMP/x/hb-power-spy"
[ -f "$NEW/manifest.json" ] || { say "zip inattendu, rien changé"; exit 0; }

mkdir -p "$EXT"
# Tous les fichiers d'abord, manifest.json en dernier : l'extension se recharge quand il change,
# donc elle ne voit jamais un dossier à moitié copié.
(cd "$NEW" && find . -type f ! -path ./manifest.json) | while IFS= read -r f; do
  mkdir -p "$EXT/$(dirname "$f")"
  cp "$NEW/$f" "$EXT/$f"
done
(cd "$EXT" && find . -type f) | while IFS= read -r f; do
  [ -f "$NEW/$f" ] || rm -f "$EXT/$f"
done
cp "$NEW/manifest.json" "$EXT/manifest.json"
echo "$SUM" > "$DIR/.last"
VER="$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$EXT/manifest.json" | head -1)"
say "extension mise à jour : v$VER"
# Garder le journal court.
tail -n 200 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
exit 0
UPDATE
chmod +x "$DIR/update.sh"

"$DIR/update.sh" < /dev/null
if [ ! -f "$DIR/hb-power-spy/manifest.json" ]; then
  echo "Le téléchargement n'a pas marché. Vérifiez la connexion Internet puis relancez la commande."
  exit 1
fi

if [ "${HBSPY_NO_AGENT:-}" != "1" ]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$DIR/update.sh</string></array>
  <key>StartInterval</key><integer>1800</integer>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
  launchctl unload "$PLIST" > /dev/null 2>&1 || true
  launchctl load -w "$PLIST"
  open "$DIR" > /dev/null 2>&1 || true
fi

VER="$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$DIR/hb-power-spy/manifest.json" | head -1)"
cat <<DONE

HB Power Spy v$VER est dans : $DIR/hb-power-spy
La mise à jour automatique est installée (vérification toutes les 30 minutes).

Dernière étape, une seule fois, dans Edge ou Chrome :
  1. Ouvrir edge://extensions (ou chrome://extensions) et activer "Mode développeur".
  2. Retirer l'ancienne HB Power Spy si elle est là.
  3. Cliquer "Charger l'élément décompressé" et choisir le dossier :
       $DIR/hb-power-spy
DONE

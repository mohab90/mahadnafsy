#!/usr/bin/env bash
# W2 (6 Dec 2026 review: «النشر: السيرفر شغال كـ root»). Runs the API, its worker and the staging API as an ordinary user instead of root, so a hole in
# the application cannot write over the system. Run ONCE on the server, as root, with the owner's yes for that run: it touches the WhatsApp web
# session folder and the secret files, and a wrong owner on either stops the app.
#
#   bash deploy/run-api-as-user.sh            # check only: what would change, every folder the API writes and its owner today; nothing is touched
#   bash deploy/run-api-as-user.sh --apply    # makes the user, hands it the folders, adds the systemd drop-in, restarts, checks /api/health;
#                                             # on a failed health check it takes the drop-in back out and restarts as before (root)
#   bash deploy/run-api-as-user.sh --undo     # back to root: removes the drop-ins and restarts (the folders may stay the user's; root reads them)
#
# deploy-release.sh hands each new release to the unit's user (it reads User= from systemd), so a release after this keeps working.
set -euo pipefail

RUN_AS=${RUN_AS:-mahad}
UNITS=(mahad-api mahad-api-worker mahad-api-staging mahad-api-staging-worker)
MODE=${1:-check}

unit_exists() { systemctl cat "$1" >/dev/null 2>&1; }
unit_env() { systemctl show -p Environment --value "$1" 2>/dev/null | tr ' ' '\n'; }
unit_dir() { systemctl show -p WorkingDirectory --value "$1" 2>/dev/null; }

# Every path a unit's process writes or must read: its folder, the folders its environment names (*_DIR, backups, the WhatsApp session), and the
# secret files (*_FILE).
paths_of() {
  local unit=$1 dir
  dir=$(unit_dir "$unit"); [ -n "$dir" ] && echo "$dir"
  unit_env "$unit" | grep -E '^[A-Z_]*(_DIR|_FILE)=' | cut -d= -f2-
  [ -f "$dir/.env" ] && grep -E '^[A-Z_]*_DIR=' "$dir/.env" | cut -d= -f2- | tr -d "\"'"
  echo "${MAHAD_BACKUP_DIR:-/var/backups/mahad-db}"
  # The folders the code writes by default when .env names none (lib/whatsappWeb.js, routes/imageProxy.js, lib/dbBackup.js, lib/courseDocuments.js).
  local fixed
  for fixed in /var/lib/mahad-api /var/cache/mahad /var/backups/mahad-db-app /var/lib/mahad; do [ -e "$fixed" ] && echo "$fixed"; done
}

echo "== units and the folders they use"
declare -A SEEN=()
for unit in "${UNITS[@]}"; do
  unit_exists "$unit" || continue
  echo "-- $unit (now User=$(systemctl show -p User --value "$unit"))"
  while read -r path; do
    [ -z "$path" ] || [ -n "${SEEN[$path]:-}" ] && continue
    SEEN[$path]=1
    if [ -e "$path" ]; then echo "   $(stat -c '%U:%G %a' "$path")  $path"; else echo "   (missing)  $path"; fi
  done < <(paths_of "$unit")
done

if [ "$MODE" = check ] || [ "$MODE" = "--check" ]; then
  echo; echo "check only: nothing changed. --apply hands the paths above to '$RUN_AS' and restarts each unit under it."
  exit 0
fi

health() { local port; port=$(unit_env "$1" | grep -E '^PORT=' | cut -d= -f2); port=${port:-3001}; sleep 9; curl -fsS --max-time 10 "http://127.0.0.1:$port/api/health" >/dev/null; }

if [ "$MODE" = --undo ]; then
  for unit in "${UNITS[@]}"; do
    unit_exists "$unit" || continue
    rm -f "/etc/systemd/system/$unit.service.d/10-run-as-user.conf"
  done
  systemctl daemon-reload
  for unit in "${UNITS[@]}"; do unit_exists "$unit" && systemctl is-active --quiet "$unit" && systemctl restart "$unit" && echo "restarted $unit as root"; done
  exit 0
fi

[ "$MODE" = --apply ] || { echo "unknown mode $MODE"; exit 2; }
id "$RUN_AS" >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin "$RUN_AS"
for path in "${!SEEN[@]}"; do
  [ -e "$path" ] || continue
  # systemd's credentials (LoadCredential) are a read-only mount it makes readable to the unit's User= itself.
  [[ "$path" == /run/credentials/* ]] && continue
  if [ -f "$path" ] && [[ "$path" == *secret* || "$path" == *SECRET* || "$path" == /etc/* ]]; then
    # A secret file stays root's; the user reads it through its group.
    chgrp "$RUN_AS" "$path"; chmod 640 "$path"
  else
    chown -R "$RUN_AS:$RUN_AS" "$path"
  fi
done
for unit in "${UNITS[@]}"; do
  unit_exists "$unit" || continue
  mkdir -p "/etc/systemd/system/$unit.service.d"
  printf '[Service]\nUser=%s\nGroup=%s\n' "$RUN_AS" "$RUN_AS" > "/etc/systemd/system/$unit.service.d/10-run-as-user.conf"
done
systemctl daemon-reload
for unit in "${UNITS[@]}"; do
  unit_exists "$unit" && systemctl is-active --quiet "$unit" || continue
  systemctl restart "$unit"
  case "$unit" in *worker) continue ;; esac
  if health "$unit"; then echo "$unit answers as $RUN_AS"; else
    echo "$unit did not answer as $RUN_AS: back to root"
    rm -f "/etc/systemd/system/$unit.service.d/10-run-as-user.conf"; systemctl daemon-reload; systemctl restart "$unit"
    unit_exists "$unit-worker" && rm -f "/etc/systemd/system/$unit-worker.service.d/10-run-as-user.conf" && systemctl daemon-reload && systemctl restart "$unit-worker"
    exit 1
  fi
done

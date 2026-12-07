#!/usr/bin/env bash
# Kemas kini AI Staff Assistant di server ke versi terbaru dari GitHub.
#
#   cd staff_assistant
#   sudo bash scripts/kemas-kini.sh
#
# Data dibackup dahulu. Versi baru dibina di folder berasingan; jika build atau permulaan gagal,
# versi lama terus digunakan.

set -Eeuo pipefail

REPO_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
[[ $EUID -eq 0 ]] || { echo "Jalankan dengan sudo: sudo bash scripts/kemas-kini.sh" >&2; exit 1; }
[[ -d $REPO_DIR/.git ]] || { echo "Folder $REPO_DIR bukan repo git." >&2; exit 1; }

echo "==> Muat turun versi terbaru"
PEMILIK=$(stat -c %U "$REPO_DIR")
SEBELUM=$(runuser -u "$PEMILIK" -- git -C "$REPO_DIR" rev-parse --short HEAD)
runuser -u "$PEMILIK" -- git -C "$REPO_DIR" pull --ff-only ||
  { echo "git pull gagal. Jika fail dalam repo ini diubah sendiri, jalankan: git -C $REPO_DIR stash" >&2; exit 1; }
SELEPAS=$(runuser -u "$PEMILIK" -- git -C "$REPO_DIR" rev-parse --short HEAD)
if [[ $SEBELUM == "$SELEPAS" ]]; then
  echo "  Sudah versi terbaru ($SELEPAS). Bina semula juga."
else
  echo "  $SEBELUM -> $SELEPAS"
  runuser -u "$PEMILIK" -- git -C "$REPO_DIR" log --oneline "$SEBELUM..$SELEPAS" | sed 's/^/    /'
fi

if [[ -x /etc/cron.daily/staff-assistant-backup ]]; then
  echo "==> Backup data"
  /etc/cron.daily/staff-assistant-backup && echo "  Disimpan dalam /var/backups/staff-assistant"
fi

# Skrip pemasangan (versi terbaru yang baru ditarik) melakukan build, pertukaran versi dan semakan.
exec bash "$REPO_DIR/scripts/pasang-server.sh" --kemas-kini

#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Skrip Update Aplikasi NetWatch NOC & Khalifa Billing System (Ubuntu Server)
# Penggunaan:
#   1. Update via Git        : sudo bash scripts/update.sh
#   2. Update via Arsip Offline (.tar.gz / .zip):
#      sudo bash scripts/update.sh /path/to/update-package.tar.gz
# ==============================================================================

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_NAME="${SERVICE_NAME:-netwatch-khalifa}"
BRANCH="${UPDATE_BRANCH:-main}"
ARCHIVE_PATH="${1:-}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_DIR="$APP_DIR/data/backups"

cd "$APP_DIR"
mkdir -p "$BACKUP_DIR"

echo "==> [1/5] Membuat backup database & konfigurasi sebelum update..."
if [ -f "$APP_DIR/data/netwatch.db" ]; then
  cp "$APP_DIR/data/netwatch.db" "$BACKUP_DIR/pre-update-${STAMP}.db"
  echo "    Backup SQLite tersimpan di: $BACKUP_DIR/pre-update-${STAMP}.db"
fi
if [ -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env" "$BACKUP_DIR/env-${STAMP}.bak"
fi

if [ -n "$ARCHIVE_PATH" ]; then
  echo "==> [2/5] Mengekstrak paket pembaruan dari: $ARCHIVE_PATH"
  if [ ! -f "$ARCHIVE_PATH" ]; then
    echo "ERROR: File arsip '$ARCHIVE_PATH' tidak ditemukan."
    exit 1
  fi
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  if [[ "$ARCHIVE_PATH" == *.zip ]]; then
    unzip -q "$ARCHIVE_PATH" -d "$TMP_DIR"
  else
    tar -xzf "$ARCHIVE_PATH" -C "$TMP_DIR"
  fi

  # Cari root folder yang berisi package.json
  SRC_ROOT="$TMP_DIR"
  if [ ! -f "$SRC_ROOT/package.json" ]; then
    SUBDIR="$(find "$TMP_DIR" -maxdepth 2 -name package.json -printf '%h\n' | head -n 1)"
    if [ -z "$SUBDIR" ]; then
      echo "ERROR: package.json tidak ditemukan di dalam arsip pembaruan."
      exit 1
    fi
    SRC_ROOT="$SUBDIR"
  fi

  # Salin source baru tanpa menimpa .env, data/, dan node_modules/
  rsync -a --delete \
    --exclude='.env' \
    --exclude='data/' \
    --exclude='node_modules/' \
    --exclude='.git/' \
    "$SRC_ROOT/" "$APP_DIR/"
  echo "    File aplikasi berhasil diperbarui dari arsip (data & .env dipertahankan)."
else
  echo "==> [2/5] Menarik pembaruan terbaru dari Git (origin/${BRANCH})..."
  REPO_URL="${REPO_URL:-https://github.com/joseph1285/netwatch.git}"
  if [ ! -d "$APP_DIR/.git" ]; then
    echo "ERROR: Direktori '$APP_DIR' bukan Git repository dan tidak ada file arsip yang diberikan."
    echo "       Gunakan: bash scripts/update.sh /path/to/release.tar.gz"
    exit 1
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    git remote add origin "$REPO_URL"
  fi
  git fetch origin "$BRANCH" --prune
  PRESERVE_DIR="$(mktemp -d)"
  [ -f "$APP_DIR/data/netwatch.db" ] && cp "$APP_DIR/data/netwatch.db" "$PRESERVE_DIR/netwatch.db"
  [ -f "$APP_DIR/data/.vault.key" ] && cp "$APP_DIR/data/.vault.key" "$PRESERVE_DIR/.vault.key"
  for rf in $(git ls-tree -r --name-only "origin/${BRANCH}" -- data/ 2>/dev/null || true); do
    if [ -e "$APP_DIR/$rf" ] && ! git ls-files --error-unmatch "$rf" >/dev/null 2>&1; then
      rm -f "$APP_DIR/$rf"
    fi
  done
  git pull --ff-only origin "$BRANCH"
  if [ -f "$PRESERVE_DIR/netwatch.db" ]; then
    mkdir -p "$APP_DIR/data"
    cp "$PRESERVE_DIR/netwatch.db" "$APP_DIR/data/netwatch.db"
  fi
  if [ -f "$PRESERVE_DIR/.vault.key" ]; then
    mkdir -p "$APP_DIR/data"
    cp "$PRESERVE_DIR/.vault.key" "$APP_DIR/data/.vault.key"
  fi
  rm -rf "$PRESERVE_DIR"
fi

echo "==> [3/5] Memasang / menyinkronkan dependensi npm..."
npm install --include=dev || npm install --include=dev --legacy-peer-deps

echo "==> [4/5] Menjalankan build produksi (Vite + TypeScript)..."
npm run build

echo "==> [5/5] Merestart layanan aplikasi..."
if systemctl list-unit-files | grep -q "^${SERVICE_NAME}\.service"; then
  sudo systemctl restart "$SERVICE_NAME"
  echo "    Layanan systemd '${SERVICE_NAME}' berhasil di-restart."
elif command -v pm2 >/dev/null 2>&1 && pm2 describe "$SERVICE_NAME" >/dev/null 2>&1; then
  pm2 restart "$SERVICE_NAME"
  echo "    Proses PM2 '${SERVICE_NAME}' berhasil di-restart."
else
  echo "    Tidak ditemukan service systemd/PM2 bernama '${SERVICE_NAME}'."
  echo "    Silakan restart proses server Anda secara manual (NODE_ENV=production npx tsx server.ts)."
fi

echo "==> Pembaruan aplikasi selesai!"

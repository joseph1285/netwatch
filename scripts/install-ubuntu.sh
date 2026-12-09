#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Skrip Instalasi Otomatis NetWatch NOC & Khalifa Billing System (Ubuntu 22.04/24.04)
# ==============================================================================

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_NAME="netwatch-khalifa"
APP_PORT="${APP_PORT:-2999}"
APP_USER="${SUDO_USER:-$USER}"

echo "==> [1/6] Memperbarui paket sistem & memasang dependensi dasar..."
sudo apt-get update -y
sudo apt-get install -y curl git build-essential python3 iputils-ping sqlite3 openssl ca-certificates gnupg

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  echo "==> [2/6] Memasang Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
else
  echo "==> [2/6] Node.js sudah terpasang: $(node -v)"
fi

cd "$APP_DIR"

echo "==> [3/6] Memasang dependensi aplikasi & build produksi..."
npm install --include=dev
npm run build

echo "==> [4/6] Menyiapkan file konfigurasi .env..."
if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  SESSION_SEC="$(openssl rand -hex 32)"
  CRED_KEY="$(openssl rand -hex 32)"
  sed -i "s|^PORT=.*|PORT=${APP_PORT}|" "$APP_DIR/.env"
  sed -i "s|^APP_URL=.*|APP_URL=\"http://localhost:${APP_PORT}\"|" "$APP_DIR/.env"
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=\"${SESSION_SEC}\"|" "$APP_DIR/.env"
  sed -i "s|^CREDENTIALS_ENCRYPTION_KEY=.*|CREDENTIALS_ENCRYPTION_KEY=\"${CRED_KEY}\"|" "$APP_DIR/.env"
  echo "    File .env baru telah dibuat dengan secret acak."
else
  echo "    File .env sudah ada, konfigurasi dipertahankan."
fi

REPO_URL="${REPO_URL:-https://github.com/joseph1285/netwatch.git}"
if [ -d "$APP_DIR/.git" ]; then
  if ! git remote get-url origin >/dev/null 2>&1; then
    git remote add origin "$REPO_URL" || true
  fi
else
  git init -b main >/dev/null 2>&1 || true
  git remote add origin "$REPO_URL" >/dev/null 2>&1 || true
fi

mkdir -p "$APP_DIR/data/backups" "$APP_DIR/data/wa_auth_khalifa"

# Izinkan ping ICMP tanpa root penuh bila perlu
if command -v setcap >/dev/null 2>&1; then
  sudo setcap cap_net_raw+ep "$(command -v ping)" 2>/dev/null || true
fi

echo "==> [5/6] Membuat layanan systemd (${SERVICE_NAME}.service)..."
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
sudo tee "$SERVICE_FILE" >/dev/null <<EOF
[Unit]
Description=NetWatch NOC & Khalifa Billing System
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PORT=${APP_PORT}
ExecStart=/usr/bin/npx tsx server.ts
Restart=always
RestartSec=3
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
sudo systemctl restart "$SERVICE_NAME"

echo "==> [6/6] Selesai!"
echo "    Status layanan : sudo systemctl status ${SERVICE_NAME}"
echo "    Log real-time  : sudo journalctl -u ${SERVICE_NAME} -f"
echo "    Akses web      : http://$(hostname -I | awk '{print $1}'):${APP_PORT}"

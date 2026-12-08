# NetWatch NOC & Khalifa Billing System

Platform terintegrasi untuk **Monitoring Jaringan NOC (MikroTik RouterOS, Linux Server, Latensi DNS/Sosmed, Topologi, Alert)** dan **Sistem Billing ISP Lengkap** (Manajemen Pelanggan & Paket PPPoE/Hotspot/IP Statis, Invoice Otomatis & Prorata, Pembayaran & Kas, Auto-Isolir MikroTik, FreeRADIUS, Notifikasi WhatsApp, serta Branding Perusahaan Editable).

---

## Fitur Utama

- **NetWatch NOC (Halaman Utama)**:
  - Dashboard NOC real-time (Network Latency di bagian atas, kustomisasi widget tampil/sembunyi).
  - Monitoring Router MikroTik (API / API-SSL / SNMP v2c / SNMP v3), total/aktif/nonaktif PPPoE, trafik per-interface, CPU/RAM/suhu.
  - Monitoring Linux Server (Node Exporter / SSH) & Latensi Target DNS/Sosmed (`1.1.1.1`, `8.8.8.8`, OpenDNS, Facebook, WhatsApp, YouTube, TikTok, Instagram).
  - Peta Topologi interaktif & manajemen Alert.
- **Khalifa Billing System**:
  - Dashboard Utama & Dashboard Billing real-time (omset, piutang, jatuh tempo, isolir).
  - Manajemen Pelanggan & Paket (Import/Export CSV/Excel, detail pelanggan, password terenkripsi).
  - Generator Invoice otomatis (awal bulan / tanggal pasang, prorata, anti-duplikat) + Cetak/Unduh PDF dengan logo bisnis.
  - Pembayaran, Kas & Laporan Keuangan.
  - Auto-Isolir & Auto-Buka Isolir MikroTik (PPPoE profile, Hotspot, Static Address-List) dengan fallback otomatis API <-> API-SSL.
  - WhatsApp Tagihan (Baileys QR / Cloud API) + template pesan yang dapat diedit.
  - Profil Bisnis & Logo (Nama Billing, Logo, Alamat, Email, No. WA, dan Footer editable).
  - **App Updater**: Cek & terapkan pembaruan aplikasi langsung dari panel web atau CLI Ubuntu.

---

## Prasyarat Server Lokal (Ubuntu 22.04 / 24.04 LTS)

- **OS**: Ubuntu Server 22.04 LTS atau 24.04 LTS (64-bit)
- **RAM / CPU**: Minimal 2 vCPU, 2 GB RAM (disarankan 4 GB RAM jika menjalankan WhatsApp Web/Baileys + ribuan pelanggan)
- **Disk**: Minimal 20 GB kosong
- **Runtime**: Node.js 22 LTS, `git`, `build-essential`, `iputils-ping`, `sqlite3`
- **Port Default**: `2999` (dapat diubah di `.env`, disarankan dipasang reverse proxy Nginx pada port `80`/`443`)

---

## Panduan Instalasi ke Server Lokal Ubuntu

### Cara 1: Instalasi Otomatis Menggunakan Skrip (`install-ubuntu.sh`)

1. Masuk ke server Ubuntu via SSH dan letakkan source code aplikasi (misal di `/opt/netwatch-khalifa`):
   ```bash
   sudo mkdir -p /opt/netwatch-khalifa
   sudo chown -R $USER:$USER /opt/netwatch-khalifa
   cd /opt/netwatch-khalifa

   # Jika dari Git repository:
   git clone <URL_REPOSITORY_ANDA> .
   ```
2. Jalankan skrip installer Ubuntu:
   ```bash
   sudo bash scripts/install-ubuntu.sh
   ```
   Skrip akan otomatis:
   - Memasang paket sistem (`curl`, `git`, `build-essential`, `iputils-ping`, `sqlite3`) dan **Node.js 22 LTS**.
   - Memasang dependensi npm dan menjalankan `npm run build`.
   - Membuat file `.env` dari `.env.example` dengan `PORT=2999` serta `SESSION_SECRET` dan `CREDENTIALS_ENCRYPTION_KEY` acak 64 karakter.
   - Membuat serta mengaktifkan systemd service `netwatch-khalifa.service`.

3. Cek status layanan:
   ```bash
   sudo systemctl status netwatch-khalifa
   ```
   Akses aplikasi melalui browser: `http://<IP_SERVER_UBUNTU>:2999`

---

### Cara 2: Instalasi Manual Langkah demi Langkah (Ubuntu)

#### 1. Update Sistem & Install Node.js 22 LTS
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git build-essential python3 iputils-ping sqlite3 openssl nginx

curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # pastikan v22.x
```

#### 2. Salin Aplikasi & Install Dependensi
```bash
sudo mkdir -p /opt/netwatch-khalifa
sudo chown -R $USER:$USER /opt/netwatch-khalifa
cd /opt/netwatch-khalifa
# Salin file project atau git clone ke direktori ini

npm install --include=dev
npm run build
```

#### 3. Konfigurasi File `.env`
```bash
cp .env.example .env
```
Generate 2 secret key acak:
```bash
openssl rand -hex 32
openssl rand -hex 32
```
Edit `.env`:
```bash
nano .env
```
Contoh isi `.env` untuk server lokal Ubuntu (mode standalone SQLite):
```env
PORT=2999
NODE_ENV=production
APP_URL="http://192.168.1.10:2999"

SESSION_SECRET="isi_dengan_hasil_openssl_rand_hex_32_pertama"
CREDENTIALS_ENCRYPTION_KEY="isi_dengan_hasil_openssl_rand_hex_32_kedua"

# Opsional: set password admin awal (jika dikosongkan, lihat log startup pertama atau gunakan kredensial default)
NETWATCH_ADMIN_PASSWORD="GantiPasswordKuat123!"

DB_CLIENT="sqlite"
SQLITE_PATH="./data/netwatch.db"
```
> **Opsional (Skala Besar > 5.000 pelanggan)**: Anda dapat mengubah `DB_CLIENT="postgres"` dan mengisi variabel `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, serta `REDIS_URL`.

#### 4. Jalankan dengan Systemd Service (Direkomendasikan)
Buat file `/etc/systemd/system/netwatch-khalifa.service`:
```ini
[Unit]
Description=NetWatch NOC & Khalifa Billing System
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/netwatch-khalifa
Environment=NODE_ENV=production
Environment=PORT=2999
ExecStart=/usr/bin/npx tsx server.ts
Restart=always
RestartSec=3
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW

[Install]
WantedBy=multi-user.target
```
> Sesuaikan `User=ubuntu` dengan username Linux Anda (cek dengan perintah `whoami`).

Aktifkan dan jalankan service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable netwatch-khalifa
sudo systemctl start netwatch-khalifa
sudo systemctl status netwatch-khalifa
```

#### 5. (Alternatif) Jalankan dengan PM2
```bash
sudo npm install -g pm2
cd /opt/netwatch-khalifa
NODE_ENV=production PORT=2999 pm2 start "npx tsx server.ts" --name netwatch-khalifa
pm2 save
pm2 startup
```

#### 6. Konfigurasi Reverse Proxy Nginx (Port 80 / Domain)
Buat file `/etc/nginx/sites-available/netwatch-khalifa`:
```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 80;
    server_name billing.ispanda.id; # ganti dengan IP atau domain Anda

    client_max_body_size 10M;

    location /socket.io/ {
        proxy_pass http://127.0.0.1:2999/socket.io/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400s;
    }

    location / {
        proxy_pass http://127.0.0.1:2999;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
Aktifkan konfigurasi Nginx:
```bash
sudo ln -s /etc/nginx/sites-available/netwatch-khalifa /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```
Jika menggunakan domain publik dan HTTPS SSL gratis:
```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d billing.ispanda.id
```

#### 7. Konfigurasi Firewall Ubuntu (`ufw`)
```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# Buka port 2999 hanya jika diakses langsung tanpa Nginx:
sudo ufw allow 2999/tcp
sudo ufw enable
```

---

### Cara 3: Instalasi Menggunakan Docker Compose (PostgreSQL + TimescaleDB + Redis + Nginx)

```bash
cp .env.example .env
# Edit .env dan pastikan SESSION_SECRET, CREDENTIALS_ENCRYPTION_KEY, PGPASSWORD terisi
docker compose up -d --build
```
Aplikasi otomatis berjalan di port `80` (via Nginx ke kontainer port `2999`).

---

## Catatan Koneksi MikroTik API (IP Lokal maupun IP Publik)

Jika menghubungkan MikroTik lewat **IP Publik** (misal port custom `8585`, `8728`, atau `8729`) dan muncul pesan **`Connection closed`**, pastikan konfigurasi berikut di router MikroTik Anda:

1. **Periksa `/ip service` -> `Available From`**:
   ```rsc
   /ip service print
   ```
   Pastikan service `api` atau `api-ssl` dalam keadaan aktif (`enabled`), port sesuai (misal `8585`), dan kolom **`address` (`Available From`)** kosong (`0.0.0.0/0`) atau sudah menyertakan **IP server Ubuntu/aplikasi** Anda:
   ```rsc
   /ip service set api port=8585 address=IP_SERVER_ANDA
   # atau izinkan dari mana saja lalu batasi di /ip firewall filter:
   /ip service set api port=8585 address=""
   ```
   *(Di dalam form Tambah/Edit Router pada aplikasi, IP Outbound Server ditampilkan secara otomatis agar mudah disalin).*
2. **Firewall Input / NAT Port Forwarding**:
   Pastikan rule `/ip firewall filter` chain `input` mengizinkan TCP ke port API (`8585`/`8728`/`8729`) dari IP server aplikasi.

---

## Cara Memperbarui Aplikasi (Update Feature)

Aplikasi sudah menyediakan **2 cara pembaruan** yang aman dengan **backup database otomatis sebelum update**:

### A. Update Langsung Melalui Antarmuka Web (UI)
1. Login sebagai **Super Admin**.
2. Buka menu sidebar **Pengaturan → Update Aplikasi**.
3. Pada panel **Sumber Repository Pembaruan (Git)**:
   - Masukkan URL Repository Git Anda (HTTPS/SSH) dan nama branch (misal `main`).
   - Klik **Simpan Konfigurasi** (atau **Hubungkan Folder ke Git Origin** jika server diinstal dari arsip non-Git).
4. Klik tombol **Cek Pembaruan** untuk melihat daftar commit versi terbaru.
5. Pastikan centang **Buat backup otomatis database sebelum update** aktif, lalu klik **Backup & Update Aplikasi Sekarang**.
6. Setelah proses `git pull` → `npm install` → `npm run build` selesai sukses, klik tombol **Restart Layanan** (systemd/PM2 akan otomatis menghidupkan ulang proses server dengan versi terbaru).

### B. Update Melalui Terminal Ubuntu (CLI — Git maupun Arsip Offline `.tar.gz`/`.zip`)

1. **Jika server memakai Git**:
   ```bash
   cd /opt/netwatch-khalifa
   sudo bash scripts/update.sh
   ```
2. **Jika server offline / tanpa Git (menggunakan file rilis `.tar.gz` atau `.zip`)**:
   ```bash
   cd /opt/netwatch-khalifa
   sudo bash scripts/update.sh /tmp/khalifa-release-baru.tar.gz
   ```
   Skrip `scripts/update.sh` otomatis:
   - Membackup database (`data/backups/pre-update-*.db`) dan `.env`.
   - Memperbarui file aplikasi **tanpa menghapus `.env` maupun folder `data/`**.
   - Menjalankan `npm install --include=dev` dan `npm run build`.
   - Merestart layanan `systemd` (`netwatch-khalifa`) atau `PM2` secara otomatis.

---

## Lokasi Data Penting & Backup

- Database SQLite (mode default): `./data/netwatch.db`
- Folder Backup Otomatis & Manual: `./data/backups/`
- Konfigurasi Lingkungan: `./.env`
- Cek log layanan Ubuntu:
  ```bash
  sudo journalctl -u netwatch-khalifa -n 100 --no-pager
  ```

# NetWatch NOC & Khalifa Billing System

Platform operasional ISP / RT-RW Net terintegrasi untuk **Monitoring Jaringan NOC (MikroTik RouterOS, Linux Server, Latensi DNS/Sosmed, Topologi, Alert)** dan **Sistem Billing ISP Lengkap** berbasis PostgreSQL / SQLite.

Repository resmi GitHub: **https://github.com/joseph1285/netwatch**

---

## Fitur Utama

### 1. NetWatch NOC (Halaman Utama)
- Dashboard NOC real-time (Network Latency target DNS & sosial media: `1.1.1.1`, `8.8.8.8`, OpenDNS, Facebook, WhatsApp, YouTube, TikTok, Instagram).
- Monitoring Router MikroTik (API / API-SSL / SNMP v2c / SNMP v3), trafik per-interface, CPU/RAM/suhu, dan session monitor.
- Monitoring Linux Server (Node Exporter / SSH), Peta Topologi, serta Alert Engine.

### 2. Khalifa Billing & Infrastruktur ISP
- **Manajemen Pelanggan & Paket**:
  - Edit paket serta arsip otomatis (*soft-archive*) untuk paket yang terhubung riwayat pelanggan/invoice.
  - Export **Excel `.xlsx`** berformat profesional (ExcelJS) dengan pilihan **Semua** atau **Sesuai Filter Aktif** (header navy bold, autofilter, freeze pane, format teks untuk nomor WA/IP/MAC, format Rupiah, tanpa mengekspor password/secret).
  - Import Excel/CSV & detail pelanggan terenkripsi AES-256-GCM.
- **Sinkronisasi PPPoE MikroTik Non-Destruktif**:
  - Sinkronisasi **tidak pernah membuat atau menimpa** data nama, WA, alamat, paket, atau rekening pelanggan.
  - Username PPPoE yang belum terdaftar ditampung sebagai daftar *Belum Terhubung* untuk dikaitkan secara manual ke pelanggan yang ada, lengkap dengan log hasil sinkronisasi.
- **Keuangan & Manajemen Rekening / Kas**:
  - CRUD rekening bank / QRIS / kas tunai, pengaturan rekening default, arsip otomatis jika memiliki riwayat transaksi, validasi rekening aktif pada pembayaran & kas keluar, serta filter laporan keuangan per rekening.
- **WhatsApp Multi-Device (Baileys) & Rate Limiter**:
  - Integrasi langsung `@whiskeysockets/baileys` dengan QR Code scannable, regenerasi QR, penyimpanan kredensial sesi di `./data/wa_auth_khalifa`, dan auto-restore saat server restart.
  - **Rate Limiting & Anti-Blokir**: Pengaturan ukuran batch, jeda antar pesan/batch, batas kirim per menit/jam/hari, jam operasional kirim otomatis, *cooldown* resend per invoice, retry otomatis, serta tombol Jeda/Lanjutkan & Hentikan Antrean.
- **Infrastruktur Fiber (ODC/ODP) & Peta Jaringan Satelit**:
  - Manajemen ODC & ODP Fiber dengan kalkulasi kapasitas & sisa port otomatis serta penautan pelanggan/port ONT.
  - Peta interaktif Leaflet tampilan Satelit (default koordinat `-6.348053709394679, 106.27596062079027`) mendukung Esri World Imagery, Mapbox Satellite (token disimpan terenkripsi & diproxy lewat server), atau URL Tile Custom, beserta fitur klik/drag pin koordinat ODC/ODP/Pelanggan.
- **Integrasi GenieACS (TR-069 / ONT)**:
  - Koneksi aman ke NBI GenieACS dengan kredensial terenkripsi, uji koneksi, sinkronisasi perangkat non-destruktif, penautan ONT ke pelanggan, dan ubah SSID/Password WiFi pelanggan dari panel admin + audit log.
- **Portal Pelanggan Mandiri (`/portal`)**:
  - Halaman mobile-first terpisah tanpa login admin: cek status layanan, paket, tagihan & riwayat pembayaran, nomor rekening transfer ISP, informasi perangkat ONT/WiFi, serta ubah SSID/Password WiFi mandiri.
  - Mendukung mode autentikasi **PIN atau OTP WhatsApp**, **Hanya PIN**, atau **Hanya OTP WhatsApp** dengan token sesi terisolasi dan proteksi brute-force.

---

## Prasyarat Server Ubuntu (22.04 / 24.04 LTS)

- **OS**: Ubuntu Server 22.04 LTS atau 24.04 LTS (64-bit)
- **RAM / CPU**: Minimal 2 vCPU, 2 GB RAM (disarankan 4 GB RAM)
- **Runtime**: Node.js 22 LTS, `git`, `build-essential`, `iputils-ping`, `sqlite3`
- **Port Default**: `2999` (disarankan di belakang Nginx Reverse Proxy port `80` / `443`)

---

## Panduan Instalasi Plug & Play (Ubuntu Server)

### Langkah 1 — Clone Repository GitHub & Jalankan Installer

```bash
sudo mkdir -p /opt/netwatch-khalifa
sudo chown -R $USER:$USER /opt/netwatch-khalifa
git clone https://github.com/joseph1285/netwatch.git /opt/netwatch-khalifa
cd /opt/netwatch-khalifa
sudo bash scripts/install-ubuntu.sh
```

Skrip `scripts/install-ubuntu.sh` otomatis akan:
1. Memasang dependensi sistem & **Node.js 22 LTS**.
2. Memasang paket npm (`npm install --include=dev`) dan membangun aplikasi (`npm run build`).
3. Menyiapkan `.env` dari `.env.example` (`PORT=2999`, `GIT_UPDATE_REPO_URL="https://github.com/joseph1285/netwatch.git"`, serta `SESSION_SECRET` & `CREDENTIALS_ENCRYPTION_KEY` acak).
4. Membuat direktori persisten `data/backups` dan `data/wa_auth_khalifa`.
5. Mengaktifkan systemd service `netwatch-khalifa.service` agar otomatis berjalan di boot.

### Langkah 2 — Cek Status & Login Pertama

```bash
sudo systemctl status netwatch-khalifa
sudo journalctl -u netwatch-khalifa -n 60 --no-pager
```

Buka browser:
- Panel Admin NOC & Billing: `http://<IP_SERVER_UBUNTU>:2999`
- Portal Pelanggan Mandiri: `http://<IP_SERVER_UBUNTU>:2999/portal`

---

## Cara Memperbarui Aplikasi (Update Plug & Play)

### A. Update via Terminal Ubuntu (CLI)
```bash
cd /opt/netwatch-khalifa
sudo bash scripts/update.sh
```
Skrip otomatis membackup database (`data/backups/pre-update-*.db`), `.env`, dan sesi WhatsApp (`data/wa_auth_khalifa`), menarik commit terbaru dari `https://github.com/joseph1285/netwatch.git`, menjalankan `npm install --include=dev && npm run build`, lalu me-restart layanan systemd/PM2.

### B. Update Langsung dari Web Admin
1. Login sebagai **Super Admin** → buka **Khalifa Billing → Pengaturan → Update Aplikasi**.
2. Repository default sudah mengarah ke `https://github.com/joseph1285/netwatch.git` (branch `main`).
3. Klik **Cek Pembaruan** → pastikan backup otomatis aktif → klik **Backup & Update Aplikasi Sekarang** → klik **Restart Layanan**.

---

## Nginx Reverse Proxy (Rekomendasi Produksi HTTPS)

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 80;
    server_name billing.ispanda.id;
    client_max_body_size 15M;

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

---

## Troubleshooting Penting

1. **MikroTik API `Connection closed` lewat IP Publik**:
   Pastikan pada MikroTik `/ip service` kolom `Available From` kosong (`""`) atau menyertakan IP publik server aplikasi Anda (terlihat otomatis di modal Edit Router), dan rule firewall `input` mengizinkan port API (`8728`/`8729`/`8585`).
2. **QR WhatsApp Tidak Terbaca / Putus**:
   Klik **Buat QR Baru** di **Pengaturan WhatsApp** untuk membersihkan auth state lama lalu scan ulang melalui menu *Perangkat Tertaut* di WhatsApp ponsel.
3. **Lokasi Data Persisten**:
   - Database SQLite: `./data/netwatch.db`
   - Kredensial WhatsApp Baileys: `./data/wa_auth_khalifa/`
   - Snapshot Backup: `./data/backups/`
   - Konfigurasi Environment: `./.env`

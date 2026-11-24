# NetWatch — Architecture & Technical Decisions

## 1. On-Premise Service-Oriented Architecture
NetWatch runs fully on-premise with zero external cloud dependencies:
- **Reverse Proxy (`nginx:1.27-alpine`)**: Terminates HTTP traffic on port 80 and proxies `/api/*` and WebSocket `/socket.io/` upgrades to the Node.js runtime on port 3000.
- **Application Server (`server.ts`)**: Node.js 22 + Express REST API + Socket.IO Real-time Event Service + Asynchronous Monitoring Workers.
- **Database (`PostgreSQL 16 + TimescaleDB`)**: Relational configuration/RBAC tables paired with time-series hypertables (`device_metrics`, `interface_metrics`, `ping_metrics`), compression after 7 days, and automated 30-day retention policies. Embedded `node:sqlite` mode is also supported for zero-dependency single-node execution.
- **Cache & Job Queue (`Redis 7` via `ioredis`)**: Coordinates monitoring job dispatch, alert cooldown state, and asynchronous notification queues (Telegram & SMTP), with graceful in-memory fallback in single-node deployments.

## 2. Monitoring Collectors
- **ICMP Engine (`src/server/collectors/icmp.ts`)**: Parameterized `execFile('ping', ...)` with strict IPv4/IPv6/hostname validation, configurable intervals, timeouts, retries, consecutive failure gating (preventing single-packet false positives), and automatic recovery detection.
- **MikroTik Collector (`src/server/collectors/mikrotik.ts`)**: Native RouterOS Binary API / API-SSL TCP client (ports 8728/8729) + `net-snmp` SNMP v2c/v3 collector with 64-bit/32-bit counter delta bandwidth math, counter wrap/reset handling, and reboot detection.
- **Linux Server Collector (`src/server/collectors/linux.ts`)**: Prometheus Node Exporter (`/metrics`) parser, non-root `ssh2` remote collector, and local `/proc` host telemetry collector.

## 3. Security & Credential Vault
- **Encrypted Credentials (`src/server/crypto.ts`)**: All device passwords, SSH private keys, SNMP communities/passphrases, Telegram tokens, and SMTP credentials are encrypted at rest with AES-256-GCM.
- **Authentication & RBAC**: Scrypt-hashed passwords with timing-safe comparison, HMAC-SHA256 bearer sessions kept in memory, and granular role-based permissions (`super_admin`, `operator`, `viewer`).

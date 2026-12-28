import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { db } from '../db/index.ts';
import { decryptSecret, encryptSecret } from '../crypto.ts';
import { requireAuth, requirePermission, writeAuditLog, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  ipv4ToInt,
  parseCidrList,
  proxyHttpRequestOverGateway,
  testSocks5Proxy,
  validateTargetIpAllowed,
  type GatewayProxyConfig,
} from '../billing/socks5Proxy.ts';

interface OntGatewaySettingsRow {
  id: number;
  enabled: number;
  mode: 'socks5' | 'direct';
  socks_host: string;
  socks_port: number;
  socks_username: string;
  socks_password_enc: string;
  allowed_server_ip: string;
  default_protocol: 'http' | 'https';
  default_port: number;
  default_https_port: number;
  allowed_cidrs: string;
  session_ttl_minutes: number;
  allow_insecure_tls: number;
  timeout_ms: number;
  last_test_at: string | null;
  last_test_status: string;
  last_test_message: string;
  updated_at: string;
}

interface OntRemoteSession {
  token: string;
  userId: number;
  username: string;
  label: string;
  targetIp: string;
  targetPort: number;
  protocol: 'http' | 'https';
  createdAt: number;
  expiresAt: number;
  hits: number;
}

const activeSessions = new Map<string, OntRemoteSession>();
const MAX_ACTIVE_SESSIONS = 100;
const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

// Periodic expired session sweep
setInterval(() => {
  const now = Date.now();
  for (const [token, s] of activeSessions.entries()) {
    if (s.expiresAt <= now) activeSessions.delete(token);
  }
}, 60_000).unref();

function escapeHtml(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function getGatewaySettingsRow(): Promise<OntGatewaySettingsRow> {
  const row = await db.queryOne<OntGatewaySettingsRow>('SELECT * FROM ont_gateway_settings WHERE id = 1');
  if (row) return row;
  return {
    id: 1,
    enabled: 0,
    mode: 'socks5',
    socks_host: '',
    socks_port: 1080,
    socks_username: '',
    socks_password_enc: '',
    allowed_server_ip: '172.16.16.15',
    default_protocol: 'http',
    default_port: 80,
    default_https_port: 443,
    allowed_cidrs: '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10',
    session_ttl_minutes: 30,
    allow_insecure_tls: 1,
    timeout_ms: 12000,
    last_test_at: null,
    last_test_status: 'untested',
    last_test_message: '',
    updated_at: new Date().toISOString(),
  };
}

function serializeSettings(row: OntGatewaySettingsRow) {
  return {
    enabled: Boolean(row.enabled),
    mode: row.mode === 'direct' ? 'direct' : 'socks5',
    socks_host: row.socks_host || '',
    socks_port: Number(row.socks_port || 1080),
    socks_username: row.socks_username || '',
    has_socks_password: Boolean(row.socks_password_enc),
    allowed_server_ip: row.allowed_server_ip || '172.16.16.15',
    default_protocol: row.default_protocol === 'https' ? 'https' : 'http',
    default_port: Number(row.default_port || 80),
    default_https_port: Number(row.default_https_port || 443),
    allowed_cidrs: row.allowed_cidrs || '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10',
    session_ttl_minutes: Number(row.session_ttl_minutes || 30),
    allow_insecure_tls: Boolean(row.allow_insecure_tls ?? 1),
    timeout_ms: Number(row.timeout_ms || 12000),
    last_test_at: row.last_test_at || null,
    last_test_status: row.last_test_status || 'untested',
    last_test_message: row.last_test_message || '',
  };
}

function buildProxyConfig(row: OntGatewaySettingsRow): GatewayProxyConfig {
  return {
    mode: row.mode === 'direct' ? 'direct' : 'socks5',
    socksHost: String(row.socks_host || '').trim(),
    socksPort: Math.max(1, Math.min(65535, Number(row.socks_port || 1080))),
    socksUsername: row.socks_username ? String(row.socks_username).trim() : undefined,
    socksPassword: row.socks_password_enc ? decryptSecret(row.socks_password_enc) : undefined,
    allowInsecureTls: Boolean(row.allow_insecure_tls ?? 1),
    timeoutMs: Math.max(3000, Math.min(25000, Number(row.timeout_ms || 12000))),
  };
}

function readRawRequestBody(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      resolve(Buffer.alloc(0));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BODY_BYTES) {
        reject(new Error('Body request terlalu besar (>4 MB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks, total)));
    req.on('error', reject);
  });
}

// --- Authenticated Management API Router ---
export const ontGatewayApiRouter = Router();
ontGatewayApiRouter.use(requireAuth);

ontGatewayApiRouter.get('/billing/ont-gateway/settings', requirePermission('customers:read'), async (_req, res) => {
  const row = await getGatewaySettingsRow();
  res.json(serializeSettings(row));
});

ontGatewayApiRouter.put('/billing/ont-gateway/settings', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const existing = await getGatewaySettingsRow();
  const b = req.body || {};

  const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : existing.enabled;
  const mode: 'socks5' | 'direct' = b.mode === 'direct' ? 'direct' : b.mode === 'socks5' ? 'socks5' : existing.mode;
  const socksHost = b.socks_host !== undefined ? String(b.socks_host || '').trim() : existing.socks_host;
  const socksPort =
    b.socks_port !== undefined ? Math.max(1, Math.min(65535, Math.round(Number(b.socks_port || 1080)))) : existing.socks_port;
  const socksUsername =
    b.socks_username !== undefined ? String(b.socks_username || '').trim().slice(0, 120) : existing.socks_username;
  const socksPasswordEnc =
    b.socks_password && String(b.socks_password).length > 0
      ? encryptSecret(String(b.socks_password))
      : b.clear_socks_password
        ? ''
        : existing.socks_password_enc;

  const allowedServerIp =
    b.allowed_server_ip !== undefined ? String(b.allowed_server_ip || '').trim() : existing.allowed_server_ip;
  if (allowedServerIp && ipv4ToInt(allowedServerIp) === null) {
    res.status(400).json({ error: 'Format IP Server Billing tidak valid (contoh: 172.16.16.15)' });
    return;
  }

  if (mode === 'socks5' && enabled && !socksHost) {
    res.status(400).json({ error: 'Host/IP gateway SOCKS5 wajib diisi saat gateway diaktifkan' });
    return;
  }

  const defaultProtocol: 'http' | 'https' =
    b.default_protocol === 'https' ? 'https' : b.default_protocol === 'http' ? 'http' : existing.default_protocol;
  const defaultPort =
    b.default_port !== undefined ? Math.max(1, Math.min(65535, Math.round(Number(b.default_port || 80)))) : existing.default_port;
  const defaultHttpsPort =
    b.default_https_port !== undefined
      ? Math.max(1, Math.min(65535, Math.round(Number(b.default_https_port || 443))))
      : existing.default_https_port;

  const rawCidrs = b.allowed_cidrs !== undefined ? String(b.allowed_cidrs || '') : existing.allowed_cidrs;
  const validCidrs = parseCidrList(rawCidrs);
  if (validCidrs.length === 0) {
    res.status(400).json({ error: 'Masukkan minimal 1 subnet CIDR IP PPPoE yang valid (contoh: 10.0.0.0/8)' });
    return;
  }

  const sessionTtlMinutes =
    b.session_ttl_minutes !== undefined
      ? Math.max(5, Math.min(120, Math.round(Number(b.session_ttl_minutes || 30))))
      : existing.session_ttl_minutes;
  const allowInsecureTls =
    b.allow_insecure_tls !== undefined ? (b.allow_insecure_tls ? 1 : 0) : existing.allow_insecure_tls;
  const timeoutMs =
    b.timeout_ms !== undefined ? Math.max(3000, Math.min(25000, Math.round(Number(b.timeout_ms || 12000)))) : existing.timeout_ms;

  await db.run(
    `UPDATE ont_gateway_settings SET
       enabled = $1,
       mode = $2,
       socks_host = $3,
       socks_port = $4,
       socks_username = $5,
       socks_password_enc = $6,
       allowed_server_ip = $7,
       default_protocol = $8,
       default_port = $9,
       default_https_port = $10,
       allowed_cidrs = $11,
       session_ttl_minutes = $12,
       allow_insecure_tls = $13,
       timeout_ms = $14,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [
      enabled,
      mode,
      socksHost,
      socksPort,
      socksUsername,
      socksPasswordEnc,
      allowedServerIp || '172.16.16.15',
      defaultProtocol,
      defaultPort,
      defaultHttpsPort,
      validCidrs.join(','),
      sessionTtlMinutes,
      allowInsecureTls,
      timeoutMs,
    ]
  );

  await writeAuditLog(
    req,
    'UPDATE_ONT_GATEWAY_SETTINGS',
    'ont_gateway',
    1,
    `Gateway ONT ${enabled ? 'aktif' : 'nonaktif'} · mode=${mode} · socks=${socksHost}:${socksPort} · server=${allowedServerIp}`
  );

  const updated = await getGatewaySettingsRow();
  res.json(serializeSettings(updated));
});

ontGatewayApiRouter.post('/billing/ont-gateway/test', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  const saved = await getGatewaySettingsRow();
  const b = req.body || {};

  const proxyHost = b.socks_host !== undefined && String(b.socks_host).trim() ? String(b.socks_host).trim() : saved.socks_host;
  const proxyPort = b.socks_port !== undefined ? Number(b.socks_port || 1080) : saved.socks_port;
  const username = b.socks_username !== undefined ? String(b.socks_username || '').trim() : saved.socks_username;
  const password =
    b.socks_password && String(b.socks_password).length > 0
      ? String(b.socks_password)
      : saved.socks_password_enc
        ? decryptSecret(saved.socks_password_enc)
        : '';

  const testTargetIp = String(b.test_target_ip || '').trim();
  const testTargetPort = Number(b.test_target_port || saved.default_port || 80);
  if (testTargetIp) {
    const cidrs = b.allowed_cidrs !== undefined ? String(b.allowed_cidrs) : saved.allowed_cidrs;
    const ipCheck = validateTargetIpAllowed(testTargetIp, cidrs);
    if (!ipCheck.ok) {
      res.status(400).json({ ok: false, durationMs: 0, message: ipCheck.reason });
      return;
    }
  }

  const result = await testSocks5Proxy({
    proxyHost,
    proxyPort,
    username: username || undefined,
    password: password || undefined,
    testTargetIp: testTargetIp || undefined,
    testTargetPort: testTargetIp ? testTargetPort : undefined,
    timeoutMs: Math.min(10000, Number(saved.timeout_ms || 8000)),
  });

  await db.run(
    `UPDATE ont_gateway_settings SET
       last_test_at = $1,
       last_test_status = $2,
       last_test_message = $3,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [new Date().toISOString(), result.ok ? 'ok' : 'error', result.message.slice(0, 400)]
  );

  await writeAuditLog(req, 'TEST_ONT_GATEWAY', 'ont_gateway', 1, result.message.slice(0, 200));
  res.json(result);
});

ontGatewayApiRouter.post('/billing/ont-gateway/session', requirePermission('customers:read'), async (req: AuthenticatedRequest, res) => {
  const settings = await getGatewaySettingsRow();
  if (!settings.enabled) {
    res.status(400).json({
      error: 'Gateway Remote ONT belum diaktifkan. Buka menu Remote ONT Gateway untuk mengaktifkan & mengatur SOCKS5 port 1080.',
    });
    return;
  }
  if (settings.mode === 'socks5' && !String(settings.socks_host || '').trim()) {
    res.status(400).json({
      error: 'Host/IP gateway SOCKS5 belum diisi di pengaturan Remote ONT Gateway.',
    });
    return;
  }

  const b = req.body || {};
  const rawIp = String(b.ip || b.targetIp || '').trim();
  const check = validateTargetIpAllowed(rawIp, settings.allowed_cidrs);
  if (!check.ok) {
    res.status(400).json({ error: check.reason || 'IP target tidak valid' });
    return;
  }

  const protocol: 'http' | 'https' =
    b.protocol === 'https'
      ? 'https'
      : b.protocol === 'http'
        ? 'http'
        : settings.default_protocol === 'https'
          ? 'https'
          : 'http';

  const fallbackPort = protocol === 'https' ? Number(settings.default_https_port || 443) : Number(settings.default_port || 80);
  const rawPort = b.port !== undefined && b.port !== '' ? Number(b.port) : fallbackPort;
  const targetPort = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : fallbackPort;
  const label = String(b.label || check.normalizedIp).trim().slice(0, 80);

  // Cap concurrent active sessions gracefully
  if (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldest = Array.from(activeSessions.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) activeSessions.delete(oldest.token);
  }

  const now = Date.now();
  const ttlMs = Math.max(5, Math.min(120, Number(settings.session_ttl_minutes || 30))) * 60_000;
  const token = crypto.randomBytes(24).toString('base64url');
  const session: OntRemoteSession = {
    token,
    userId: Number(req.auth?.userId || 0),
    username: String(req.auth?.username || 'admin'),
    label,
    targetIp: check.normalizedIp,
    targetPort,
    protocol,
    createdAt: now,
    expiresAt: now + ttlMs,
    hits: 0,
  };
  activeSessions.set(token, session);

  await writeAuditLog(
    req,
    'OPEN_ONT_REMOTE_SESSION',
    'ont_gateway',
    check.normalizedIp,
    `Remote ${protocol.toUpperCase()}://${check.normalizedIp}:${targetPort} (${label}) via ${settings.mode === 'socks5' ? `SOCKS5 ${settings.socks_host}:${settings.socks_port}` : 'direct LAN'}`
  );

  res.status(201).json({
    token,
    url: `/ont-remote/${token}/`,
    label: session.label,
    targetIp: session.targetIp,
    port: session.targetPort,
    protocol: session.protocol,
    mode: settings.mode,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
});

ontGatewayApiRouter.get('/billing/ont-gateway/sessions', requirePermission('customers:read'), async (req: AuthenticatedRequest, res) => {
  const now = Date.now();
  const canManageAll = Boolean(
    req.auth?.roles?.includes('super_admin') || req.auth?.permissions?.includes('settings:manage')
  );
  const list = Array.from(activeSessions.values())
    .filter((s) => s.expiresAt > now && (canManageAll || s.userId === Number(req.auth?.userId || 0)))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((s) => ({
      token: s.token,
      label: s.label,
      username: s.username,
      targetIp: s.targetIp,
      port: s.targetPort,
      protocol: s.protocol,
      createdAt: new Date(s.createdAt).toISOString(),
      expiresAt: new Date(s.expiresAt).toISOString(),
      hits: s.hits,
    }));
  res.json({ items: list });
});

ontGatewayApiRouter.delete('/billing/ont-gateway/sessions/:token', requirePermission('customers:read'), async (req: AuthenticatedRequest, res) => {
  const token = String(req.params.token || '');
  const existing = activeSessions.get(token);
  if (!existing) {
    res.json({ ok: true });
    return;
  }
  const canManageAll = Boolean(
    req.auth?.roles?.includes('super_admin') || req.auth?.permissions?.includes('settings:manage')
  );
  if (!canManageAll && existing.userId !== Number(req.auth?.userId || 0)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menutup sesi ini' });
    return;
  }
  activeSessions.delete(token);
  res.json({ ok: true });
});

// --- Opaque-Token Reverse Proxy Router (mounted at /ont-remote BEFORE express.json()) ---
export const ontGatewayProxyRouter = Router();

ontGatewayProxyRouter.all(/^\/([A-Za-z0-9_-]{24,64})(\/.*)?$/, async (req, res) => {
  const match = req.path.match(/^\/([A-Za-z0-9_-]{24,64})(\/.*)?$/);
  const token = match?.[1] || '';
  const session = activeSessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) activeSessions.delete(token);
    res
      .status(401)
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="font-family:system-ui;background:#181226;color:#f4effa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="max-width:420px;text-align:center;padding:24px;border:1px solid #2b223d;border-radius:12px"><h2 style="margin:0 0 8px">Sesi Remote Berakhir</h2><p style="font-size:13px;color:#9d8fb5">Sesi akses modem sudah kedaluwarsa atau ditutup. Silakan klik tombol Remote ulang dari halaman NetWatch.</p></div></body></html>`
      );
    return;
  }

  const subPath = match?.[2];
  if (!subPath) {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.redirect(302, `/ont-remote/${token}/${qs}`);
    return;
  }

  session.hits += 1;
  const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const pathAndQuery = `${subPath}${qs}`;
  const sessionPrefix = `/ont-remote/${token}`;

  try {
    const settings = await getGatewaySettingsRow();
    if (!settings.enabled) {
      res.status(503).type('text/plain; charset=utf-8').send('Gateway Remote ONT sedang dinonaktifkan.');
      return;
    }
    const reqBody = await readRawRequestBody(req);
    const proxied = await proxyHttpRequestOverGateway({
      config: buildProxyConfig(settings),
      protocol: session.protocol,
      targetIp: session.targetIp,
      targetPort: session.targetPort,
      pathAndQuery,
      method: req.method,
      requestHeaders: req.headers,
      requestBody: reqBody,
      sessionPrefix,
    });

    res.status(proxied.statusCode);
    for (const [k, v] of Object.entries(proxied.headers)) {
      res.setHeader(k, v);
    }
    res.send(proxied.body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal terhubung ke modem ONT.';
    res
      .status(502)
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="font-family:system-ui;background:#181226;color:#f4effa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="max-width:480px;text-align:center;padding:24px;border:1px solid #4c1d24;background:#2a1219;border-radius:12px"><h2 style="margin:0 0 8px;color:#fda4af">Tidak Dapat Membuka Modem</h2><p style="font-size:13px;margin:0 0 10px">${escapeHtml(session.protocol.toUpperCase())}://${escapeHtml(session.targetIp)}:${session.targetPort}</p><p style="font-size:12px;color:#e5d5da;word-break:break-word">${escapeHtml(msg)}</p><p style="font-size:11px;color:#b59aa3;margin-top:12px">Coba ganti protokol (HTTP / HTTPS) atau port (80 / 443 / 8080) di NetWatch, dan pastikan remote web di ONT serta SOCKS5 port 1080 aktif.</p><div style="margin-top:16px"><a href="" style="display:inline-block;padding:8px 16px;background:#9333ea;color:#fff;text-decoration:none;border-radius:10px;font-size:12px;font-weight:600">Coba Lagi</a></div></div></body></html>`
      );
  }
});

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';

export interface Socks5Options {
  proxyHost: string;
  proxyPort: number;
  username?: string;
  password?: string;
  targetHost: string;
  targetPort: number;
  timeoutMs?: number;
}

export interface GatewayProxyConfig {
  mode: 'socks5' | 'direct';
  socksHost: string;
  socksPort: number;
  socksUsername?: string;
  socksPassword?: string;
  allowInsecureTls: boolean;
  timeoutMs?: number;
}

export function ipv4ToInt(ip: string): number | null {
  const parts = String(ip || '').trim().split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = (num << 8) + n;
  }
  return num >>> 0;
}

export function isIpInCidr(ip: string, cidr: string): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return false;
  const trimmed = String(cidr || '').trim();
  if (!trimmed) return false;
  const [baseStr, prefixStr] = trimmed.split('/');
  const baseInt = ipv4ToInt(baseStr);
  if (baseInt === null) return false;
  const prefix = prefixStr !== undefined ? Number(prefixStr) : 32;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  if (prefix === 0) return true;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const ALWAYS_BLOCKED_CIDRS = [
  '0.0.0.0/8',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

export function parseCidrList(raw: string | undefined): string[] {
  return String(raw || '')
    .split(/[,;\s\n]+/)
    .map((s) => s.trim())
    .filter((s) => {
      if (!s) return false;
      const [base, prefix] = s.split('/');
      if (ipv4ToInt(base) === null) return false;
      if (prefix !== undefined) {
        const n = Number(prefix);
        if (!Number.isInteger(n) || n < 1 || n > 32) return false;
      }
      return true;
    });
}

export function validateTargetIpAllowed(
  ip: string,
  allowedCidrsRaw: string
): { ok: boolean; normalizedIp: string; reason?: string } {
  const normalizedIp = String(ip || '').trim();
  if (ipv4ToInt(normalizedIp) === null) {
    return { ok: false, normalizedIp, reason: 'Format IP target tidak valid (harus IPv4, contoh: 10.10.1.25)' };
  }
  for (const blocked of ALWAYS_BLOCKED_CIDRS) {
    if (isIpInCidr(normalizedIp, blocked)) {
      return { ok: false, normalizedIp, reason: `IP target ${normalizedIp} diblokir demi keamanan (loopback/link-local/multicast).` };
    }
  }
  const allowedList = parseCidrList(allowedCidrsRaw);
  if (allowedList.length === 0) {
    return { ok: false, normalizedIp, reason: 'Daftar subnet IP PPPoE yang diizinkan belum dikonfigurasi.' };
  }
  const matched = allowedList.some((cidr) => isIpInCidr(normalizedIp, cidr));
  if (!matched) {
    return {
      ok: false,
      normalizedIp,
      reason: `IP target ${normalizedIp} berada di luar subnet PPPoE yang diizinkan (${allowedList.join(', ')}).`,
    };
  }
  return { ok: true, normalizedIp };
}

class SocketByteReader {
  private socket: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private pending: {
    count: number;
    resolve: (buf: Buffer) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private closed = false;
  private fatalErr: Error | null = null;

  constructor(socket: net.Socket) {
    this.socket = socket;
    this.socket.on('data', this.onData);
    this.socket.on('error', this.onError);
    this.socket.on('close', this.onClose);
  }

  private onData = (chunk: Buffer) => {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    this.tryResolve();
  };

  private onError = (err: Error) => {
    this.fatalErr = err;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.reject(err);
    }
  };

  private onClose = () => {
    this.closed = true;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.reject(this.fatalErr || new Error('Koneksi SOCKS5 ditutup lebih awal'));
    }
  };

  private tryResolve() {
    if (!this.pending) return;
    if (this.buffer.length >= this.pending.count) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      const out = this.buffer.subarray(0, p.count);
      this.buffer = this.buffer.subarray(p.count);
      p.resolve(out);
    }
  }

  readExact(count: number, timeoutMs: number): Promise<Buffer> {
    if (this.buffer.length >= count) {
      const out = this.buffer.subarray(0, count);
      this.buffer = this.buffer.subarray(count);
      return Promise.resolve(out);
    }
    if (this.fatalErr) return Promise.reject(this.fatalErr);
    if (this.closed) return Promise.reject(new Error('Koneksi SOCKS5 ditutup lebih awal'));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending) {
          this.pending = null;
          reject(new Error('Timeout membaca respons SOCKS5'));
        }
      }, timeoutMs);
      this.pending = { count, resolve, reject, timer };
    });
  }

  detach() {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
    this.socket.off('data', this.onData);
    this.socket.off('error', this.onError);
    this.socket.off('close', this.onClose);
    if (this.buffer.length > 0) {
      this.socket.pause();
      this.socket.unshift(this.buffer);
      this.buffer = Buffer.alloc(0);
    }
  }
}

function buildSocks5Address(host: string): Buffer {
  const ipInt = ipv4ToInt(host);
  if (ipInt !== null) {
    return Buffer.from([
      0x01,
      (ipInt >>> 24) & 0xff,
      (ipInt >>> 16) & 0xff,
      (ipInt >>> 8) & 0xff,
      ipInt & 0xff,
    ]);
  }
  const hostBuf = Buffer.from(host, 'ascii');
  if (hostBuf.length > 255) throw new Error('Hostname target terlalu panjang');
  return Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
}

async function performHandshakeWithReader(
  socket: net.Socket,
  reader: SocketByteReader,
  username: string | undefined,
  password: string | undefined,
  timeoutMs: number
): Promise<void> {
  const hasAuth = Boolean(username && username.length > 0);
  // Offer NO AUTH (0x00), plus USER/PASS (0x02) if credentials provided
  const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
  socket.write(greeting);

  const methodResp = await reader.readExact(2, timeoutMs);
  if (methodResp[0] !== 0x05) {
    throw new Error('Server gateway tidak merespons protokol SOCKS5 yang valid');
  }
  const selectedMethod = methodResp[1];
  if (selectedMethod === 0xff) {
    throw new Error('Server SOCKS5 menolak metode autentikasi yang dikirim');
  }
  if (selectedMethod === 0x02) {
    if (!hasAuth) {
      throw new Error('Server SOCKS5 meminta username & password');
    }
    const uBuf = Buffer.from(username || '', 'utf8');
    const pBuf = Buffer.from(password || '', 'utf8');
    if (uBuf.length > 255 || pBuf.length > 255) {
      throw new Error('Username/password SOCKS5 melebihi batas 255 byte');
    }
    const authPkt = Buffer.concat([
      Buffer.from([0x01, uBuf.length]),
      uBuf,
      Buffer.from([pBuf.length]),
      pBuf,
    ]);
    socket.write(authPkt);
    const authResp = await reader.readExact(2, timeoutMs);
    if (authResp[0] !== 0x01 || authResp[1] !== 0x00) {
      throw new Error('Autentikasi username/password SOCKS5 gagal');
    }
  } else if (selectedMethod !== 0x00) {
    throw new Error(`Metode autentikasi SOCKS5 tidak didukung (0x${selectedMethod.toString(16)})`);
  }
}

export async function performSocks5Handshake(
  socket: net.Socket,
  username: string | undefined,
  password: string | undefined,
  timeoutMs: number
): Promise<void> {
  const reader = new SocketByteReader(socket);
  try {
    await performHandshakeWithReader(socket, reader, username, password, timeoutMs);
  } finally {
    reader.detach();
  }
}

export async function openSocks5Socket(opts: Socks5Options): Promise<net.Socket> {
  const timeoutMs = Math.max(2000, Math.min(25000, opts.timeoutMs ?? 12000));
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect({ host: opts.proxyHost, port: opts.proxyPort });
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error(`Timeout menghubungi gateway SOCKS5 ${opts.proxyHost}:${opts.proxyPort}`));
    }, timeoutMs);
    s.once('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Gagal terhubung ke SOCKS5 ${opts.proxyHost}:${opts.proxyPort}: ${err.message}`));
    });
  });

  const reader = new SocketByteReader(socket);
  try {
    await performHandshakeWithReader(socket, reader, opts.username, opts.password, timeoutMs);
    const addrBuf = buildSocks5Address(opts.targetHost);
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(opts.targetPort, 0);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrBuf, portBuf]));

    const replyHead = await reader.readExact(4, timeoutMs);
    if (replyHead[0] !== 0x05) {
      throw new Error('Respons CONNECT SOCKS5 tidak valid');
    }
    const rep = replyHead[1];
    if (rep !== 0x00) {
      const reasons: Record<number, string> = {
        0x01: 'kesalahan umum server SOCKS5',
        0x02: 'koneksi ditolak oleh aturan ACL/firewall gateway',
        0x03: 'jaringan target tidak terjangkau',
        0x04: 'host/modem target tidak terjangkau',
        0x05: 'koneksi ditolak oleh modem target (port tertutup?)',
        0x06: 'TTL kedaluwarsa',
        0x07: 'perintah tidak didukung',
        0x08: 'tipe alamat tidak didukung',
      };
      throw new Error(`SOCKS5 gagal ke ${opts.targetHost}:${opts.targetPort} (${reasons[rep] || `kode 0x${rep.toString(16)}`})`);
    }
    const atyp = replyHead[3];
    if (atyp === 0x01) {
      await reader.readExact(6, timeoutMs); // 4 IPv4 + 2 port
    } else if (atyp === 0x04) {
      await reader.readExact(18, timeoutMs); // 16 IPv6 + 2 port
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1, timeoutMs);
      await reader.readExact(lenBuf[0] + 2, timeoutMs);
    }
    reader.detach();
    return socket;
  } catch (err) {
    reader.detach();
    socket.destroy();
    throw err;
  }
}

export async function testSocks5Proxy(params: {
  proxyHost: string;
  proxyPort: number;
  username?: string;
  password?: string;
  testTargetIp?: string;
  testTargetPort?: number;
  timeoutMs?: number;
}): Promise<{ ok: boolean; durationMs: number; message: string }> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(2000, Math.min(15000, params.timeoutMs ?? 8000));
  const proxyHost = String(params.proxyHost || '').trim();
  const proxyPort = Number(params.proxyPort || 1080);

  if (!proxyHost) {
    return { ok: false, durationMs: 0, message: 'Host/IP gateway SOCKS5 wajib diisi.' };
  }
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) {
    return { ok: false, durationMs: 0, message: 'Port SOCKS5 harus antara 1 sampai 65535.' };
  }

  try {
    if (params.testTargetIp) {
      const tPort = Math.max(1, Math.min(65535, Number(params.testTargetPort || 80)));
      const sock = await openSocks5Socket({
        proxyHost,
        proxyPort,
        username: params.username,
        password: params.password,
        targetHost: params.testTargetIp,
        targetPort: tPort,
        timeoutMs,
      });
      sock.destroy();
      const durationMs = Date.now() - startedAt;
      return {
        ok: true,
        durationMs,
        message: `Tunnel SOCKS5 ${proxyHost}:${proxyPort} → ${params.testTargetIp}:${tPort} berhasil (${durationMs} ms).`,
      };
    }

    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect({ host: proxyHost, port: proxyPort });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new Error(`Timeout menghubungi gateway SOCKS5 ${proxyHost}:${proxyPort}`));
      }, timeoutMs);
      s.once('connect', () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Gagal terhubung ke SOCKS5 ${proxyHost}:${proxyPort}: ${err.message}`));
      });
    });

    try {
      await performSocks5Handshake(socket, params.username, params.password, timeoutMs);
    } finally {
      socket.destroy();
    }

    const durationMs = Date.now() - startedAt;
    return {
      ok: true,
      durationMs,
      message: `Handshake SOCKS5 ke ${proxyHost}:${proxyPort} berhasil (${durationMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : 'Gagal menguji koneksi SOCKS5.',
    };
  }
}

const MAX_REWRITE_BYTES = 4 * 1024 * 1024;
const MAX_PASSTHROUGH_BYTES = 8 * 1024 * 1024;

function escapeRegexLiteral(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeBodyBuffer(raw: Buffer, contentEncoding: string | undefined): Buffer {
  const enc = String(contentEncoding || '').toLowerCase();
  try {
    if (enc.includes('gzip')) return zlib.gunzipSync(raw);
    if (enc.includes('deflate')) return zlib.inflateSync(raw);
    if (enc.includes('br')) return zlib.brotliDecompressSync(raw);
  } catch {
    // Fallback to raw if decompression fails
  }
  return raw;
}

function rewriteModemUrls(
  body: string,
  contentType: string,
  prefix: string,
  targetIp: string,
  targetPort: number
): string {
  const escapedIp = escapeRegexLiteral(targetIp);
  // Rewrite explicit absolute URLs pointing to the target modem itself
  const originWithPortRe = new RegExp(
    `https?:\\/\\/${escapedIp}(?::${targetPort})?(?=\\/|["'\\s>\\);,]|$)`,
    'gi'
  );
  const originAnyDefaultPortRe = new RegExp(
    `https?:\\/\\/${escapedIp}(?::(?:80|443))?(?=\\/|["'\\s>\\);,]|$)`,
    'gi'
  );

  let out = body.replace(originWithPortRe, prefix).replace(originAnyDefaultPortRe, prefix);
  const lowerCt = contentType.toLowerCase();

  if (lowerCt.includes('text/html') || lowerCt.includes('xhtml')) {
    // Rewrite root-relative HTML attributes (href="/...", src="/...", action="/...", url="/...")
    out = out.replace(
      /\b(href|src|action|data-src|formaction)\s*=\s*(["'])\/(?!\/|ont-remote\/)/gi,
      `$1=$2${prefix}/`
    );
    // Rewrite unquoted href=/foo, src=/foo, action=/foo
    out = out.replace(
      /\b(href|src|action)\s*=\s*\/(?!\/|ont-remote\/)/gi,
      `$1=${prefix}/`
    );
    // Rewrite CSS url(/...)
    out = out.replace(
      /url\(\s*(["']?)\/(?!\/|ont-remote\/)/gi,
      `url($1${prefix}/`
    );
    // Rewrite meta http-equiv="refresh" url=/...
    out = out.replace(
      /(content\s*=\s*["'][^"']*url\s*=\s*)\/(?!\/|ont-remote\/)/gi,
      `$1${prefix}/`
    );
    // Rewrite inline location redirects in modem scripts (window.*, document.*, or bare location.*)
    out = out.replace(
      /(^|[^.\w$])((?:(?:window|top|self|parent|document)\.)?location(?:\.href)?\s*=\s*|(?:(?:window|top|self|parent|document)\.)?location\.(?:replace|assign)\s*\(\s*)(["'])\/(?!\/|ont-remote\/)/gi,
      `$1$2$3${prefix}/`
    );

    // Inject lightweight fetch/XHR path-prefix shim so modem AJAX logins work through the session prefix
    const safePrefixJson = JSON.stringify(prefix);
    const shim = `<script>(function(){var P=${safePrefixJson};function r(u){if(typeof u!=='string')return u;if(u.indexOf('//')===0)return u;if(u.charAt(0)==='/'&&u.indexOf(P+'/')!==0&&u!==P)return P+u;return u;}if(window.fetch){var _f=window.fetch;window.fetch=function(i,n){if(typeof i==='string')return _f.call(this,r(i),n);return _f.call(this,i,n);};}if(window.XMLHttpRequest){var _o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);if(typeof u==='string')a[1]=r(u);return _o.apply(this,a);};}})();</script>`;
    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b[^>]*>/i, (m) => `${m}${shim}`);
    } else {
      out = `${shim}${out}`;
    }
  } else if (lowerCt.includes('text/css')) {
    out = out.replace(
      /url\(\s*(["']?)\/(?!\/|ont-remote\/)/gi,
      `url($1${prefix}/`
    );
  } else if (lowerCt.includes('javascript') || lowerCt.includes('ecmascript')) {
    out = out.replace(
      /(^|[^.\w$])((?:(?:window|top|self|parent|document)\.)?location(?:\.href)?\s*=\s*|(?:(?:window|top|self|parent|document)\.)?location\.(?:replace|assign)\s*\(\s*)(["'])\/(?!\/|ont-remote\/)/gi,
      `$1$2$3${prefix}/`
    );
  }

  return out;
}

function rewriteLocationHeader(
  loc: string,
  prefix: string,
  targetIp: string,
  targetPort: number
): string {
  const trimmed = String(loc || '').trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith(`${prefix}/`) || trimmed === prefix) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return `${prefix}${trimmed}`;
  }
  const escapedIp = escapeRegexLiteral(targetIp);
  const re = new RegExp(`^https?:\\/\\/${escapedIp}(?::(?:${targetPort}|80|443))?(\\/.*)?$`, 'i');
  const m = trimmed.match(re);
  if (m) {
    return `${prefix}${m[1] || '/'}`;
  }
  return trimmed;
}

function rewriteSetCookies(cookies: string[] | string | undefined, prefix: string): string[] {
  if (!cookies) return [];
  const arr = Array.isArray(cookies) ? cookies : [cookies];
  return arr.map((cookie) => {
    const cleaned = cookie
      .replace(/;\s*domain=[^;]*/gi, '')
      .replace(/;\s*path=[^;]*/gi, '')
      .replace(/;\s*secure\b/gi, '')
      .replace(/;\s*samesite=[^;]*/gi, '');
    return `${cleaned}; Path=${prefix}/; SameSite=Lax`;
  });
}

export interface ProxiedResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
}

export async function proxyHttpRequestOverGateway(params: {
  config: GatewayProxyConfig;
  protocol: 'http' | 'https';
  targetIp: string;
  targetPort: number;
  pathAndQuery: string;
  method: string;
  requestHeaders: Record<string, string | string[] | undefined>;
  requestBody: Buffer;
  sessionPrefix: string;
}): Promise<ProxiedResponse> {
  const timeoutMs = Math.max(3000, Math.min(25000, params.config.timeoutMs ?? 15000));
  const targetHostHeader =
    (params.protocol === 'http' && params.targetPort === 80) ||
    (params.protocol === 'https' && params.targetPort === 443)
      ? params.targetIp
      : `${params.targetIp}:${params.targetPort}`;

  const fwdHeaders: Record<string, string | string[]> = {};
  const hopByHop = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'host',
    'origin',
    'referer',
    'accept-encoding',
    'content-length',
  ]);
  for (const [k, v] of Object.entries(params.requestHeaders)) {
    const lk = k.toLowerCase();
    if (hopByHop.has(lk) || v === undefined) continue;
    fwdHeaders[k] = v;
  }
  fwdHeaders.Host = targetHostHeader;
  fwdHeaders.Connection = 'close';
  fwdHeaders['Accept-Encoding'] = 'identity';
  if (params.requestHeaders.referer && typeof params.requestHeaders.referer === 'string') {
    const base = `${params.protocol}://${targetHostHeader}`;
    const idx = params.requestHeaders.referer.indexOf(params.sessionPrefix);
    if (idx >= 0) {
      const rest = params.requestHeaders.referer.slice(idx + params.sessionPrefix.length) || '/';
      fwdHeaders.Referer = `${base}${rest.startsWith('/') ? rest : `/${rest}`}`;
    } else {
      fwdHeaders.Referer = `${base}/`;
    }
  }
  if (params.requestBody.length > 0) {
    fwdHeaders['Content-Length'] = String(params.requestBody.length);
  }

  let baseSocket: net.Socket | undefined;
  if (params.config.mode === 'socks5') {
    baseSocket = await openSocks5Socket({
      proxyHost: params.config.socksHost,
      proxyPort: params.config.socksPort,
      username: params.config.socksUsername,
      password: params.config.socksPassword,
      targetHost: params.targetIp,
      targetPort: params.targetPort,
      timeoutMs,
    });
  }

  class HttpTunnelAgent extends http.Agent {
    createConnection(): net.Socket {
      if (baseSocket) return baseSocket;
      return net.connect({ host: params.targetIp, port: params.targetPort });
    }
  }

  class HttpsTunnelAgent extends https.Agent {
    createConnection(): net.Socket {
      if (baseSocket) {
        return tls.connect({
          socket: baseSocket,
          servername: undefined,
          rejectUnauthorized: !params.config.allowInsecureTls,
        });
      }
      return tls.connect({
        host: params.targetIp,
        port: params.targetPort,
        rejectUnauthorized: !params.config.allowInsecureTls,
      });
    }
  }

  const agent =
    params.protocol === 'https'
      ? new HttpsTunnelAgent({ keepAlive: false, maxSockets: 1 })
      : new HttpTunnelAgent({ keepAlive: false, maxSockets: 1 });

  const clientMod = params.protocol === 'https' ? https : http;

  return new Promise<ProxiedResponse>((resolve, reject) => {
    let settled = false;
    const req = clientMod.request(
      {
        host: params.targetIp,
        port: params.targetPort,
        path: params.pathAndQuery.startsWith('/') ? params.pathAndQuery : `/${params.pathAndQuery}`,
        method: params.method,
        headers: fwdHeaders,
        agent,
        timeout: timeoutMs,
      },
      (upRes) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const ct = String(upRes.headers['content-type'] || '');
        const isText =
          ct.includes('text/html') ||
          ct.includes('text/css') ||
          ct.includes('javascript') ||
          ct.includes('ecmascript') ||
          ct.includes('xhtml');
        const cap = isText ? MAX_REWRITE_BYTES : MAX_PASSTHROUGH_BYTES;

        upRes.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > cap) {
            if (!settled) {
              settled = true;
              req.destroy();
              reject(new Error('Respons modem terlalu besar untuk diteruskan melalui gateway'));
            }
            return;
          }
          chunks.push(chunk);
        });

        upRes.on('end', () => {
          if (settled) return;
          settled = true;

          const rawBuf = Buffer.concat(chunks, total);
          const decoded = decodeBodyBuffer(rawBuf, upRes.headers['content-encoding']);
          const outHeaders: Record<string, string | string[]> = {};

          const dropResp = new Set([
            'content-length',
            'content-encoding',
            'transfer-encoding',
            'connection',
            'keep-alive',
            'x-frame-options',
            'content-security-policy',
            'content-security-policy-report-only',
            'strict-transport-security',
            'set-cookie',
            'location',
          ]);

          for (const [k, v] of Object.entries(upRes.headers)) {
            if (dropResp.has(k.toLowerCase()) || v === undefined) continue;
            outHeaders[k] = v;
          }

          if (typeof upRes.headers.location === 'string') {
            outHeaders.Location = rewriteLocationHeader(
              upRes.headers.location,
              params.sessionPrefix,
              params.targetIp,
              params.targetPort
            );
          }

          const rewrittenCookies = rewriteSetCookies(upRes.headers['set-cookie'], params.sessionPrefix);
          if (rewrittenCookies.length > 0) {
            outHeaders['Set-Cookie'] = rewrittenCookies;
          }

          let finalBody = decoded;
          if (isText && decoded.length > 0) {
            const rewritten = rewriteModemUrls(
              decoded.toString('utf8'),
              ct,
              params.sessionPrefix,
              params.targetIp,
              params.targetPort
            );
            finalBody = Buffer.from(rewritten, 'utf8');
          }

          outHeaders['Content-Length'] = String(finalBody.length);
          outHeaders['Cache-Control'] = 'no-store';
          resolve({
            statusCode: upRes.statusCode || 502,
            headers: outHeaders,
            body: finalBody,
          });
        });
      }
    );

    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      req.destroy();
      baseSocket?.destroy();
      reject(new Error(`Timeout menunggu respons dari modem ${params.targetIp}:${params.targetPort}`));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      baseSocket?.destroy();
      reject(new Error(`Gagal menghubungi modem ${params.targetIp}:${params.targetPort}: ${err.message}`));
    });

    if (params.requestBody.length > 0) {
      req.write(params.requestBody);
    }
    req.end();
  });
}

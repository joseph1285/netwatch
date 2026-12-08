import net from 'node:net';
import tls from 'node:tls';
import https from 'node:https';
import crypto from 'node:crypto';
import snmp from 'net-snmp';
import { isValidTargetHost } from '../crypto.ts';

let cachedOutboundIp: { ip: string | null; checkedAt: number } = { ip: null, checkedAt: 0 };

export async function getServerOutboundPublicIp(): Promise<string | null> {
  if (Date.now() - cachedOutboundIp.checkedAt < 5 * 60_000 && cachedOutboundIp.ip) {
    return cachedOutboundIp.ip;
  }
  const fetchIp = (url: string) =>
    new Promise<string | null>((resolve) => {
      const req = https.get(url, { timeout: 1800 }, (res) => {
        let body = '';
        res.on('data', (c) => {
          body += String(c);
          if (body.length > 256) req.destroy();
        });
        res.on('end', () => {
          const trimmed = body.trim();
          if (net.isIP(trimmed)) resolve(trimmed);
          else {
            try {
              const parsed = JSON.parse(trimmed) as { ip?: string };
              resolve(parsed.ip && net.isIP(parsed.ip) ? parsed.ip : null);
            } catch {
              resolve(null);
            }
          }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    });

  const ip = (await fetchIp('https://api.ipify.org?format=json')) || (await fetchIp('https://ifconfig.me/ip'));
  cachedOutboundIp = { ip, checkedAt: Date.now() };
  return ip;
}

export interface CollectedInterface {
  ifIndex: number;
  name: string;
  ifType: string;
  macAddress: string;
  speedBps: number;
  adminStatus: string;
  operStatus: string;
  rxBytes: number;
  txBytes: number;
  rxPackets: number;
  txPackets: number;
  rxErrors: number;
  txErrors: number;
  rxDrops: number;
  txDrops: number;
}

export interface CollectedPppoeUser {
  username: string;
  service: string;
  profile: string;
  status: 'active' | 'inactive';
  disabled: boolean;
  ipAddress: string;
  callerId: string;
  uptime: string;
  lastLoggedOut: string;
  comment: string;
}

export interface MikroTikPppoeSummary {
  collected: boolean;
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  users: CollectedPppoeUser[];
}

export interface MikroTikTelemetry {
  identity: string;
  model: string;
  routerOsVersion: string;
  boardName: string;
  serialNumber: string;
  uptimeSeconds: number;
  cpuLoad: number | null;
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  ramUsagePct: number | null;
  cpuTempC: number | null;
  interfaces: CollectedInterface[];
  pppoe: MikroTikPppoeSummary;
  warnings: string[];
}

export interface MikroTikCredentials {
  host: string;
  protocol: 'routeros_api' | 'routeros_api_ssl' | 'snmp_v2c' | 'snmp_v3';
  port?: number;
  username?: string;
  password?: string;
  snmpCommunity?: string;
  snmpV3SecurityLevel?: 'noAuthNoPriv' | 'authNoPriv' | 'authPriv';
  snmpV3AuthProto?: 'MD5' | 'SHA';
  snmpV3AuthPass?: string;
  snmpV3PrivProto?: 'DES' | 'AES';
  snmpV3PrivPass?: string;
}

// Parse RouterOS uptime string like "3w2d04:12:55" or "15m30s"
export function parseRouterOsUptime(raw: string): number {
  if (!raw) return 0;
  let seconds = 0;
  const weeks = raw.match(/(\d+)w/);
  const days = raw.match(/(\d+)d/);
  const hours = raw.match(/(\d+)h/);
  const mins = raw.match(/(\d+)m/);
  const secs = raw.match(/(\d+)s/);
  if (weeks) seconds += Number(weeks[1]) * 604800;
  if (days) seconds += Number(days[1]) * 86400;
  if (hours) seconds += Number(hours[1]) * 3600;
  if (mins) seconds += Number(mins[1]) * 60;
  if (secs) seconds += Number(secs[1]);
  const hms = raw.match(/(\d+):(\d+):(\d+)$/);
  if (hms) {
    seconds += Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  }
  return seconds;
}

// Encode RouterOS API word length
function encodeWord(word: string): Buffer {
  const data = Buffer.from(word, 'utf8');
  const len = data.length;
  let lenBuf: Buffer;
  if (len < 0x80) {
    lenBuf = Buffer.from([len]);
  } else if (len < 0x4000) {
    const v = len | 0x8000;
    lenBuf = Buffer.from([(v >> 8) & 0xff, v & 0xff]);
  } else if (len < 0x200000) {
    const v = len | 0xc00000;
    lenBuf = Buffer.from([(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  } else if (len < 0x10000000) {
    const v = len | 0xe0000000;
    lenBuf = Buffer.from([(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  } else {
    lenBuf = Buffer.from([0xf0, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }
  return Buffer.concat([lenBuf, data]);
}

function encodeSentence(words: string[]): Buffer {
  const parts = words.map(encodeWord);
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

export class RouterOsApiClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private pendingResolve: ((sentences: string[][]) => void) | null = null;
  private pendingReject: ((err: Error) => void) | null = null;
  private currentSentences: string[][] = [];
  private currentWords: string[] = [];
  private useTls = false;
  private targetLabel = '';
  public closedImmediately = false;
  private receivedAnySentence = false;

  async connect(host: string, port: number, useTls: boolean, timeoutMs = 8000): Promise<void> {
    this.useTls = useTls;
    this.targetLabel = `${host}:${port}`;
    this.closedImmediately = false;
    this.receivedAnySentence = false;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const sock = useTls
        ? tls.connect({
            host,
            port,
            servername: net.isIP(host) === 0 ? host : undefined,
            rejectUnauthorized: false,
            minVersion: 'TLSv1',
            ciphers: 'DEFAULT:@SECLEVEL=0',
            timeout: timeoutMs,
          })
        : net.connect({ host, port, timeout: timeoutMs });

      this.socket = sock;

      const failConnect = (err: Error) => {
        if (settled) return;
        settled = true;
        sock.setTimeout(0);
        sock.destroy();
        reject(this.formatSocketError(err));
      };

      const onTimeout = () => {
        failConnect(
          new Error(
            `TCP connection timeout to ${this.targetLabel} (check public IP, firewall input rule, or NAT port forwarding)`
          )
        );
      };

      sock.once('error', failConnect);
      sock.once('timeout', onTimeout);
      sock.once(useTls ? 'secureConnect' : 'connect', () => {
        if (settled) return;
        settled = true;
        sock.removeListener('error', failConnect);
        sock.removeListener('timeout', onTimeout);
        sock.setTimeout(0);

        sock.on('data', (chunk) => this.handleData(chunk));
        sock.on('error', (err) => {
          if (this.pendingReject) {
            const rej = this.pendingReject;
            this.pendingResolve = null;
            this.pendingReject = null;
            rej(this.formatSocketError(err));
          }
        });
        sock.on('close', () => {
          if (!this.receivedAnySentence) {
            this.closedImmediately = true;
          }
          if (this.pendingReject) {
            const rej = this.pendingReject;
            this.pendingResolve = null;
            this.pendingReject = null;
            const err = new Error(
              `Connection closed by ${this.targetLabel} (verify MikroTik /ip/service 'available-from' allowlist or API vs API-SSL mode)`
            );
            (err as Error & { code?: string }).code = 'ROUTEROS_CONN_CLOSED';
            rej(err);
          }
        });
        resolve();
      });
    });
  }

  private formatSocketError(err: Error): Error {
    const code = (err as NodeJS.ErrnoException).code || '';
    const msg = err.message || 'Socket error';
    if (code === 'ECONNREFUSED') {
      return new Error(
        `Connection refused on ${this.targetLabel} (enable /ip/service api on this port and check firewall)`
      );
    }
    if (code === 'ETIMEDOUT') {
      return new Error(
        `Connection timed out to ${this.targetLabel} (firewall drop or unreachable public IP)`
      );
    }
    if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
      return new Error(`Host unreachable at ${this.targetLabel} (${code})`);
    }
    if (code === 'ECONNRESET' || /socket disconnected before secure TLS|wrong version number|packet length too long|ssl routines/i.test(msg)) {
      const tlsErr = new Error(
        `TLS handshake failed on ${this.targetLabel}. If this port uses plain RouterOS API, switch protocol from API-SSL to RouterOS API.`
      );
      (tlsErr as Error & { code?: string }).code = 'ROUTEROS_TLS_MISMATCH';
      return tlsErr;
    }
    return err;
  }

  private handleData(chunk: Buffer): void {
    // Detect TLS record header when plaintext RouterOS API was selected against an API-SSL port
    if (
      !this.useTls &&
      this.buffer.length === 0 &&
      this.currentSentences.length === 0 &&
      this.currentWords.length === 0 &&
      chunk.length >= 3 &&
      (chunk[0] === 0x15 || chunk[0] === 0x16) &&
      chunk[1] === 0x03
    ) {
      if (this.pendingReject) {
        const rej = this.pendingReject;
        this.pendingResolve = null;
        this.pendingReject = null;
        const tlsErr = new Error(
          `Remote port ${this.targetLabel} responded with TLS/SSL. Switch protocol to MikroTik RouterOS API-SSL.`
        );
        (tlsErr as Error & { code?: string }).code = 'ROUTEROS_TLS_MISMATCH';
        rej(tlsErr);
      }
      return;
    }

    // Detect wrong service port (HTTP/www or SSH banner instead of RouterOS binary API)
    if (this.buffer.length === 0 && this.currentSentences.length === 0 && this.currentWords.length === 0) {
      const head = chunk.subarray(0, 16).toString('utf8');
      if (/^HTTP\/1\.[01]/i.test(head)) {
        if (this.pendingReject) {
          const rej = this.pendingReject;
          this.pendingResolve = null;
          this.pendingReject = null;
          rej(new Error(`Port ${this.targetLabel} merespons HTTP (WebFig/REST), bukan RouterOS Binary API (port 8728/8729/custom api).`));
        }
        return;
      }
      if (/^SSH-/i.test(head)) {
        if (this.pendingReject) {
          const rej = this.pendingReject;
          this.pendingResolve = null;
          this.pendingReject = null;
          rej(new Error(`Port ${this.targetLabel} adalah port SSH, bukan RouterOS API.`));
        }
        return;
      }
    }

    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length > 0) {
      const first = this.buffer[0];
      let len = 0;
      let offset = 0;
      if ((first & 0x80) === 0x00) {
        len = first;
        offset = 1;
      } else if ((first & 0xc0) === 0x80) {
        if (this.buffer.length < 2) return;
        len = ((first & ~0xc0) << 8) + this.buffer[1];
        offset = 2;
      } else if ((first & 0xe0) === 0xc0) {
        if (this.buffer.length < 3) return;
        len = ((first & ~0xe0) << 16) + (this.buffer[1] << 8) + this.buffer[2];
        offset = 3;
      } else if ((first & 0xf0) === 0xe0) {
        if (this.buffer.length < 4) return;
        len =
          ((first & ~0xe0) * 0x1000000 +
            (this.buffer[1] << 16) +
            (this.buffer[2] << 8) +
            this.buffer[3]) >>>
          0;
        offset = 4;
      } else {
        if (this.buffer.length < 5) return;
        len =
          (this.buffer[1] * 0x1000000 +
            (this.buffer[2] << 16) +
            (this.buffer[3] << 8) +
            this.buffer[4]) >>>
          0;
        offset = 5;
      }

      if (this.buffer.length < offset + len) return;
      const word = this.buffer.subarray(offset, offset + len).toString('utf8');
      this.buffer = this.buffer.subarray(offset + len);

      if (len === 0) {
        if (this.currentWords.length > 0) {
          this.receivedAnySentence = true;
          this.currentSentences.push(this.currentWords);
          const tag = this.currentWords[0];
          this.currentWords = [];
          if (tag === '!done' || tag === '!trap' || tag === '!fatal') {
            if (tag === '!done') {
              const res = this.currentSentences;
              this.currentSentences = [];
              if (this.pendingResolve) {
                const cb = this.pendingResolve;
                this.pendingResolve = null;
                this.pendingReject = null;
                cb(res);
              }
            } else {
              const msg =
                this.currentSentences.flat().find((w) => w.startsWith('=message='))?.slice(9) ||
                'RouterOS API error';
              this.currentSentences = [];
              if (this.pendingReject) {
                const rej = this.pendingReject;
                this.pendingResolve = null;
                this.pendingReject = null;
                rej(new Error(msg));
              }
            }
          }
        }
      } else {
        this.currentWords.push(word);
      }
    }
  }

  async command(words: string[]): Promise<Record<string, string>[]> {
    if (!this.socket) throw new Error('Socket not connected');
    const sentences = await new Promise<string[][]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingResolve = null;
        this.pendingReject = null;
        reject(new Error(`RouterOS command timeout (${words[0]}) on ${this.targetLabel}`));
      }, 12000);
      this.pendingResolve = (res) => {
        clearTimeout(timer);
        resolve(res);
      };
      this.pendingReject = (err) => {
        clearTimeout(timer);
        reject(err);
      };
      this.socket!.write(encodeSentence(words));
    });

    return sentences
      .filter((s) => s[0] === '!re' || s[0] === '!done')
      .filter((s) => s[0] === '!re' || s.length > 1)
      .map((s) => {
        const obj: Record<string, string> = {};
        for (const w of s) {
          if (w.startsWith('=')) {
            const idx = w.indexOf('=', 1);
            if (idx > 0) {
              obj[w.slice(1, idx)] = w.slice(idx + 1);
            }
          }
        }
        return obj;
      });
  }

  async login(username: string, password: string): Promise<void> {
    const resp = await this.command(['/login', `=name=${username}`, `=password=${password}`]);
    const ret = resp[0]?.ret;
    if (ret) {
      // Legacy RouterOS < 6.43 MD5 challenge
      const challenge = Buffer.from(ret, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0]), Buffer.from(password, 'utf8'), challenge]))
        .digest('hex');
      await this.command(['/login', `=name=${username}`, `=response=00${md5}`]);
    }
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }
}

export async function connectRouterOsApiWithFallback(params: {
  host: string;
  port: number;
  useTls: boolean;
  username: string;
  password: string;
  timeoutMs?: number;
}): Promise<{ client: RouterOsApiClient; resolvedUseTls: boolean; usedFallback: boolean }> {
  const timeoutMs = params.timeoutMs ?? 8000;
  const tryConnect = async (tlsMode: boolean): Promise<RouterOsApiClient> => {
    const client = new RouterOsApiClient();
    try {
      await client.connect(params.host, params.port, tlsMode, timeoutMs);
      await client.login(params.username || 'admin', params.password || '');
      return client;
    } catch (err) {
      client.close();
      throw err;
    }
  };

  try {
    const client = await tryConnect(params.useTls);
    return { client, resolvedUseTls: params.useTls, usedFallback: false };
  } catch (primaryErr) {
    const errCode = (primaryErr as Error & { code?: string })?.code || '';
    const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const shouldTryOppositeMode =
      errCode === 'ROUTEROS_CONN_CLOSED' ||
      errCode === 'ROUTEROS_TLS_MISMATCH' ||
      /Connection closed by|TLS handshake failed|responded with TLS\/SSL/i.test(errMsg);

    if (!shouldTryOppositeMode) {
      throw primaryErr;
    }

    try {
      const client = await tryConnect(!params.useTls);
      return { client, resolvedUseTls: !params.useTls, usedFallback: true };
    } catch (secondaryErr) {
      const secCode = (secondaryErr as Error & { code?: string })?.code || '';
      const secMsg = secondaryErr instanceof Error ? secondaryErr.message : String(secondaryErr);
      const bothClosedOrTls =
        errCode === 'ROUTEROS_CONN_CLOSED' ||
        secCode === 'ROUTEROS_CONN_CLOSED' ||
        /Connection closed by/i.test(errMsg) ||
        /Connection closed by/i.test(secMsg);

      if (bothClosedOrTls) {
        const outboundIp = await getServerOutboundPublicIp().catch(() => null);
        const ipHint = outboundIp
          ? `Server IP saat ini: ${outboundIp}. Tambahkan IP ini ke MikroTik '/ip service set api address=${outboundIp}' (atau kosongkan 'Available From' agar 0.0.0.0/0 diizinkan lalu batasi via Firewall).`
          : `Periksa MikroTik '/ip service' kolom 'Available From' (kosongkan atau izinkan IP publik server aplikasi ini).`;
        throw new Error(
          `Connection closed by ${params.host}:${params.port} (Plain API & API-SSL ditolak langsung setelah TCP connect). ${ipHint} Pastikan juga port ${params.port} benar-benar mengarah ke service 'api'/'api-ssl' (bukan Winbox/HTTP atau NAT ke IP lokal mati).`
        );
      }

      throw primaryErr;
    }
  }
}

async function collectViaRouterOsApi(creds: MikroTikCredentials): Promise<MikroTikTelemetry> {
  const requestedTls = creds.protocol === 'routeros_api_ssl';
  const port = creds.port || (requestedTls ? 8729 : 8728);
  const warnings: string[] = [];
  const { client, resolvedUseTls, usedFallback } = await connectRouterOsApiWithFallback({
    host: creds.host,
    port,
    useTls: requestedTls,
    username: creds.username || 'admin',
    password: creds.password || '',
    timeoutMs: 8000,
  });

  if (usedFallback) {
    warnings.push(
      `Connected via automatic ${resolvedUseTls ? 'API-SSL (TLS)' : 'Plain RouterOS API'} fallback; update device protocol to match.`
    );
  }

  try {

    const identityRows = await client.command(['/system/identity/print']);
    const resourceRows = await client.command(['/system/resource/print']);

    let rbRows: Record<string, string>[] = [];
    try {
      rbRows = await client.command(['/system/routerboard/print']);
    } catch {
      warnings.push('RouterBOARD info not available on this device (x86/CHR)');
    }

    let healthRows: Record<string, string>[] = [];
    try {
      healthRows = await client.command(['/system/health/print']);
    } catch {
      warnings.push('Health temperature sensors unsupported on this model');
    }

    const ifRows = await client.command(['/interface/print']);

    // Collect PPPoE secrets and active sessions (never store or return PPP secret passwords)
    const pppoeMap = new Map<string, CollectedPppoeUser>();
    let pppoeCollected = false;
    try {
      const secretRows = await client.command(['/ppp/secret/print']);
      const activeRows = await client.command(['/ppp/active/print']);
      pppoeCollected = true;

      for (const s of secretRows) {
        const svc = String(s.service || 'any').toLowerCase();
        if (svc !== 'any' && svc !== 'pppoe') continue;
        const username = String(s.name || '').trim();
        if (!username) continue;
        pppoeMap.set(username, {
          username,
          service: svc,
          profile: String(s.profile || 'default'),
          status: 'inactive',
          disabled: s.disabled === 'true',
          ipAddress: String(s['remote-address'] || ''),
          callerId: String(s['caller-id'] || ''),
          uptime: '',
          lastLoggedOut: String(s['last-logged-out'] || ''),
          comment: String(s.comment || ''),
        });
      }

      for (const a of activeRows) {
        const svc = String(a.service || 'pppoe').toLowerCase();
        if (svc !== 'pppoe' && svc !== 'any') continue;
        const username = String(a.name || '').trim();
        if (!username) continue;
        const existing = pppoeMap.get(username);
        if (existing) {
          existing.status = 'active';
          existing.ipAddress = String(a.address || existing.ipAddress || '');
          existing.callerId = String(a['caller-id'] || existing.callerId || '');
          existing.uptime = String(a.uptime || '');
        } else {
          // RADIUS / dynamic PPPoE active user not stored in local /ppp/secret
          pppoeMap.set(username, {
            username,
            service: svc,
            profile: String(a.profile || 'dynamic'),
            status: 'active',
            disabled: false,
            ipAddress: String(a.address || ''),
            callerId: String(a['caller-id'] || ''),
            uptime: String(a.uptime || ''),
            lastLoggedOut: '',
            comment: 'Dynamic / RADIUS session',
          });
        }
      }
    } catch {
      warnings.push('PPP/PPPoE statistics unavailable (PPP package disabled or insufficient API permissions)');
    }

    const pppoeUsers = Array.from(pppoeMap.values());
    const activePppoeCount = pppoeUsers.filter((u) => u.status === 'active').length;
    const totalPppoeCount = pppoeUsers.length;
    const inactivePppoeCount = Math.max(0, totalPppoeCount - activePppoeCount);

    const res = resourceRows[0] || {};
    const rb = rbRows[0] || {};
    const totalMem = Number(res['total-memory'] || 0);
    const freeMem = Number(res['free-memory'] || 0);
    const ramUsagePct = totalMem > 0 ? Number((((totalMem - freeMem) / totalMem) * 100).toFixed(2)) : null;

    let cpuTempC: number | null = null;
    for (const h of healthRows) {
      if (h.name === 'cpu-temperature' || h.name === 'temperature') {
        const parsed = Number(h.value);
        if (Number.isFinite(parsed)) cpuTempC = parsed;
      } else if (h['cpu-temperature']) {
        const parsed = Number(h['cpu-temperature']);
        if (Number.isFinite(parsed)) cpuTempC = parsed;
      }
    }

    const interfaces: CollectedInterface[] = ifRows.map((iface, idx) => ({
      ifIndex: idx + 1,
      name: iface.name || `if-${idx + 1}`,
      ifType: iface.type || 'ether',
      macAddress: iface['mac-address'] || '',
      speedBps: 1_000_000_000,
      adminStatus: iface.disabled === 'true' ? 'down' : 'up',
      operStatus: iface.running === 'true' ? 'up' : 'down',
      rxBytes: Number(iface['rx-byte'] || 0),
      txBytes: Number(iface['tx-byte'] || 0),
      rxPackets: Number(iface['rx-packet'] || 0),
      txPackets: Number(iface['tx-packet'] || 0),
      rxErrors: Number(iface['rx-error'] || 0),
      txErrors: Number(iface['tx-error'] || 0),
      rxDrops: Number(iface['rx-drop'] || 0),
      txDrops: Number(iface['tx-drop'] || 0),
    }));

    return {
      identity: identityRows[0]?.name || creds.host,
      model: rb.model || res['board-name'] || 'MikroTik RouterOS',
      routerOsVersion: res.version || 'N/A',
      boardName: res['board-name'] || rb['board-name'] || 'N/A',
      serialNumber: rb['serial-number'] || 'N/A',
      uptimeSeconds: parseRouterOsUptime(res.uptime || ''),
      cpuLoad: res['cpu-load'] !== undefined ? Number(res['cpu-load']) : null,
      totalMemoryBytes: totalMem,
      freeMemoryBytes: freeMem,
      ramUsagePct,
      cpuTempC,
      interfaces,
      pppoe: {
        collected: pppoeCollected,
        totalUsers: totalPppoeCount,
        activeUsers: activePppoeCount,
        inactiveUsers: inactivePppoeCount,
        users: pppoeUsers,
      },
      warnings,
    };
  } finally {
    client.close();
  }
}

function createSnmpSession(creds: MikroTikCredentials) {
  const port = creds.port || 161;
  if (creds.protocol === 'snmp_v3') {
    const secLevel =
      creds.snmpV3SecurityLevel === 'noAuthNoPriv'
        ? snmp.SecurityLevel.noAuthNoPriv
        : creds.snmpV3SecurityLevel === 'authNoPriv'
          ? snmp.SecurityLevel.authNoPriv
          : snmp.SecurityLevel.authPriv;
    const authProtocol =
      creds.snmpV3AuthProto === 'MD5' ? snmp.AuthProtocols.md5 : snmp.AuthProtocols.sha;
    const privProtocol =
      creds.snmpV3PrivProto === 'DES' ? snmp.PrivProtocols.des : snmp.PrivProtocols.aes;

    return snmp.createV3Session(
      creds.host,
      {
        name: creds.username || 'netwatch',
        level: secLevel,
        authProtocol,
        authKey: creds.snmpV3AuthPass || '',
        privProtocol,
        privKey: creds.snmpV3PrivPass || '',
      },
      { port, timeout: 4000, retries: 1, version: snmp.Version3 }
    );
  }
  return snmp.createSession(creds.host, creds.snmpCommunity || 'public', {
    port,
    timeout: 4000,
    retries: 1,
    version: snmp.Version2c,
  });
}

function snmpGet(session: ReturnType<typeof snmp.createSession>, oids: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    session.get(oids, (error: Error | null, varbinds: Array<{ oid: string; value: unknown; type: number }>) => {
      if (error) return reject(error);
      const out: Record<string, unknown> = {};
      for (const vb of varbinds) {
        if (!snmp.isVarbindError(vb)) {
          out[vb.oid] = Buffer.isBuffer(vb.value) ? vb.value.toString('utf8') : vb.value;
        }
      }
      resolve(out);
    });
  });
}

function snmpSubtree(session: ReturnType<typeof snmp.createSession>, oid: string): Promise<Array<{ oid: string; value: unknown }>> {
  return new Promise((resolve, reject) => {
    const rows: Array<{ oid: string; value: unknown }> = [];
    session.subtree(
      oid,
      20,
      (varbinds: Array<{ oid: string; value: unknown }>) => {
        for (const vb of varbinds) {
          if (!snmp.isVarbindError(vb)) {
            rows.push({ oid: vb.oid, value: vb.value });
          }
        }
      },
      (error: Error | null) => {
        if (error) reject(error);
        else resolve(rows);
      }
    );
  });
}

async function collectViaSnmp(creds: MikroTikCredentials): Promise<MikroTikTelemetry> {
  const session = createSnmpSession(creds);
  const warnings: string[] = [];

  try {
    const sysOids = [
      '1.3.6.1.2.1.1.5.0', // sysName
      '1.3.6.1.2.1.1.1.0', // sysDescr
      '1.3.6.1.2.1.1.3.0', // sysUpTime (timeticks 1/100s)
      '1.3.6.1.4.1.14988.1.1.4.4.0', // MikroTik RouterOS version
      '1.3.6.1.4.1.14988.1.1.7.3.0', // MikroTik Serial
      '1.3.6.1.4.1.14988.1.1.3.10.0', // MikroTik Temperature (tenths of C)
    ];

    const sys = await snmpGet(session, sysOids);
    const identity = String(sys['1.3.6.1.2.1.1.5.0'] || creds.host);
    const sysDescr = String(sys['1.3.6.1.2.1.1.1.0'] || 'SNMP Network Device');
    const uptimeTicks = Number(sys['1.3.6.1.2.1.1.3.0'] || 0);
    const routerOsVersion = sys['1.3.6.1.4.1.14988.1.1.4.4.0']
      ? String(sys['1.3.6.1.4.1.14988.1.1.4.4.0'])
      : sysDescr.slice(0, 48);
    const serialNumber = sys['1.3.6.1.4.1.14988.1.1.7.3.0']
      ? String(sys['1.3.6.1.4.1.14988.1.1.7.3.0'])
      : 'N/A';

    let cpuTempC: number | null = null;
    if (sys['1.3.6.1.4.1.14988.1.1.3.10.0'] !== undefined) {
      const rawT = Number(sys['1.3.6.1.4.1.14988.1.1.3.10.0']);
      if (Number.isFinite(rawT)) cpuTempC = rawT > 150 ? rawT / 10 : rawT;
    } else {
      warnings.push('OID 1.3.6.1.4.1.14988.1.1.3.10.0 (Temperature) unsupported (N/A)');
    }

    // CPU load (hrProcessorLoad)
    let cpuLoad: number | null = null;
    try {
      const cpuRows = await snmpSubtree(session, '1.3.6.1.2.1.25.3.3.1.2');
      if (cpuRows.length > 0) {
        const sum = cpuRows.reduce((acc, r) => acc + Number(r.value || 0), 0);
        cpuLoad = Number((sum / cpuRows.length).toFixed(1));
      } else {
        warnings.push('hrProcessorLoad OID unavailable');
      }
    } catch {
      warnings.push('CPU load OID query unsupported');
    }

    // Memory via HOST-RESOURCES-MIB hrStorageTable
    let totalMemoryBytes = 0;
    let freeMemoryBytes = 0;
    let ramUsagePct: number | null = null;
    try {
      const storageTypes = await snmpSubtree(session, '1.3.6.1.2.1.25.2.3.1.2');
      const storageUnits = await snmpSubtree(session, '1.3.6.1.2.1.25.2.3.1.4');
      const storageSize = await snmpSubtree(session, '1.3.6.1.2.1.25.2.3.1.5');
      const storageUsed = await snmpSubtree(session, '1.3.6.1.2.1.25.2.3.1.6');
      const ramIdx = storageTypes.find((r) => String(r.value) === '1.3.6.1.2.1.25.2.1.2')?.oid.split('.').pop();
      if (ramIdx) {
        const unit = Number(storageUnits.find((r) => r.oid.endsWith(`.${ramIdx}`))?.value || 1024);
        const size = Number(storageSize.find((r) => r.oid.endsWith(`.${ramIdx}`))?.value || 0);
        const used = Number(storageUsed.find((r) => r.oid.endsWith(`.${ramIdx}`))?.value || 0);
        totalMemoryBytes = size * unit;
        const usedBytes = used * unit;
        freeMemoryBytes = Math.max(0, totalMemoryBytes - usedBytes);
        if (totalMemoryBytes > 0) {
          ramUsagePct = Number(((usedBytes / totalMemoryBytes) * 100).toFixed(2));
        }
      }
    } catch {
      warnings.push('HOST-RESOURCES-MIB memory OID unavailable');
    }

    // Interface MIB-II & ifXTable
    const ifDescr = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.2');
    const ifAdmin = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.7');
    const ifOper = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.8');
    const ifSpeed = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.5');
    const ifInOctets = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.10');
    const ifOutOctets = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.16');
    const ifInErrors = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.14');
    const ifOutErrors = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.20');
    const ifInDiscards = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.13');
    const ifOutDiscards = await snmpSubtree(session, '1.3.6.1.2.1.2.2.1.19');

    let ifHcIn: Array<{ oid: string; value: unknown }> = [];
    let ifHcOut: Array<{ oid: string; value: unknown }> = [];
    try {
      ifHcIn = await snmpSubtree(session, '1.3.6.1.2.1.31.1.1.1.6');
      ifHcOut = await snmpSubtree(session, '1.3.6.1.2.1.31.1.1.1.10');
    } catch {
      // Fallback to 32-bit counters
    }

    const byIdx = (rows: Array<{ oid: string; value: unknown }>, idx: string) =>
      rows.find((r) => r.oid.split('.').pop() === idx)?.value;

    const interfaces: CollectedInterface[] = ifDescr.map((row) => {
      const idx = row.oid.split('.').pop() || '0';
      const hcInVal = byIdx(ifHcIn, idx);
      const hcOutVal = byIdx(ifHcOut, idx);
      const inVal = hcInVal !== undefined ? Number(hcInVal) : Number(byIdx(ifInOctets, idx) || 0);
      const outVal = hcOutVal !== undefined ? Number(hcOutVal) : Number(byIdx(ifOutOctets, idx) || 0);

      return {
        ifIndex: Number(idx),
        name: Buffer.isBuffer(row.value) ? row.value.toString('utf8') : String(row.value),
        ifType: 'ether',
        macAddress: '',
        speedBps: Number(byIdx(ifSpeed, idx) || 1_000_000_000),
        adminStatus: Number(byIdx(ifAdmin, idx)) === 1 ? 'up' : 'down',
        operStatus: Number(byIdx(ifOper, idx)) === 1 ? 'up' : 'down',
        rxBytes: Number.isFinite(inVal) ? inVal : 0,
        txBytes: Number.isFinite(outVal) ? outVal : 0,
        rxPackets: 0,
        txPackets: 0,
        rxErrors: Number(byIdx(ifInErrors, idx) || 0),
        txErrors: Number(byIdx(ifOutErrors, idx) || 0),
        rxDrops: Number(byIdx(ifInDiscards, idx) || 0),
        txDrops: Number(byIdx(ifOutDiscards, idx) || 0),
      };
    });

    const snmpPppoeUsers: CollectedPppoeUser[] = interfaces
      .filter((iface) => /^<pppoe-(.+)>$/i.test(iface.name))
      .map((iface) => {
        const m = iface.name.match(/^<pppoe-(.+)>$/i);
        return {
          username: m ? m[1] : iface.name,
          service: 'pppoe',
          profile: 'snmp-active',
          status: 'active',
          disabled: false,
          ipAddress: '',
          callerId: '',
          uptime: '',
          lastLoggedOut: '',
          comment: 'Detected via SNMP interface table',
        };
      });

    if (snmpPppoeUsers.length === 0) {
      warnings.push('Inactive PPPoE secrets require RouterOS API / API-SSL; SNMP reports active <pppoe-*> tunnels only.');
    }

    return {
      identity,
      model: sysDescr.slice(0, 64),
      routerOsVersion,
      boardName: 'N/A',
      serialNumber,
      uptimeSeconds: Math.floor(uptimeTicks / 100),
      cpuLoad,
      totalMemoryBytes,
      freeMemoryBytes,
      ramUsagePct,
      cpuTempC,
      interfaces,
      pppoe: {
        collected: snmpPppoeUsers.length > 0,
        totalUsers: snmpPppoeUsers.length,
        activeUsers: snmpPppoeUsers.length,
        inactiveUsers: 0,
        users: snmpPppoeUsers,
      },
      warnings,
    };
  } finally {
    session.close();
  }
}

export async function collectMikroTikMetrics(creds: MikroTikCredentials): Promise<MikroTikTelemetry> {
  if (!isValidTargetHost(creds.host)) {
    throw new Error('Invalid MikroTik target IP or hostname');
  }
  if (creds.protocol === 'routeros_api' || creds.protocol === 'routeros_api_ssl') {
    return collectViaRouterOsApi(creds);
  }
  return collectViaSnmp(creds);
}

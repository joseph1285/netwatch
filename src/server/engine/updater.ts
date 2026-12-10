import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { db } from '../db/index.ts';

const execFileAsync = promisify(execFile);
const ROOT_DIR = process.cwd();
const BACKUP_DIR = path.resolve(ROOT_DIR, 'data/backups');

let updateInProgress = false;

export interface UpdateStatusInfo {
  appName: string;
  appVersion: string;
  nodeVersion: string;
  platform: string;
  hostname: string;
  uptimeSec: number;
  dbEngine: string;
  activePort: number;
  isCloudPreview: boolean;
  isGitRepo: boolean;
  updateInProgress: boolean;
  git: {
    branch: string;
    remoteUrl: string;
    currentCommit: string;
    currentCommitShort: string;
    currentCommitDate: string;
    currentCommitMessage: string;
    dirtyTrackedCount: number;
  } | null;
  config: {
    repoUrl: string;
    branch: string;
  };
  lastUpdate: {
    at: string;
    status: string;
    log: string;
  } | null;
}

export interface UpdateCheckResult {
  checkedAt: string;
  isGitRepo: boolean;
  branch: string;
  currentCommit: string;
  remoteCommit: string;
  behindCount: number;
  aheadCount: number;
  hasUpdates: boolean;
  commits: Array<{ hash: string; message: string }>;
  error?: string;
}

export interface UpdateApplyResult {
  ok: boolean;
  steps: string[];
  backupFile: string | null;
  previousCommit: string;
  newCommit: string;
  restartRecommended: boolean;
  error?: string;
}

function redactGitUrl(raw: string): string {
  if (!raw) return '';
  return raw.replace(/(https?:\/\/)([^/@\s]+)@/i, '$1***@');
}

export function validateRepoUrl(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim();
  if (!val) return { ok: true, value: '' };
  if (/[\s\r\n;|&$`<>]/.test(val)) {
    return { ok: false, error: 'URL repository mengandung karakter tidak valid.' };
  }
  if (!/^(https?:\/\/|ssh:\/\/|git@[A-Za-z0-9._-]+:)/i.test(val)) {
    return { ok: false, error: 'URL repository harus diawali https://, http://, ssh://, atau git@' };
  }
  return { ok: true, value: val };
}

export function validateBranchName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const val = raw.trim() || 'main';
  if (val.startsWith('-') || val.includes('..') || !/^[A-Za-z0-9._/-]{1,80}$/.test(val)) {
    return { ok: false, error: 'Nama branch tidak valid (contoh: main atau master).' };
  }
  return { ok: true, value: val };
}

async function upsertSetting(key: string, value: string, description: string): Promise<void> {
  const existing = await db.queryOne<{ key: string }>('SELECT key FROM system_settings WHERE key = $1', [key]);
  if (existing) {
    await db.run('UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2', [
      value,
      key,
    ]);
  } else {
    await db.run('INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3)', [
      key,
      value,
      description,
    ]);
  }
}

async function getSetting(key: string, fallback = ''): Promise<string> {
  const row = await db.queryOne<{ value: string }>('SELECT value FROM system_settings WHERE key = $1', [key]);
  return row?.value ?? fallback;
}

async function runCmd(
  bin: string,
  args: string[],
  timeoutMs = 30_000
): Promise<{ stdout: string; stderr: string }> {
  const res = await execFileAsync(bin, args, {
    cwd: ROOT_DIR,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return {
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim(),
  };
}

function readPackageMeta(): { name: string; version: string } {
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: string; version?: string };
    return {
      name: parsed.name || 'khalifa-netwatch-billing',
      version: parsed.version || '1.0.0',
    };
  } catch {
    return { name: 'khalifa-netwatch-billing', version: '1.0.0' };
  }
}

async function readGitInfo(): Promise<UpdateStatusInfo['git']> {
  if (!fs.existsSync(path.join(ROOT_DIR, '.git'))) {
    return null;
  }
  try {
    const branch = (await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 5000)).stdout || 'main';
    const currentCommit = (await runCmd('git', ['rev-parse', 'HEAD'], 5000)).stdout || '';
    const currentCommitShort = currentCommit.slice(0, 7);
    const logLine = (await runCmd('git', ['log', '-1', '--format=%cI|||%s'], 5000)).stdout || '';
    const [currentCommitDate = '', currentCommitMessage = ''] = logLine.split('|||');
    let remoteUrl = '';
    try {
      remoteUrl = redactGitUrl((await runCmd('git', ['remote', 'get-url', 'origin'], 5000)).stdout);
    } catch {
      remoteUrl = '';
    }
    const statusOut = (await runCmd('git', ['status', '--porcelain', '--untracked-files=no'], 5000)).stdout;
    const dirtyTrackedCount = statusOut
      ? statusOut
          .split('\n')
          .filter((line) => Boolean(line) && !line.slice(3).trim().replace(/^"|"$/g, '').startsWith('data/'))
          .length
      : 0;

    return {
      branch,
      remoteUrl,
      currentCommit,
      currentCommitShort,
      currentCommitDate,
      currentCommitMessage,
      dirtyTrackedCount,
    };
  } catch {
    return null;
  }
}

const DEFAULT_REPO_URL = process.env.APP_UPDATE_REPO_URL || 'https://github.com/joseph1285/netwatch.git';

export async function getUpdateStatus(): Promise<UpdateStatusInfo> {
  const pkg = readPackageMeta();
  const git = await readGitInfo();
  const savedRepo = await getSetting('app_update_repo_url', DEFAULT_REPO_URL);
  const savedBranch = await getSetting('app_update_branch', git?.branch || 'main');
  const lastAt = await getSetting('app_update_last_at', '');
  const lastStatus = await getSetting('app_update_last_status', '');
  const lastLog = await getSetting('app_update_last_log', '');

  return {
    appName: pkg.name,
    appVersion: pkg.version,
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    hostname: os.hostname(),
    uptimeSec: Math.floor(process.uptime()),
    dbEngine: db.engine,
    activePort: Number(process.env.ACTIVE_APP_PORT || process.env.PORT || 2999),
    isCloudPreview: Boolean(process.env.APP_URL?.includes('.run.app')),
    isGitRepo: Boolean(git),
    updateInProgress,
    git,
    config: {
      repoUrl: savedRepo || git?.remoteUrl || DEFAULT_REPO_URL,
      branch: savedBranch || git?.branch || 'main',
    },
    lastUpdate: lastAt
      ? {
          at: lastAt,
          status: lastStatus,
          log: lastLog,
        }
      : null,
  };
}

export async function saveUpdateConfig(params: { repoUrl: string; branch: string }): Promise<UpdateStatusInfo> {
  const urlCheck = validateRepoUrl(params.repoUrl);
  if (!urlCheck.ok) throw new Error(urlCheck.error);
  const branchCheck = validateBranchName(params.branch);
  if (!branchCheck.ok) throw new Error(branchCheck.error);

  await upsertSetting('app_update_repo_url', redactGitUrl(urlCheck.value), 'Git repository URL untuk update aplikasi');
  await upsertSetting('app_update_branch', branchCheck.value, 'Git branch untuk update aplikasi');

  if (fs.existsSync(path.join(ROOT_DIR, '.git')) && urlCheck.value) {
    try {
      await runCmd('git', ['remote', 'get-url', 'origin'], 5000);
      await runCmd('git', ['remote', 'set-url', 'origin', urlCheck.value], 5000);
    } catch {
      await runCmd('git', ['remote', 'add', 'origin', urlCheck.value], 5000);
    }
  }

  return getUpdateStatus();
}

export async function initializeGitRemote(params: { repoUrl: string; branch: string }): Promise<UpdateStatusInfo> {
  const urlCheck = validateRepoUrl(params.repoUrl);
  if (!urlCheck.ok || !urlCheck.value) {
    throw new Error(urlCheck.ok ? 'URL Repository Git wajib diisi.' : urlCheck.error);
  }
  const branchCheck = validateBranchName(params.branch);
  if (!branchCheck.ok) throw new Error(branchCheck.error);

  if (!fs.existsSync(path.join(ROOT_DIR, '.git'))) {
    await runCmd('git', ['init', '-b', branchCheck.value], 10_000);
  }
  try {
    await runCmd('git', ['remote', 'get-url', 'origin'], 5000);
    await runCmd('git', ['remote', 'set-url', 'origin', urlCheck.value], 5000);
  } catch {
    await runCmd('git', ['remote', 'add', 'origin', urlCheck.value], 5000);
  }

  await upsertSetting('app_update_repo_url', redactGitUrl(urlCheck.value), 'Git repository URL untuk update aplikasi');
  await upsertSetting('app_update_branch', branchCheck.value, 'Git branch untuk update aplikasi');

  return getUpdateStatus();
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  const git = await readGitInfo();
  const savedBranch = await getSetting('app_update_branch', git?.branch || 'main');
  const branch = validateBranchName(savedBranch).ok ? savedBranch : 'main';

  if (!git) {
    return {
      checkedAt,
      isGitRepo: false,
      branch,
      currentCommit: '',
      remoteCommit: '',
      behindCount: 0,
      aheadCount: 0,
      hasUpdates: false,
      commits: [],
      error: 'Direktori aplikasi belum terhubung dengan Git repository (.git tidak ditemukan). Hubungkan Repository Git atau jalankan skrip CLI update.sh.',
    };
  }

  if (!git.remoteUrl) {
    return {
      checkedAt,
      isGitRepo: true,
      branch,
      currentCommit: git.currentCommitShort,
      remoteCommit: '',
      behindCount: 0,
      aheadCount: 0,
      hasUpdates: false,
      commits: [],
      error: 'Git remote "origin" belum dikonfigurasi. Isi URL Repository Git terlebih dahulu.',
    };
  }

  try {
    await runCmd('git', ['fetch', 'origin', branch, '--prune'], 25_000);
    const remoteCommit = (await runCmd('git', ['rev-parse', `origin/${branch}`], 5000)).stdout;
    const countRaw = (await runCmd('git', ['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], 5000)).stdout;
    const [aheadStr = '0', behindStr = '0'] = countRaw.split(/\s+/);
    const aheadCount = Number(aheadStr) || 0;
    const behindCount = Number(behindStr) || 0;

    let commits: Array<{ hash: string; message: string }> = [];
    if (behindCount > 0) {
      const logRaw = (
        await runCmd('git', ['log', `HEAD..origin/${branch}`, '--oneline', '-n', '20'], 5000)
      ).stdout;
      commits = logRaw
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const sp = line.indexOf(' ');
          return {
            hash: sp > 0 ? line.slice(0, sp) : line,
            message: sp > 0 ? line.slice(sp + 1) : '',
          };
        });
    }

    return {
      checkedAt,
      isGitRepo: true,
      branch,
      currentCommit: git.currentCommitShort,
      remoteCommit: remoteCommit.slice(0, 7),
      behindCount,
      aheadCount,
      hasUpdates: behindCount > 0,
      commits,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi remote Git';
    return {
      checkedAt,
      isGitRepo: true,
      branch,
      currentCommit: git.currentCommitShort,
      remoteCommit: '',
      behindCount: 0,
      aheadCount: 0,
      hasUpdates: false,
      commits: [],
      error: redactGitUrl(msg),
    };
  }
}

async function createPreUpdateBackup(actor: string): Promise<string> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  // If SQLite, copy raw .db file safely too
  if (db.engine === 'sqlite') {
    const sqlitePath = path.resolve(ROOT_DIR, process.env.SQLITE_PATH || './data/netwatch.db');
    if (fs.existsSync(sqlitePath)) {
      const dbCopyName = `pre-update-${stamp}.db`;
      fs.copyFileSync(sqlitePath, path.join(BACKUP_DIR, dbCopyName));
    }
  }

  const fileName = `khalifa-backup-auto-${stamp}.json`;
  const filePath = path.join(BACKUP_DIR, fileName);
  const payload = {
    createdAt: new Date().toISOString(),
    createdBy: actor,
    type: 'pre_update',
    tables: {
      billing_settings: await db.query('SELECT * FROM billing_settings').catch(() => []),
      packages: await db.query('SELECT * FROM packages').catch(() => []),
      customers: await db.query('SELECT * FROM customers').catch(() => []),
      invoices: await db.query('SELECT * FROM invoices').catch(() => []),
      payments: await db.query('SELECT id, payment_number, customer_id, amount, total_paid, status, paid_at FROM payments').catch(() => []),
      system_settings: await db.query('SELECT * FROM system_settings').catch(() => []),
    },
  };
  const json = JSON.stringify(payload, null, 2);
  fs.writeFileSync(filePath, json, 'utf8');

  await db
    .run(
      `INSERT INTO backups (backup_name, backup_type, size_bytes, file_path, created_by)
       VALUES ($1, 'auto', $2, $3, $4)`,
      [fileName, Buffer.byteLength(json, 'utf8'), fileName, actor]
    )
    .catch(() => {});

  return fileName;
}

async function preserveCriticalDataFiles(): Promise<{ tempDir: string; preserved: Array<{ relPath: string; backupPath: string }> }> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'netwatch-update-preserve-'));
  const criticalRelPaths = ['data/netwatch.db', 'data/.vault.key'];
  const sqliteEnv = process.env.SQLITE_PATH?.trim();
  if (sqliteEnv) {
    const rel = path.relative(ROOT_DIR, path.resolve(ROOT_DIR, sqliteEnv)).replace(/\\/g, '/');
    if (rel && !rel.startsWith('..') && !criticalRelPaths.includes(rel)) {
      criticalRelPaths.push(rel);
    }
  }
  const preserved: Array<{ relPath: string; backupPath: string }> = [];
  for (const relPath of criticalRelPaths) {
    const abs = path.join(ROOT_DIR, relPath);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const backupPath = path.join(tempDir, relPath.replace(/\//g, '__'));
      fs.copyFileSync(abs, backupPath);
      preserved.push({ relPath, backupPath });
    }
  }
  return { tempDir, preserved };
}

function restorePreservedDataFiles(state: { tempDir: string; preserved: Array<{ relPath: string; backupPath: string }> }): void {
  try {
    for (const item of state.preserved) {
      const abs = path.join(ROOT_DIR, item.relPath);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.copyFileSync(item.backupPath, abs);
    }
  } finally {
    fs.rmSync(state.tempDir, { recursive: true, force: true });
  }
}

export async function applyAppUpdate(params: {
  actor: string;
  createBackup?: boolean;
  forceResetLocal?: boolean;
}): Promise<UpdateApplyResult> {
  if (updateInProgress) {
    throw new Error('Proses update sedang berjalan. Mohon tunggu hingga selesai.');
  }

  const steps: string[] = [];
  let backupFile: string | null = null;
  let previousCommit = '';
  let newCommit = '';

  updateInProgress = true;
  try {
    const git = await readGitInfo();
    if (!git) {
      throw new Error('Direktori aplikasi bukan Git repository. Gunakan scripts/update.sh pada server Ubuntu.');
    }
    if (!git.remoteUrl) {
      throw new Error('Remote Git "origin" belum dikonfigurasi.');
    }
    previousCommit = git.currentCommitShort;

    const savedBranch = await getSetting('app_update_branch', git.branch || 'main');
    const branchCheck = validateBranchName(savedBranch);
    const branch = branchCheck.ok ? branchCheck.value : 'main';

    if (params.createBackup !== false) {
      steps.push('[1/5] Membuat backup database sebelum update...');
      backupFile = await createPreUpdateBackup(params.actor);
      steps.push(`      Backup tersimpan: ${backupFile}`);
    } else {
      steps.push('[1/5] Backup dilewati sesuai pilihan admin.');
    }

    const preservedState = await preserveCriticalDataFiles();
    try {
      if (git.dirtyTrackedCount > 0) {
        if (params.forceResetLocal) {
          steps.push(`[2/5] Mereset ${git.dirtyTrackedCount} file lokal termodifikasi sebelum pull...`);
          await runCmd('git', ['checkout', '--', '.'], 15_000);
        } else {
          throw new Error(
            `Terdapat ${git.dirtyTrackedCount} file terubah secara lokal. Aktifkan opsi reset perubahan lokal atau rapikan git status di server.`
          );
        }
      } else {
        steps.push('[2/5] Working tree bersih, siap menarik pembaruan.');
      }

      steps.push(`[3/5] Mengunduh pembaruan dari origin/${branch} (git pull --ff-only)...`);
      await runCmd('git', ['fetch', 'origin', branch, '--prune'], 30_000);

      // Clean up any untracked runtime data files (e.g. data/netwatch.db-journal) that collide with files tracked on remote
      const remoteDataOut = (await runCmd('git', ['ls-tree', '-r', '--name-only', `origin/${branch}`, '--', 'data/'], 5000).catch(() => ({ stdout: '' }))).stdout;
      const remoteDataFiles = remoteDataOut ? remoteDataOut.split('\n').map((s) => s.trim()).filter(Boolean) : [];
      if (remoteDataFiles.length > 0) {
        const untrackedOut = (await runCmd('git', ['ls-files', '--others', '--exclude-standard', '--', 'data/'], 5000).catch(() => ({ stdout: '' }))).stdout;
        const untrackedSet = new Set(untrackedOut ? untrackedOut.split('\n').map((s) => s.trim()).filter(Boolean) : []);
        for (const rel of remoteDataFiles) {
          if (untrackedSet.has(rel)) {
            const abs = path.join(ROOT_DIR, rel);
            if (fs.existsSync(abs)) {
              fs.rmSync(abs, { force: true });
            }
          }
        }
      }

      const pullRes = await runCmd('git', ['pull', '--ff-only', 'origin', branch], 45_000);
      if (pullRes.stdout) steps.push(`      ${pullRes.stdout.replace(/\n/g, ' | ')}`);
    } finally {
      restorePreservedDataFiles(preservedState);
    }

    steps.push('[4/5] Memasang / memperbarui dependensi npm...');
    try {
      await runCmd('npm', ['install', '--include=dev'], 180_000);
    } catch (npmErr) {
      const msg = npmErr instanceof Error ? npmErr.message : String(npmErr);
      if (msg.includes('ERESOLVE')) {
        steps.push('      Terdeteksi konflik peer dependency, mengulang dengan --legacy-peer-deps...');
        await runCmd('npm', ['install', '--include=dev', '--legacy-peer-deps'], 180_000);
      } else {
        throw npmErr;
      }
    }
    steps.push('      Dependensi npm selesai diperbarui.');

    steps.push('[5/5] Menjalankan build produksi (npm run build)...');
    await runCmd('npm', ['run', 'build'], 180_000);
    steps.push('      Build produksi selesai sukses.');

    newCommit = (await runCmd('git', ['rev-parse', '--short', 'HEAD'], 5000)).stdout;
    const summaryLog = steps.join('\n');

    await upsertSetting('app_update_last_at', new Date().toISOString(), 'Waktu terakhir update aplikasi');
    await upsertSetting('app_update_last_status', 'success', 'Status update aplikasi terakhir');
    await upsertSetting('app_update_last_log', summaryLog, 'Log update aplikasi terakhir');

    return {
      ok: true,
      steps,
      backupFile,
      previousCommit,
      newCommit,
      restartRecommended: true,
    };
  } catch (err) {
    const msg = redactGitUrl(err instanceof Error ? err.message : 'Update gagal');
    steps.push(`ERROR: ${msg}`);
    const summaryLog = steps.join('\n');

    await upsertSetting('app_update_last_at', new Date().toISOString(), 'Waktu terakhir update aplikasi').catch(() => {});
    await upsertSetting('app_update_last_status', 'failed', 'Status update aplikasi terakhir').catch(() => {});
    await upsertSetting('app_update_last_log', summaryLog, 'Log update aplikasi terakhir').catch(() => {});

    return {
      ok: false,
      steps,
      backupFile,
      previousCommit,
      newCommit: previousCommit,
      restartRecommended: false,
      error: msg,
    };
  } finally {
    updateInProgress = false;
  }
}

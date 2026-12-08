import { Router } from 'express';
import {
  requireAuth,
  requirePermission,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  applyAppUpdate,
  checkForUpdates,
  getUpdateStatus,
  initializeGitRemote,
  saveUpdateConfig,
} from '../engine/updater.ts';

const router = Router();
router.use(requireAuth);

router.get('/system/update/status', requirePermission('settings:manage'), async (_req, res) => {
  try {
    const status = await getUpdateStatus();
    res.json(status);
  } catch (err) {
    console.error('Update status error:', err);
    res.status(500).json({ error: 'Gagal membaca status pembaruan aplikasi' });
  }
});

router.put('/system/update/config', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Pengaturan sumber update hanya diizinkan untuk Super Admin' });
    return;
  }
  try {
    const repoUrl = String(req.body?.repoUrl || '');
    const branch = String(req.body?.branch || 'main');
    const updated = await saveUpdateConfig({ repoUrl, branch });
    await writeAuditLog(req, 'UPDATE_APP_CONFIG', 'system', 'updater', `Update konfigurasi Git branch=${branch}`);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Konfigurasi repository tidak valid' });
  }
});

router.post('/system/update/init-git', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Inisialisasi Git hanya diizinkan untuk Super Admin' });
    return;
  }
  try {
    const repoUrl = String(req.body?.repoUrl || '');
    const branch = String(req.body?.branch || 'main');
    const updated = await initializeGitRemote({ repoUrl, branch });
    await writeAuditLog(req, 'INIT_APP_GIT', 'system', 'updater', `Inisialisasi Git remote origin branch=${branch}`);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menghubungkan Git repository' });
  }
});

router.post('/system/update/check', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  try {
    const result = await checkForUpdates();
    await writeAuditLog(
      req,
      'CHECK_APP_UPDATE',
      'system',
      'updater',
      result.hasUpdates ? `Ditemukan ${result.behindCount} pembaruan baru` : 'Cek pembaruan: sudah versi terbaru'
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengecek pembaruan' });
  }
});

router.post('/system/update/apply', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Eksekusi update aplikasi hanya diizinkan untuk Super Admin' });
    return;
  }
  try {
    const result = await applyAppUpdate({
      actor: req.auth.username,
      createBackup: req.body?.createBackup !== false,
      forceResetLocal: Boolean(req.body?.forceResetLocal),
    });
    await writeAuditLog(
      req,
      'APPLY_APP_UPDATE',
      'system',
      'updater',
      result.ok
        ? `Update sukses (${result.previousCommit} -> ${result.newCommit}), backup: ${result.backupFile || '-'}`
        : `Update gagal: ${result.error}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menjalankan update aplikasi';
    res.status(msg.includes('sedang berjalan') ? 409 : 400).json({ error: msg });
  }
});

router.post('/system/update/restart', requirePermission('settings:manage'), async (req: AuthenticatedRequest, res) => {
  if (!req.auth?.roles.includes('super_admin')) {
    res.status(403).json({ error: 'Restart layanan server hanya diizinkan untuk Super Admin' });
    return;
  }
  if (process.env.APP_URL?.includes('.run.app')) {
    res.json({
      ok: true,
      restarting: false,
      message: 'Berjalan di mode preview cloud. Pada server Ubuntu (systemd/PM2), proses akan restart otomatis.',
    });
    return;
  }

  await writeAuditLog(req, 'RESTART_APP_SERVICE', 'system', 'updater', 'Memicu restart layanan aplikasi pasca update');
  res.json({
    ok: true,
    restarting: true,
    message: 'Layanan sedang di-restart. Halaman akan tersambung kembali dalam beberapa detik.',
  });

  setTimeout(() => {
    process.exit(0);
  }, 600);
});

export default router;

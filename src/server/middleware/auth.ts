import type { Request, Response, NextFunction } from 'express';
import { verifyBranchToken, verifySessionToken, type BranchPortalPayload, type SessionPayload } from '../crypto.ts';
import { db } from '../db/index.ts';

export interface AuthenticatedRequest extends Request {
  auth?: SessionPayload;
}

export interface BranchAuthenticatedRequest extends Request {
  branchAuth?: BranchPortalPayload;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  req.auth = payload;
  next();
}

export function requirePermission(permissionCode: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.auth.roles.includes('super_admin') || req.auth.permissions.includes(permissionCode)) {
      next();
      return;
    }
    res.status(403).json({ error: `Missing required permission: ${permissionCode}` });
  };
}

export async function requireBranchAuth(
  req: BranchAuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Silakan masuk ke Portal Cabang terlebih dahulu' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyBranchToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi Portal Cabang berakhir atau tidak valid' });
    return;
  }

  try {
    const branch = await db.queryOne<{
      id: number;
      branch_code: string;
      name: string;
      username: string;
      is_active: number | boolean;
    }>('SELECT id, branch_code, name, username, is_active FROM branches WHERE id = $1', [payload.branchId]);

    if (!branch) {
      res.status(401).json({ error: 'Akun cabang tidak ditemukan' });
      return;
    }
    if (!branch.is_active || Number(branch.is_active) === 0) {
      res.status(403).json({ error: 'Akun cabang sedang dinonaktifkan oleh Admin Utama' });
      return;
    }

    req.branchAuth = {
      ...payload,
      branchCode: branch.branch_code,
      branchName: branch.name,
      username: branch.username,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export async function writeAuditLog(
  req: AuthenticatedRequest,
  action: string,
  resourceType: string,
  resourceId: string | number,
  details: string
): Promise<void> {
  try {
    await db.run(
      `INSERT INTO audit_logs (user_id, username, action, resource_type, resource_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        req.auth?.userId ?? null,
        req.auth?.username ?? 'anonymous',
        action,
        resourceType,
        String(resourceId),
        details,
        req.ip || req.socket.remoteAddress || '',
      ]
    );
  } catch (err) {
    console.error('[AuditLog] Failed to persist audit log:', err);
  }
}

export async function writeBranchAuditLog(
  req: BranchAuthenticatedRequest,
  action: string,
  resourceType: string,
  resourceId: string | number,
  details: string
): Promise<void> {
  try {
    const actor = req.branchAuth
      ? `branch:${req.branchAuth.username}`
      : 'branch:anonymous';
    await db.run(
      `INSERT INTO audit_logs (user_id, username, action, resource_type, resource_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        null,
        actor,
        action,
        resourceType,
        String(resourceId),
        details,
        req.ip || req.socket.remoteAddress || '',
      ]
    );
  } catch (err) {
    console.error('[BranchAuditLog] Failed to persist audit log:', err);
  }
}

import type { Request, Response, NextFunction } from 'express';
import { verifySessionToken, type SessionPayload } from '../crypto.ts';
import { db } from '../db/index.ts';

export interface AuthenticatedRequest extends Request {
  auth?: SessionPayload;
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

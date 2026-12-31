import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppContextEnv, AppUser, Env } from '../types';
import { sha256Hex } from './crypto';

export const SESSION_COOKIE_NAME = 'fa_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export function isAdminEmail(env: Env, email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const list = (env.ADMIN_EMAILS || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(normalized);
}

export const sessionMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  c.set('user', null);
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    await next();
    return;
  }

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.phone, u.role, u.created_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?
     LIMIT 1`
  )
    .bind(tokenHash, now)
    .first<AppUser>();

  if (row) {
    const effectiveRole: 'user' | 'admin' =
      row.role === 'admin' || isAdminEmail(c.env, row.email) ? 'admin' : 'user';
    c.set('user', { ...row, role: effectiveRole });
  }

  await next();
};

export const requireAuth: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  await next();
};

export const requireAdmin: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (user.role !== 'admin') {
    return c.json({ error: 'Admin access required' }, 403);
  }
  await next();
};

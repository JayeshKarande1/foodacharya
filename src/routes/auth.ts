import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppContextEnv, AppUser } from '../types';
import {
  generateNumericOtp,
  randomHex,
  sha256Hex,
  timingSafeEqual,
} from '../lib/crypto';
import { sendOtpEmail } from '../lib/email';
import {
  isAdminEmail,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from '../lib/auth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const authRoutes = new Hono<AppContextEnv>();

authRoutes.post('/request-otp', async (c) => {
  if (c.env.DEV_MODE !== 'true' && !c.env.RESEND_API_KEY) {
    return c.json({ error: 'Email sign-in is not available yet.' }, 503);
  }
  let body: { email?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return c.json({ error: 'Please enter a valid email address' }, 400);
  }

  const now = Date.now();
  const windowStart = now - 15 * 60 * 1000;

  const recentCount = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM otp_codes WHERE email = ? AND created_at > ?`
  )
    .bind(email, windowStart)
    .first<{ cnt: number }>();

  if ((recentCount?.cnt ?? 0) >= 5) {
    return c.json(
      { error: 'Too many OTP requests. Please wait 15 minutes and try again.' },
      429
    );
  }

  const otp = generateNumericOtp();
  const codeHash = await sha256Hex(`${email}:${otp}`);
  const expiresAt = now + 10 * 60 * 1000;
  const otpId = randomHex(12);

  await c.env.DB.prepare(
    `INSERT INTO otp_codes (id, email, code_hash, expires_at, attempts, used, created_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)`
  )
    .bind(otpId, email, codeHash, expiresAt, now)
    .run();

  try {
    await sendOtpEmail(c.env, email, otp);
  } catch (err) {
    console.error(JSON.stringify({ event: 'otp_email_failed', email, err: String(err) }));
    return c.json({ error: 'Unable to send OTP email right now. Please try again.' }, 502);
  }

  const isDevFallback = c.env.DEV_MODE === 'true' && !c.env.RESEND_API_KEY;
  return c.json({
    ok: true,
    message: 'Verification code sent to your email.',
    ...(isDevFallback ? { devOtp: otp } : {}),
  });
});

authRoutes.post('/verify-otp', async (c) => {
  let body: { email?: string; code?: string; name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  const code = (body.code || '').trim();
  const name = body.name ? body.name.trim().slice(0, 120) : null;

  if (!EMAIL_RE.test(email)) {
    return c.json({ error: 'Valid email is required' }, 400);
  }
  if (!/^\d{6}$/.test(code)) {
    return c.json({ error: 'Please enter the 6-digit verification code' }, 400);
  }

  const now = Date.now();
  const otpRow = await c.env.DB.prepare(
    `SELECT id, code_hash, expires_at, attempts, used
     FROM otp_codes
     WHERE email = ? AND used = 0 AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(email, now)
    .first<{
      id: string;
      code_hash: string;
      expires_at: number;
      attempts: number;
      used: number;
    }>();

  if (!otpRow) {
    return c.json({ error: 'Verification code expired or not found. Please request a new one.' }, 400);
  }

  if (otpRow.attempts >= 5) {
    return c.json({ error: 'Too many incorrect attempts. Please request a new code.' }, 429);
  }

  const expectedHash = await sha256Hex(`${email}:${code}`);
  if (!timingSafeEqual(expectedHash, otpRow.code_hash)) {
    await c.env.DB.prepare(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?`)
      .bind(otpRow.id)
      .run();
    return c.json({ error: 'Incorrect verification code' }, 400);
  }

  await c.env.DB.prepare(`UPDATE otp_codes SET used = 1 WHERE id = ?`)
    .bind(otpRow.id)
    .run();

  const role: 'admin' | 'user' = isAdminEmail(c.env, email) ? 'admin' : 'user';
  let user = await c.env.DB.prepare(
    `SELECT id, email, name, phone, role, created_at FROM users WHERE email = ? LIMIT 1`
  )
    .bind(email)
    .first<AppUser>();

  if (!user) {
    const userId = randomHex(12);
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, name, role, created_at) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(userId, email, name, role, now)
      .run();
    user = { id: userId, email, name, phone: null, role, created_at: now };
  } else {
    if (user.role !== role || (name && !user.name)) {
      const nextName = user.name || name;
      await c.env.DB.prepare(`UPDATE users SET role = ?, name = ? WHERE id = ?`)
        .bind(role, nextName, user.id)
        .run();
      user = { ...user, role, name: nextName };
    }
  }

  const rawSessionToken = randomHex(32);
  const tokenHash = await sha256Hex(rawSessionToken);
  const sessionId = randomHex(12);
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(sessionId, user.id, tokenHash, expiresAt, now)
    .run();

  const isHttps = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: isHttps,
  });

  return c.json({ ok: true, user });
});

authRoutes.get('/me', (c) => {
  return c.json({ user: c.get('user') });
});

authRoutes.post('/logout', async (c) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`)
      .bind(tokenHash)
      .run();
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

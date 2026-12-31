import { Hono } from 'hono';
import type { AppContextEnv } from '../types';
import { requireAuth } from '../lib/auth';
import { getFileStream } from '../lib/storage';

interface PackRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  price_paise: number;
  validity_days: number | null;
  is_published: number;
  created_at: number;
  updated_at: number;
}

interface PackItemRow {
  id: string;
  pack_id: string;
  title: string;
  description: string;
  item_type: 'pdf' | 'image' | 'xlsx' | 'pptx';
  r2_key: string;
  mime_type: string;
  file_size: number;
  allow_download: number;
  sort_order: number;
  created_at: number;
}

interface EntitlementRow {
  expires_at: number | null;
}

function sanitizeFilename(name: string, mimeType: string): string {
  const extMap: Record<string, string> = {
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
  };
  const base = name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'resource';
  const ext = extMap[mimeType] || '';
  if (ext && !base.toLowerCase().endsWith(ext)) {
    return `${base}${ext}`;
  }
  return base;
}

export const packsRoutes = new Hono<AppContextEnv>();

packsRoutes.get('/', async (c) => {
  const user = c.get('user');
  const now = Date.now();

  const packsResult = await c.env.DB.prepare(
    `SELECT id, slug, title, description, price_paise, validity_days, is_published, created_at, updated_at
     FROM packs
     WHERE is_published = 1 OR id IN (SELECT pack_id FROM entitlements WHERE user_id=? AND (expires_at IS NULL OR expires_at>?))
     ORDER BY created_at DESC`
  ).bind(user?.id ?? '', now).all<PackRow>();

  const countsResult = await c.env.DB.prepare(
    `SELECT
       pack_id,
       COUNT(*) AS file_count,
       SUM(CASE WHEN item_type = 'pdf' THEN 1 ELSE 0 END) AS pdf_count,
       SUM(CASE WHEN item_type = 'image' THEN 1 ELSE 0 END) AS image_count,
       SUM(CASE WHEN allow_download = 1 THEN 1 ELSE 0 END) AS downloadable_count
     FROM pack_items
     GROUP BY pack_id`
  ).all<{
    pack_id: string;
    file_count: number;
    pdf_count: number;
    image_count: number;
    downloadable_count: number;
  }>();

  const countMap = new Map<
    string,
    { fileCount: number; pdfCount: number; imageCount: number; downloadableCount: number }
  >();
  for (const row of countsResult.results) {
    countMap.set(row.pack_id, {
      fileCount: Number(row.file_count),
      pdfCount: Number(row.pdf_count || 0),
      imageCount: Number(row.image_count || 0),
      downloadableCount: Number(row.downloadable_count || 0),
    });
  }

  const entitlementMap = new Map<string, number | null>();
  if (user) {
    const entResult = await c.env.DB.prepare(
      `SELECT pack_id, expires_at FROM entitlements
       WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)`
    )
      .bind(user.id, now)
      .all<{ pack_id: string; expires_at: number | null }>();
    for (const ent of entResult.results) {
      entitlementMap.set(ent.pack_id, ent.expires_at);
    }
  }

  const packs = packsResult.results.map((pack) => {
    const counts = countMap.get(pack.id) || {
      fileCount: 0,
      pdfCount: 0,
      imageCount: 0,
      downloadableCount: 0,
    };
    const isAdmin = user?.role === 'admin';
    const owned = Boolean(isAdmin || entitlementMap.has(pack.id));
    return {
      id: pack.id,
      slug: pack.slug,
      title: pack.title,
      description: pack.description,
      pricePaise: pack.price_paise,
      priceInr: pack.price_paise / 100,
      validityDays: null,
      fileCount: counts.fileCount,
      pdfCount: counts.pdfCount,
      imageCount: counts.imageCount,
      downloadableCount: counts.downloadableCount,
      owned,
      expiresAt: entitlementMap.get(pack.id) ?? null,
    };
  });

  const dev = c.env.DEV_MODE === 'true';
  const signIn = dev || Boolean(c.env.RESEND_API_KEY);
  const checkout = dev || (signIn && Boolean(c.env.RAZORPAY_KEY_ID && c.env.RAZORPAY_KEY_SECRET && c.env.RAZORPAY_WEBHOOK_SECRET));
  return c.json({ packs, checkout, signIn });
});

packsRoutes.get('/:packId', async (c) => {
  const packId = c.req.param('packId');
  const user = c.get('user');
  const now = Date.now();

  const pack = await c.env.DB.prepare(
    `SELECT id, slug, title, description, price_paise, validity_days, is_published, created_at, updated_at
     FROM packs
     WHERE id = ? OR slug = ?
     LIMIT 1`
  )
    .bind(packId, packId)
    .first<PackRow>();

  if (!pack) {
    return c.json({ error: 'Pack not found' }, 404);
  }

  let owned = user?.role === 'admin';
  let expiresAt: number | null = null;
  if (user && !owned) {
    const ent = await c.env.DB.prepare(
      `SELECT expires_at FROM entitlements
       WHERE user_id = ? AND pack_id = ? AND (expires_at IS NULL OR expires_at > ?)
       LIMIT 1`
    )
      .bind(user.id, pack.id, now)
      .first<EntitlementRow>();
    if (ent) {
      owned = true;
      expiresAt = ent.expires_at;
    }
  }

  if (!owned && !pack.is_published) return c.json({error:'Pack not found'},404);
  const itemsResult = await c.env.DB.prepare(
    `SELECT id, pack_id, title, description, item_type, mime_type, file_size, allow_download, sort_order, created_at
     FROM pack_items
     WHERE pack_id = ?
     ORDER BY (item_type = 'image') ASC, sort_order ASC, created_at ASC`
  )
    .bind(pack.id)
    .all<Omit<PackItemRow, 'r2_key'>>();

  const items = itemsResult.results.map((item) => ({
    id: item.id,
    packId: item.pack_id,
    title: item.title,
    description: item.description,
    itemType: item.item_type,
    mimeType: item.mime_type,
    fileSize: item.file_size,
    allowDownload: item.allow_download === 1,
    sortOrder: item.sort_order,
  }));

  return c.json({
    pack: {
      id: pack.id,
      slug: pack.slug,
      title: pack.title,
      description: pack.description,
      pricePaise: pack.price_paise,
      priceInr: pack.price_paise / 100,
      validityDays: null,
      owned,
      expiresAt,
    },
    items,
  });
});

packsRoutes.get('/:packId/items/:itemId/content', requireAuth, async (c) => {
  const user = c.get('user')!;
  const packId = c.req.param('packId');
  const itemId = c.req.param('itemId');
  const wantsDownload = c.req.query('download') === '1';
  const now = Date.now();

  if (user.role !== 'admin') {
    const ent = await c.env.DB.prepare(
      `SELECT id FROM entitlements
       WHERE user_id = ? AND pack_id = ? AND (expires_at IS NULL OR expires_at > ?)
       LIMIT 1`
    )
      .bind(user.id, packId, now)
      .first<{ id: string }>();

    if (!ent) {
      return c.json({ error: 'Access denied. Please purchase this pack first.' }, 403);
    }
  }

  const item = await c.env.DB.prepare(
    `SELECT id, pack_id, title, item_type, r2_key, mime_type, allow_download
     FROM pack_items
     WHERE id = ? AND pack_id = ?
     LIMIT 1`
  )
    .bind(itemId, packId)
    .first<Pick<PackItemRow, 'id' | 'pack_id' | 'title' | 'item_type' | 'r2_key' | 'mime_type' | 'allow_download'>>();

  if (!item) {
    return c.json({ error: 'Item not found' }, 404);
  }

  const downloadOnly = item.item_type === 'xlsx' || item.item_type === 'pptx' ||
    (packId === 'complete' && item.item_type === 'image' && item.allow_download === 1);
  if (downloadOnly && !wantsDownload) return c.json({error:'Download required'},400);
  if (wantsDownload && item.allow_download !== 1) {
    return c.json({ error: 'Download not allowed for this file' }, 403);
  }

  const stream = await getFileStream(c.env.DB, item.id);
  if (!stream) {
    return c.json({ error: 'Stored file missing' }, 404);
  }

  const headers = new Headers();
  headers.set('Content-Type', item.mime_type);
  headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');

  const safeName = sanitizeFilename(item.title, item.mime_type);
  if (wantsDownload && item.allow_download === 1) {
    headers.set('Content-Disposition', `attachment; filename="${safeName}"`);
  } else {
    headers.set('Content-Disposition', `inline; filename="${safeName}"`);
  }

  return new Response(stream, { status: 200, headers });
});

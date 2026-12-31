import { Hono } from 'hono';
import type { AppContextEnv } from '../types';
import { isAdminEmail, requireAdmin, requireAuth } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { grantPackEntitlement } from './payments';
import { deleteFile, MAX_FILE_BYTES, putFile } from '../lib/storage';

const ALLOWED_MIME_TYPES: Record<string, 'pdf' | 'image' | 'xlsx' | 'pptx'> = {
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/pdf': 'pdf',
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
};

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `pack-${randomHex(4)}`;
}

export const adminRoutes = new Hono<AppContextEnv>();

adminRoutes.use('*', requireAuth, requireAdmin);

adminRoutes.get('/packs', async (c) => {
  const packsRes = await c.env.DB.prepare(
    `SELECT id, slug, title, description, price_paise, validity_days, is_published, created_at, updated_at
     FROM packs
     ORDER BY created_at DESC`
  ).all<{
    id: string;
    slug: string;
    title: string;
    description: string;
    price_paise: number;
    validity_days: number | null;
    is_published: number;
    created_at: number;
    updated_at: number;
  }>();

  const itemsRes = await c.env.DB.prepare(
    `SELECT id, pack_id, title, description, item_type, mime_type, file_size, allow_download, sort_order, created_at
     FROM pack_items
     ORDER BY sort_order ASC, created_at ASC`
  ).all<{
    id: string;
    pack_id: string;
    title: string;
    description: string;
    item_type: 'pdf' | 'image' | 'xlsx' | 'pptx';
    mime_type: string;
    file_size: number;
    allow_download: number;
    sort_order: number;
    created_at: number;
  }>();

  const itemsByPack = new Map<string, Array<Record<string, unknown>>>();
  for (const item of itemsRes.results) {
    const list = itemsByPack.get(item.pack_id) || [];
    list.push({
      id: item.id,
      packId: item.pack_id,
      title: item.title,
      description: item.description,
      itemType: item.item_type,
      mimeType: item.mime_type,
      fileSize: item.file_size,
      allowDownload: item.allow_download === 1,
      sortOrder: item.sort_order,
      createdAt: item.created_at,
    });
    itemsByPack.set(item.pack_id, list);
  }

  const packs = packsRes.results.map((pack) => ({
    id: pack.id,
    slug: pack.slug,
    title: pack.title,
    description: pack.description,
    pricePaise: pack.price_paise,
    priceInr: Math.round(pack.price_paise / 100),
    validityDays: pack.validity_days,
    isPublished: pack.is_published === 1,
    createdAt: pack.created_at,
    updatedAt: pack.updated_at,
    items: itemsByPack.get(pack.id) || [],
  }));

  return c.json({ packs });
});

adminRoutes.post('/packs', async (c) => {
  let body: {
    title?: string;
    slug?: string;
    description?: string;
    priceInr?: number;
    isPublished?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const title = (body.title || '').trim();
  if (!title) {
    return c.json({ error: 'Pack title is required' }, 400);
  }

  const priceInr = Number(body.priceInr);
  if (!Number.isFinite(priceInr) || priceInr < 1) {
    return c.json({ error: 'Price must be at least ₹1' }, 400);
  }

  const pricePaise = Math.round(priceInr * 100);
  const validityDays = null;
  const slug = slugify(body.slug || title);
  const id = randomHex(12);
  const now = Date.now();
  const isPublished = body.isPublished ? 1 : 0;
  const description = (body.description || '').trim();

  try {
    await c.env.DB.prepare(
      `INSERT INTO packs (id, slug, title, description, price_paise, validity_days, is_published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, slug, title, description, pricePaise, validityDays, isPublished, now, now)
      .run();
  } catch (err) {
    return c.json({ error: `Could not create pack (slug may already exist): ${String(err)}` }, 409);
  }

  return c.json(
    {
      pack: {
        id,
        slug,
        title,
        description,
        pricePaise,
        priceInr: Math.round(pricePaise / 100),
        validityDays,
        isPublished: isPublished === 1,
        items: [],
      },
    },
    201
  );
});

adminRoutes.patch('/packs/:packId', async (c) => {
  const packId = c.req.param('packId');
  let body: {
    title?: string;
    slug?: string;
    description?: string;
    priceInr?: number;
    isPublished?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, slug, title, description, price_paise, validity_days, is_published FROM packs WHERE id = ? LIMIT 1`
  )
    .bind(packId)
    .first<{
      id: string;
      slug: string;
      title: string;
      description: string;
      price_paise: number;
      validity_days: number | null;
      is_published: number;
    }>();

  if (!existing) {
    return c.json({ error: 'Pack not found' }, 404);
  }

  const title = body.title !== undefined ? body.title.trim() : existing.title;
  if (!title) {
    return c.json({ error: 'Pack title cannot be empty' }, 400);
  }
  const slug = body.slug !== undefined ? slugify(body.slug) : existing.slug;
  const description =
    body.description !== undefined ? body.description.trim() : existing.description;
  const pricePaise =
    body.priceInr !== undefined ? Math.round(Number(body.priceInr) * 100) : existing.price_paise;
  if (!Number.isFinite(pricePaise) || pricePaise < 100) {
    return c.json({ error: 'Price must be at least ₹1' }, 400);
  }
  const validityDays = null;
  const isPublished =
    body.isPublished !== undefined ? (body.isPublished ? 1 : 0) : existing.is_published;
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE packs
     SET title = ?, slug = ?, description = ?, price_paise = ?, validity_days = ?, is_published = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(title, slug, description, pricePaise, validityDays, isPublished, now, packId)
    .run();

  return c.json({
    pack: {
      id: packId,
      slug,
      title,
      description,
      pricePaise,
      priceInr: Math.round(pricePaise / 100),
      validityDays,
      isPublished: isPublished === 1,
    },
  });
});

adminRoutes.delete('/packs/:packId', async (c) => {
  const packId = c.req.param('packId');

  if (await c.env.DB.prepare('SELECT id FROM orders WHERE pack_id=? UNION ALL SELECT id FROM entitlements WHERE pack_id=? LIMIT 1').bind(packId,packId).first())
    return c.json({ error:'This pack has orders or grants. Unpublish it instead.' },409);
  const res = await c.env.DB.prepare(
    `DELETE FROM packs WHERE id = ? AND NOT EXISTS (SELECT 1 FROM orders WHERE pack_id = packs.id) AND NOT EXISTS (SELECT 1 FROM entitlements WHERE pack_id = packs.id)`
  )
    .bind(packId)
    .run();
  if (!res.meta.changes) {
    return c.json({ error: 'Pack not found' }, 404);
  }
  return c.json({ ok: true });
});

adminRoutes.post('/packs/:packId/items', async (c) => {
  const packId = c.req.param('packId');

  const pack = await c.env.DB.prepare(`SELECT id FROM packs WHERE id = ? LIMIT 1`)
    .bind(packId)
    .first<{ id: string }>();
  if (!pack) {
    return c.json({ error: 'Pack not found' }, 404);
  }

  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: 'Expected multipart/form-data' }, 400);
  }

  const fileEntry = formData.get('file');
  if (!fileEntry || typeof fileEntry === 'string') {
    return c.json({ error: 'File is required' }, 400);
  }

  const file = fileEntry as File;
  const rawMime = (file.type || '').toLowerCase();
  let itemType = ALLOWED_MIME_TYPES[rawMime];
  let mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  if (!itemType && file.name) {
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.pdf')) {
      itemType = 'pdf';
      mimeType = 'application/pdf';
    } else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
      itemType = 'image';
      mimeType = 'image/jpeg';
    } else if (lowerName.endsWith('.png')) {
      itemType = 'image';
      mimeType = 'image/png';
    } else if (lowerName.endsWith('.webp')) {
      itemType = 'image';
      mimeType = 'image/webp';
    }
  }

  if (!itemType) {
    return c.json(
      { error: 'Unsupported file type. Only XLSX, PPTX, PDF, JPG, PNG, and WEBP are allowed.' },
      400
    );
  }

  if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
    return c.json({ error: 'File must be between 1 byte and 10 MB' }, 400);
  }

  const titleField = formData.get('title');
  const title =
    (typeof titleField === 'string' && titleField.trim()) ||
    file.name.replace(/\.[^.]+$/, '') ||
    'Untitled resource';
  const descField = formData.get('description');
  const description = typeof descField === 'string' ? descField.trim() : '';
  const allowDownloadField = formData.get('allowDownload');
  const allowDownload =
    itemType === 'xlsx' || itemType === 'pptx' || allowDownloadField === '1' || allowDownloadField === 'true' ? 1 : 0;

  const itemId = randomHex(12);
  const storageKey = `d1:${itemId}`;
  const now = Date.now();

  const maxSortRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM pack_items WHERE pack_id = ?`
  )
    .bind(packId)
    .first<{ max_sort: number }>();
  const sortOrder = Number(maxSortRow?.max_sort ?? -1) + 1;

  const bytes = new Uint8Array(await file.arrayBuffer());

  await c.env.DB.prepare(
    `INSERT INTO pack_items
     (id, pack_id, title, description, item_type, r2_key, mime_type, file_size, allow_download, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      itemId,
      packId,
      title,
      description,
      itemType,
      storageKey,
      mimeType,
      bytes.byteLength,
      allowDownload,
      sortOrder,
      now
    )
    .run();

  try {
    await putFile(c.env.DB, itemId, bytes);
  } catch (err) {
    await c.env.DB.prepare(`DELETE FROM pack_items WHERE id = ?`).bind(itemId).run();
    console.error(JSON.stringify({ event: 'd1_put_file_failed', itemId, err: String(err) }));
    return c.json({ error: 'Failed to store uploaded file in database' }, 500);
  }

  return c.json(
    {
      item: {
        id: itemId,
        packId,
        title,
        description,
        itemType,
        mimeType,
        fileSize: file.size,
        allowDownload: allowDownload === 1,
        sortOrder,
        createdAt: now,
      },
    },
    201
  );
});

adminRoutes.patch('/packs/:packId/items/:itemId', async (c) => {
  const packId = c.req.param('packId');
  const itemId = c.req.param('itemId');

  let body: {
    title?: string;
    description?: string;
    allowDownload?: boolean;
    sortOrder?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, title, description, item_type, allow_download, sort_order
     FROM pack_items
     WHERE id = ? AND pack_id = ?
     LIMIT 1`
  )
    .bind(itemId, packId)
    .first<{
      id: string;
      title: string;
      description: string;
      item_type: string;
      allow_download: number;
      sort_order: number;
    }>();

  if (!existing) {
    return c.json({ error: 'Item not found' }, 404);
  }

  const title = body.title !== undefined ? body.title.trim() : existing.title;
  const description =
    body.description !== undefined ? body.description.trim() : existing.description;
  const allowDownload =
    ['xlsx','pptx'].includes(existing.item_type) ? 1 : body.allowDownload !== undefined
      ? body.allowDownload
        ? 1
        : 0
      : existing.allow_download;
  const sortOrder =
    body.sortOrder !== undefined ? Math.round(Number(body.sortOrder)) : existing.sort_order;

  await c.env.DB.prepare(
    `UPDATE pack_items
     SET title = ?, description = ?, allow_download = ?, sort_order = ?
     WHERE id = ? AND pack_id = ?`
  )
    .bind(title, description, allowDownload, sortOrder, itemId, packId)
    .run();

  return c.json({
    item: {
      id: itemId,
      packId,
      title,
      description,
      allowDownload: allowDownload === 1,
      sortOrder,
    },
  });
});

adminRoutes.delete('/packs/:packId/items/:itemId', async (c) => {
  const packId = c.req.param('packId');
  const itemId = c.req.param('itemId');

  const existing = await c.env.DB.prepare(
    `SELECT id FROM pack_items WHERE id = ? AND pack_id = ? LIMIT 1`
  )
    .bind(itemId, packId)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Item not found' }, 404);
  }

  await deleteFile(c.env.DB, existing.id);
  await c.env.DB.prepare(`DELETE FROM pack_items WHERE id = ? AND pack_id = ?`)
    .bind(itemId, packId)
    .run();

  return c.json({ ok: true });
});

adminRoutes.get('/orders', async (c) => {
  const ordersRes = await c.env.DB.prepare(
    `SELECT
       o.id,
       o.razorpay_order_id,
       o.razorpay_payment_id,
       o.amount_paise,
       o.currency,
       o.display_status AS status,
       o.created_at,
       o.paid_at,
       u.email AS user_email,
       p.id AS pack_id,
       p.title AS pack_title
     FROM order_history o
     INNER JOIN users u ON u.id = o.user_id
     INNER JOIN packs p ON p.id = o.pack_id
     ORDER BY o.created_at DESC
     LIMIT 100`
  ).all<{
    id: string;
    razorpay_order_id: string;
    razorpay_payment_id: string | null;
    amount_paise: number;
    currency: string;
    status: string;
    created_at: number;
    paid_at: number | null;
    user_email: string;
    pack_id: string;
    pack_title: string;
  }>();

  return c.json({ orders: ordersRes.results });
});

adminRoutes.post('/entitlements/grant', async (c) => {
  let body: { email?: string; packId?: string; validityDays?: number | null };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  const packId = (body.packId || '').trim();
  if (!email || !email.includes('@') || !packId) {
    return c.json({ error: 'Valid email and packId are required' }, 400);
  }

  const pack = await c.env.DB.prepare(
    `SELECT id, validity_days FROM packs WHERE id = ? LIMIT 1`
  )
    .bind(packId)
    .first<{ id: string; validity_days: number | null }>();
  if (!pack) {
    return c.json({ error: 'Pack not found' }, 404);
  }

  const now = Date.now();
  let user = await c.env.DB.prepare(`SELECT id FROM users WHERE email = ? LIMIT 1`)
    .bind(email)
    .first<{ id: string }>();

  if (!user) {
    const userId = randomHex(12);
    const role = isAdminEmail(c.env, email) ? 'admin' : 'user';
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, role, created_at) VALUES (?, ?, ?, ?)`
    )
      .bind(userId, email, role, now)
      .run();
    user = { id: userId };
  }

  const validityDays =
    body.validityDays !== undefined
      ? body.validityDays && Number(body.validityDays) > 0
        ? Math.round(Number(body.validityDays))
        : null
      : pack.validity_days;

  const expiresAt = await grantPackEntitlement(
    c.env.DB,
    user.id,
    pack.id,
    null,
    validityDays,
    now
  );

  return c.json({ ok: true, email, packId: pack.id, expiresAt });
});

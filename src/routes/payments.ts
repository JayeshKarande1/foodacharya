import { Hono } from 'hono';
import type { AppContextEnv, Env } from '../types';
import { requireAuth } from '../lib/auth';
import { hmacSha256Hex, randomHex, timingSafeEqual } from '../lib/crypto';

interface PackForOrder {
  id: string;
  title: string;
  price_paise: number;
  validity_days: number | null;
  is_published: number;
}

interface OrderRow {
  id: string;
  user_id: string;
  pack_id: string;
  razorpay_order_id: string;
  amount_paise: number;
  status: string;
}

export async function grantPackEntitlement(
  db: D1Database,
  userId: string,
  packId: string,
  orderId: string | null,
  validityDays: number | null,
  now: number
): Promise<number | null> {
  const expiresAt = validityDays ? now + validityDays * 86_400_000 : null;
  const entId = randomHex(12);
  await db
    .prepare(
      `INSERT INTO entitlements (id, user_id, pack_id, order_id, granted_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, pack_id) DO UPDATE SET
         order_id = excluded.order_id,
         granted_at = excluded.granted_at,
         expires_at = excluded.expires_at
       WHERE entitlements.order_id IS NULL`
    )
    .bind(entId, userId, packId, orderId, now, expiresAt)
    .run();
  return expiresAt;
}

export const paymentsRoutes = new Hono<AppContextEnv>();

paymentsRoutes.post('/create-order', requireAuth, async (c) => {
  const user = c.get('user')!;
  let body: { packId?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const packId = (body.packId || '').trim();
  if (!packId) {
    return c.json({ error: 'packId is required' }, 400);
  }

  const pack = await c.env.DB.prepare(
    `SELECT id, title, price_paise, validity_days, is_published
     FROM packs
     WHERE id = ?
     LIMIT 1`
  )
    .bind(packId)
    .first<PackForOrder>();

  if (!pack || pack.is_published !== 1) {
    return c.json({ error: 'Pack not found or not available' }, 404);
  }

  if (pack.price_paise < 100) {
    return c.json({ error: 'Invalid pack price' }, 400);
  }

  const now = Date.now();
  const existingEntitlement = await c.env.DB.prepare(
    `SELECT id FROM entitlements
     WHERE user_id = ? AND pack_id = ? AND (expires_at IS NULL OR expires_at > ?)
     LIMIT 1`
  )
    .bind(user.id, pack.id, now)
    .first<{ id: string }>();

  if (existingEntitlement) {
    return c.json({ error: 'You already own this pack' }, 409);
  }

  if (c.env.DEV_MODE !== 'true' && !c.env.RAZORPAY_WEBHOOK_SECRET)
    return c.json({error:'Checkout is not configured yet'},503);
  const internalOrderId = randomHex(12);

  if (c.env.RAZORPAY_KEY_ID && c.env.RAZORPAY_KEY_SECRET) {
    const authHeader = 'Basic ' + btoa(`${c.env.RAZORPAY_KEY_ID}:${c.env.RAZORPAY_KEY_SECRET}`);
    const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: pack.price_paise,
        currency: 'INR',
        receipt: internalOrderId,
        notes: {
          pack_id: pack.id,
          user_id: user.id,
          user_email: user.email,
        },
      }),
    });

    if (!rzpResp.ok) {
      const errText = await rzpResp.text();
      console.error(
        JSON.stringify({ event: 'razorpay_order_error', status: rzpResp.status, body: errText })
      );
      return c.json({ error: 'Payment gateway order creation failed' }, 502);
    }

    const rzpData = (await rzpResp.json()) as { id: string; amount: number; currency: string };
    await c.env.DB.prepare(
      `INSERT INTO orders (id, user_id, pack_id, razorpay_order_id, amount_paise, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'INR', 'created', ?)`
    )
      .bind(internalOrderId, user.id, pack.id, rzpData.id, pack.price_paise, now)
      .run();

    return c.json({
      mode: 'razorpay',
      keyId: c.env.RAZORPAY_KEY_ID,
      orderId: rzpData.id,
      amount: rzpData.amount,
      currency: rzpData.currency,
      packTitle: pack.title,
      userEmail: user.email,
    });
  }

  if (c.env.DEV_MODE === 'true') {
    const mockOrderId = `order_mock_${randomHex(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO orders (id, user_id, pack_id, razorpay_order_id, amount_paise, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'INR', 'created', ?)`
    )
      .bind(internalOrderId, user.id, pack.id, mockOrderId, pack.price_paise, now)
      .run();

    return c.json({
      mode: 'mock',
      orderId: mockOrderId,
      amount: pack.price_paise,
      currency: 'INR',
      packTitle: pack.title,
      userEmail: user.email,
    });
  }

  return c.json(
    { error: 'Razorpay credentials are not configured on the server.' },
    503
  );
});

paymentsRoutes.post('/verify', requireAuth, async (c) => {
  const user = c.get('user')!;
  let body: {
    razorpay_order_id?: string;
    razorpay_payment_id?: string;
    razorpay_signature?: string;
    mock_order_id?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const orderId = (body.razorpay_order_id || body.mock_order_id || '').trim();
  if (!orderId) {
    return c.json({ error: 'Order ID is required' }, 400);
  }

  const order = await c.env.DB.prepare(
    `SELECT id, user_id, pack_id, razorpay_order_id, amount_paise, status
     FROM orders
     WHERE razorpay_order_id = ? AND user_id = ?
     LIMIT 1`
  )
    .bind(orderId, user.id)
    .first<OrderRow>();

  if (!order) {
    return c.json({ error: 'Order not found' }, 404);
  }

  let paymentId = '';
  if (body.mock_order_id) {
    if (c.env.DEV_MODE !== 'true' || !orderId.startsWith('order_mock_')) {
      return c.json({ error: 'Mock payment verification is disabled' }, 403);
    }
    paymentId = `pay_mock_${randomHex(8)}`;
  } else {
    const rzpOrderId = (body.razorpay_order_id || '').trim();
    const rzpPaymentId = (body.razorpay_payment_id || '').trim();
    const rzpSignature = (body.razorpay_signature || '').trim();

    if (!rzpOrderId || !rzpPaymentId || !rzpSignature) {
      return c.json({ error: 'Incomplete Razorpay payment verification payload' }, 400);
    }
    if (!c.env.RAZORPAY_KEY_SECRET) {
      return c.json({ error: 'Razorpay key secret not configured' }, 503);
    }

    const expectedSig = await hmacSha256Hex(
      c.env.RAZORPAY_KEY_SECRET,
      `${rzpOrderId}|${rzpPaymentId}`
    );
    if (!timingSafeEqual(expectedSig, rzpSignature)) {
      return c.json({ error: 'Invalid payment signature' }, 400);
    }
    paymentId = rzpPaymentId;
  }

  if (body.mock_order_id) {
    await c.env.DB.prepare("UPDATE orders SET status='paid', paid_at=?, razorpay_payment_id=? WHERE id=? AND status!='paid'")
      .bind(Date.now(),paymentId,order.id).run();
  } else {
    await syncOrder(c.env, order, paymentId);
  }
  return c.json(await result(c.env,order.id));
});

interface Payment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded: number;
}

async function gateway<T>(env: Env, path: string): Promise<T> {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw new Error('Gateway unavailable');
  const response = await fetch('https://api.razorpay.com/v1/' + path, {
    headers: { Authorization: 'Basic ' + btoa(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET) }
  });
  if (!response.ok) throw new Error('Payment lookup failed');
  return response.json<T>();
}

async function result(env: Env, id: string) {
  const row = await env.DB.prepare('SELECT display_status AS status, pack_id AS packId FROM order_history WHERE id=?')
    .bind(id).first<{status:string;packId:string}>();
  return { ...row, ok: row?.status === 'paid' || row?.status === 'partially refunded' };
}

async function syncOrder(env: Env, order: OrderRow, id?: string) {
  const payments = id ? [await gateway<Payment>(env,'payments/' + encodeURIComponent(id))]
    : (await gateway<{items:Payment[]}>(env,'orders/' + encodeURIComponent(order.razorpay_order_id) + '/payments')).items;
  const p = payments.find(v => v.status === 'captured' || v.status === 'refunded');
  if (!p) {
    if (payments.length && payments.every(v => v.status === 'failed' && v.order_id === order.razorpay_order_id)) {
      await env.DB.prepare("UPDATE orders SET status='failed' WHERE id=? AND status='created'").bind(order.id).run();
    }
    return;
  }
  if (!p.id || (id && id !== p.id) || p.order_id !== order.razorpay_order_id ||
      p.amount !== order.amount_paise || p.currency !== 'INR' || p.captured !== true ||
      !Number.isSafeInteger(p.amount_refunded) || p.amount_refunded < 0 || p.amount_refunded > p.amount ||
      (p.status === 'refunded' && p.amount_refunded !== p.amount)) {
    throw new Error('Gateway payment does not match order');
  }
  // SQL triggers grant or revoke in the same transaction. Older responses cannot undo refunds.
  await env.DB.prepare(`UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,?),
    razorpay_payment_id=?,refunded=MAX(refunded,?)
    WHERE id=? AND (razorpay_payment_id IS NULL OR razorpay_payment_id=?)`)
    .bind(Date.now(),p.id,p.amount_refunded,order.id,p.id).run();
  if (!env.RESEND_API_KEY) return;
  const receipt = await env.DB.prepare(`SELECT u.email,p.title FROM orders o JOIN users u ON u.id=o.user_id
    JOIN packs p ON p.id=o.pack_id WHERE o.id=? AND o.razorpay_payment_id=? AND o.refunded=0 AND o.receipt_sent=0`)
    .bind(order.id,p.id).first<{email:string;title:string}>();
  if (!receipt) return;
  try {
    const sent = await fetch('https://api.resend.com/emails', {
      method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'receipt-'+order.id},
      body:JSON.stringify({from:env.EMAIL_FROM,to:[receipt.email],subject:'Foodaacharya payment confirmation',
        text:[receipt.title,'INR '+(p.amount/100).toFixed(2),'Payment ID '+p.id,'Open your library at https://foodaacharya.in/portal'].join('\n')})
    });
    if (!sent.ok) throw new Error('Delivery failed');
    await env.DB.prepare('UPDATE orders SET receipt_sent=1 WHERE id=?').bind(order.id).run();
  } catch {
    console.error('Receipt pending',order.id);
  }
}

paymentsRoutes.get('/history',requireAuth,async c => {
  const rows = await c.env.DB.prepare(`SELECT o.id,o.razorpay_order_id AS reference,o.amount_paise,o.refunded,
    o.display_status AS status,o.created_at,p.title FROM order_history o JOIN packs p ON p.id=o.pack_id
    WHERE o.user_id=? ORDER BY o.created_at DESC LIMIT 100`).bind(c.get('user')!.id).all();
  return c.json({orders:rows.results});
});

paymentsRoutes.post('/:id/check',requireAuth,async c => {
  const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id=? AND user_id=?')
    .bind(c.req.param('id'),c.get('user')!.id).first<OrderRow>();
  if (!order) return c.json({error:'Order not found'},404);
  if (!order.razorpay_order_id.startsWith('order_mock_')) await syncOrder(c.env,order);
  return c.json(await result(c.env,order.id));
});

export const webhooksRoutes = new Hono<AppContextEnv>();

webhooksRoutes.post('/razorpay', async (c) => {
  const secret = c.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    return c.json({ error: 'Webhook secret not configured' }, 503);
  }

  const signature = (c.req.header('X-Razorpay-Signature') || '').trim();
  if (!signature) {
    return c.json({ error: 'Missing webhook signature' }, 400);
  }

  const rawBody = await c.req.text();
  const expectedSig = await hmacSha256Hex(secret, rawBody);
  if (!timingSafeEqual(expectedSig, signature)) {
    return c.json({ error: 'Invalid webhook signature' }, 400);
  }

  const event = JSON.parse(rawBody);
  if (!['payment.captured','payment.failed','order.paid','refund.processed','payment.refunded'].includes(event.event))
    return c.json({ok:true});
  const payment = event.payload?.payment?.entity;
  const id = payment?.id || event.payload?.refund?.entity?.payment_id;
  let reference = payment?.order_id || event.payload?.order?.entity?.id;
  if (!reference && id) reference = (await gateway<Payment>(c.env,'payments/'+encodeURIComponent(id))).order_id;
  if (!reference) return c.json({error:'Missing order'},400);
  const order = await c.env.DB.prepare('SELECT * FROM orders WHERE razorpay_order_id=?').bind(reference).first<OrderRow>();
  if (order) await syncOrder(c.env,order,id);
  return c.json({ok:true});
});

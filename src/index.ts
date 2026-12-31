import { Hono } from 'hono';
import type { AppContextEnv } from './types';
import { sessionMiddleware } from './lib/auth';
import { authRoutes } from './routes/auth';
import { packsRoutes } from './routes/packs';
import { paymentsRoutes, webhooksRoutes } from './routes/payments';
import { adminRoutes } from './routes/admin';

const app = new Hono<AppContextEnv>();

app.onError((err, c) => {
  console.error(
    JSON.stringify({
      event: 'unhandled_error',
      path: c.req.path,
      method: c.req.method,
      error: err instanceof Error ? err.message : String(err),
    })
  );
  return c.json({ error: 'Internal server error' }, 500);
});

app.use('/api/*', sessionMiddleware);

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'foodacharya-paid-resources' });
});

app.route('/api/auth', authRoutes);
app.route('/api/packs', packsRoutes);
app.route('/api/payments', paymentsRoutes);
app.route('/api/webhooks', webhooksRoutes);
app.route('/api/admin', adminRoutes);

app.all('/api/*', (c) => {
  return c.json({ error: 'API route not found' }, 404);
});

app.all('*', async (c) => {
  const url = new URL(c.req.url);
  const cleanHtmlRoutes: Record<string, string> = {
    '/portal': '/portal.html',
    '/portal/': '/portal.html',
    '/admin': '/admin.html',
    '/admin/': '/admin.html',
    '/about': '/about.html',
    '/about/': '/about.html',
    '/contact': '/contact.html',
    '/contact/': '/contact.html',
    '/privacy-policy': '/privacy-policy.html',
    '/privacy-policy/': '/privacy-policy.html',
    '/terms': '/terms.html',
    '/terms/': '/terms.html',
  };
  if (cleanHtmlRoutes[url.pathname]) {
    url.pathname = cleanHtmlRoutes[url.pathname];
    return c.env.ASSETS.fetch(new Request(url.toString(), c.req.raw));
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;

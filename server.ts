import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { db } from './src/server/db/index.ts';
import { verifySessionToken } from './src/server/crypto.ts';
import { initNotificationWorker } from './src/server/engine/notifications.ts';
import { scheduler } from './src/server/engine/scheduler.ts';
import authRoutes from './src/server/routes/auth.ts';
import devicesRoutes from './src/server/routes/devices.ts';
import monitoringRoutes from './src/server/routes/monitoring.ts';
import topologyRoutes from './src/server/routes/topology.ts';
import alertsRoutes from './src/server/routes/alerts.ts';
import adminRoutes from './src/server/routes/admin.ts';
import latencyRoutes from './src/server/routes/latency.ts';
import pppoeRoutes from './src/server/routes/pppoe.ts';
import billingCustomersRoutes from './src/server/routes/billingCustomers.ts';
import billingInvoicesRoutes from './src/server/routes/billingInvoices.ts';
import billingPaymentsRoutes from './src/server/routes/billingPayments.ts';
import billingMikrotikRoutes from './src/server/routes/billingMikrotik.ts';
import billingWhatsappRoutes from './src/server/routes/billingWhatsapp.ts';
import billingAdminRoutes from './src/server/routes/billingAdmin.ts';
import systemUpdateRoutes from './src/server/routes/systemUpdate.ts';
import fiberRoutes, { fiberTileProxyRouter } from './src/server/routes/fiber.ts';
import genieacsRoutes from './src/server/routes/genieacs.ts';
import portalRoutes from './src/server/routes/portal.ts';
import branchPortalRoutes from './src/server/routes/branchPortal.ts';
import billingBranchesRoutes from './src/server/routes/billingBranches.ts';
import dashboardWidgetsRoutes from './src/server/routes/dashboardWidgets.ts';
import billingHotspotRoutes, { hotspotPublicRouter } from './src/server/routes/billingHotspot.ts';
import { startBillingWorkers } from './src/server/billing/billingEngine.ts';
import { initWhatsAppAutoRestore } from './src/server/billing/whatsappGateway.ts';

async function bootstrap(): Promise<void> {
  await db.initSchemaAndSeeds();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: false,
    },
  });

  // Authenticate WebSocket handshakes with Bearer token
  io.use((socket, next) => {
    const token = String(socket.handshake.auth?.token || '');
    const payload = verifySessionToken(token);
    if (!payload) {
      next(new Error('Unauthorized'));
      return;
    }
    socket.data.user = payload;
    next();
  });

  io.on('connection', (socket) => {
    socket.emit('ws:ready', { connectedAt: new Date().toISOString() });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', db: db.engine, timestamp: new Date().toISOString() });
  });

  const wrapRouterAsync = (router: express.Router): express.Router => {
    const stack = (router as unknown as {
      stack?: Array<{
        route?: {
          stack: Array<{ handle: (...args: unknown[]) => unknown }>;
        };
      }>;
    }).stack;
    if (Array.isArray(stack)) {
      for (const layer of stack) {
        if (layer.route && Array.isArray(layer.route.stack)) {
          for (const routeLayer of layer.route.stack) {
            const orig = routeLayer.handle;
            if (typeof orig === 'function' && orig.length < 4) {
              routeLayer.handle = (...args: unknown[]) => {
                const next = args[2] as ((err?: unknown) => void) | undefined;
                try {
                  const ret = orig(...args);
                  if (ret && typeof (ret as Promise<unknown>).catch === 'function' && typeof next === 'function') {
                    (ret as Promise<unknown>).catch(next);
                  }
                } catch (err) {
                  if (typeof next === 'function') next(err);
                }
              };
            }
          }
        }
      }
    }
    return router;
  };

  app.use('/api/auth', wrapRouterAsync(authRoutes));
  app.use('/api', wrapRouterAsync(portalRoutes));
  app.use('/api', wrapRouterAsync(branchPortalRoutes));
  app.use('/api', wrapRouterAsync(fiberTileProxyRouter));
  app.use('/api', wrapRouterAsync(devicesRoutes));
  app.use('/api', wrapRouterAsync(monitoringRoutes));
  app.use('/api', wrapRouterAsync(topologyRoutes));
  app.use('/api', wrapRouterAsync(alertsRoutes));
  app.use('/api', wrapRouterAsync(adminRoutes));
  app.use('/api', wrapRouterAsync(latencyRoutes));
  app.use('/api', wrapRouterAsync(pppoeRoutes));
  app.use('/api', wrapRouterAsync(billingCustomersRoutes));
  app.use('/api', wrapRouterAsync(billingBranchesRoutes));
  app.use('/api', wrapRouterAsync(billingInvoicesRoutes));
  app.use('/api', wrapRouterAsync(billingPaymentsRoutes));
  app.use('/api', wrapRouterAsync(billingMikrotikRoutes));
  app.use('/api', wrapRouterAsync(billingWhatsappRoutes));
  app.use('/api', wrapRouterAsync(billingAdminRoutes));
  app.use('/api', wrapRouterAsync(systemUpdateRoutes));
  app.use('/api', wrapRouterAsync(fiberRoutes));
  app.use('/api', wrapRouterAsync(genieacsRoutes));
  app.use('/api', wrapRouterAsync(billingHotspotRoutes));
  app.use('/api', wrapRouterAsync(dashboardWidgetsRoutes));
  app.use(wrapRouterAsync(hotspotPublicRouter));

  // Ensure unmatched /api/* and async route errors always return JSON instead of HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan' });
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err);
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal server';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  const isCloudPreview = Boolean(process.env.APP_URL?.includes('.run.app'));

  const getPortalMetaForPath = (reqPath: string) => {
    if (reqPath === '/cabang' || reqPath.startsWith('/cabang/')) {
      return {
        manifest: '/manifest-cabang.webmanifest',
        title: 'NetWatch Cabang — Portal Cabang',
        appTitle: 'NW Cabang',
      };
    }
    if (reqPath === '/portal' || reqPath.startsWith('/portal/')) {
      return {
        manifest: '/manifest-portal.webmanifest',
        title: 'NetWatch Portal — Portal Pelanggan',
        appTitle: 'NW Portal',
      };
    }
    return null;
  };

  const applyPortalManifestHtml = (html: string, meta: { manifest: string; title: string; appTitle: string }) => {
    let out = html;
    if (/rel=["']manifest["']/.test(out)) {
      out = out.replace(/<link[^>]*rel=["']manifest["'][^>]*>/i, `<link rel="manifest" href="${meta.manifest}" />`);
    } else {
      out = out.replace('</head>', `  <link rel="manifest" href="${meta.manifest}" />\n  </head>`);
    }
    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${meta.title}</title>`);
    out = out.replace(
      /<meta[^>]*name=["']apple-mobile-web-app-title["'][^>]*>/i,
      `<meta name="apple-mobile-web-app-title" content="${meta.appTitle}" />`
    );
    return out;
  };

  app.get('/manifest-cabang.webmanifest', (_req, res) => {
    const file = path.resolve(
      process.cwd(),
      process.env.NODE_ENV === 'production' ? 'dist/manifest-cabang.webmanifest' : 'public/manifest-cabang.webmanifest'
    );
    res.type('application/manifest+json; charset=utf-8').sendFile(file);
  });

  app.get('/manifest-portal.webmanifest', (_req, res) => {
    const file = path.resolve(
      process.cwd(),
      process.env.NODE_ENV === 'production' ? 'dist/manifest-portal.webmanifest' : 'public/manifest-portal.webmanifest'
    );
    res.type('application/manifest+json; charset=utf-8').sendFile(file);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true' || isCloudPreview;
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    app.get(['/cabang', '/cabang/*', '/portal', '/portal/*'], async (req, res, next) => {
      const meta = getPortalMetaForPath(req.path);
      if (!meta) {
        next();
        return;
      }
      try {
        const rawHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).type('text/html; charset=utf-8').send(applyPortalManifestHtml(transformed, meta));
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      const meta = getPortalMetaForPath(req.path);
      if (meta && fs.existsSync(indexFile)) {
        const rawHtml = fs.readFileSync(indexFile, 'utf-8');
        res.status(200).type('text/html; charset=utf-8').send(applyPortalManifestHtml(rawHtml, meta));
        return;
      }
      res.sendFile(indexFile);
    });
  }

  initNotificationWorker();
  scheduler.attachSocket(io);
  scheduler.start();
  startBillingWorkers(io);
  void initWhatsAppAutoRestore();

  const cliPortIdx = process.argv.indexOf('--port');
  const cliPort = cliPortIdx !== -1 ? Number(process.argv[cliPortIdx + 1]) : NaN;
  const envPort = process.env.PORT ? Number(process.env.PORT) : NaN;
  const port =
    Number.isFinite(cliPort) && cliPort > 0
      ? cliPort
      : Number.isFinite(envPort) && envPort > 0
        ? envPort
        : 2999;

  process.env.ACTIVE_APP_PORT = String(port);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`NetWatch & Khalifa Billing listening on http://0.0.0.0:${port} (DB: ${db.engine})`);
  });

  // Keep both 2999 and 3000 accessible in AI Studio cloud preview if launched with --port 3000
  const companionPort = isCloudPreview && port === 3000 ? 2999 : isCloudPreview && port === 2999 ? 3000 : null;
  if (companionPort) {
    const companionServer = http.createServer(app);
    companionServer.on('error', (err) => {
      console.warn(`Companion listener on port ${companionPort} skipped:`, err.message);
    });
    companionServer.listen(companionPort, '0.0.0.0', () => {
      console.log(`Companion listener active on http://0.0.0.0:${companionPort}`);
    });
  }
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

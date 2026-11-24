import 'dotenv/config';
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

async function bootstrap(): Promise<void> {
  await db.initSchemaAndSeeds();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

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

  app.use('/api/auth', authRoutes);
  app.use('/api', devicesRoutes);
  app.use('/api', monitoringRoutes);
  app.use('/api', topologyRoutes);
  app.use('/api', alertsRoutes);
  app.use('/api', adminRoutes);
  app.use('/api', latencyRoutes);
  app.use('/api', pppoeRoutes);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  initNotificationWorker();
  scheduler.attachSocket(io);
  scheduler.start();

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`NetWatch listening on http://0.0.0.0:${port} (DB: ${db.engine})`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

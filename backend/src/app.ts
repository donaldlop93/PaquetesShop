import express from 'express';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  return app;
}

import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { processWhatsappWebhook, verifyWhatsappSignature } from '../services/whatsapp.service.js';

function verifyParam(query: Record<string, unknown>, key: string): unknown {
  if (query[key] !== undefined) return query[key];
  const nested = query.hub as Record<string, unknown> | undefined;
  return nested?.[key.replace('hub.', '')];
}

export function createWhatsappRouter(deps: AppLocals): Router {
  const router = Router();

  router.get(
    '/whatsapp',
    asyncHandler(async (req, res) => {
      const config = deps.whatsapp;
      if (!config?.verifyToken) throw new HttpError(503, 'WHATSAPP_NOT_CONFIGURED');
      const mode = verifyParam(req.query as Record<string, unknown>, 'hub.mode');
      const token = verifyParam(req.query as Record<string, unknown>, 'hub.verify_token');
      const challenge = verifyParam(req.query as Record<string, unknown>, 'hub.challenge');
      if (mode !== 'subscribe' || token !== config.verifyToken) throw new HttpError(403, 'WHATSAPP_VERIFY_FAILED');
      res.status(200).type('text/plain').send(String(challenge ?? ''));
    }),
  );

  router.post(
    '/whatsapp',
    asyncHandler(async (req, res) => {
      const config = deps.whatsapp;
      if (!config?.appSecret) throw new HttpError(503, 'WHATSAPP_NOT_CONFIGURED');
      const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      const signature = req.header('x-hub-signature-256');
      if (!verifyWhatsappSignature(config.appSecret, rawBody, signature)) {
        throw new HttpError(401, 'INVALID_SIGNATURE');
      }
      const result = await processWhatsappWebhook(deps.prisma, req.body);
      res.status(200).json({ ok: true, result });
    }),
  );

  return router;
}

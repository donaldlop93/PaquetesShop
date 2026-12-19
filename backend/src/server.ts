import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { getPrisma } from './db/prisma.js';
import { startWhatsappWorker } from './services/whatsapp.service.js';

const env = parseEnv(process.env);
if (!env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required to start the backend');
}
const whatsapp = {
  enabled: process.env.WHATSAPP_ENABLED === 'true',
  graphVersion: process.env.META_GRAPH_VERSION ?? 'v21.0',
  phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? '',
  accessToken: process.env.META_ACCESS_TOKEN ?? '',
  appSecret: process.env.META_APP_SECRET ?? '',
  verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? '',
};
const app = createApp({
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  uploadDir: env.UPLOAD_DIR,
  overageIncomeHoldDays: env.OVERAGE_INCOME_HOLD_DAYS,
  whatsapp,
  cargotrackWebhookSecret: process.env.CARGOTRACK_WEBHOOK_SECRET ?? '',
  cargotrack: {
    baseUrl: process.env.CARGOTRACK_BASE_URL ?? 'https://gc.cargotrack.net/appl2.0/auto/api.asp',
    apiKey: process.env.CARGOTRACK_API_KEY ?? '',
    agentId: process.env.CARGOTRACK_AGENT_ID,
    allowScrapeFallback: process.env.CARGOTRACK_ALLOW_SCRAPE_FALLBACK === 'true',
    nodeEnv: process.env.NODE_ENV ?? 'development',
  },
});

app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Backend listening on port ${env.PORT}`);
});
startWhatsappWorker(getPrisma(), whatsapp);

import { createApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv(process.env);
if (!env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required to start the backend');
}
const app = createApp({
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  uploadDir: env.UPLOAD_DIR,
  overageIncomeHoldDays: env.OVERAGE_INCOME_HOLD_DAYS,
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

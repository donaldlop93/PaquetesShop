import { createApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv(process.env);
const app = createApp();

app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Backend listening on port ${env.PORT}`);
});

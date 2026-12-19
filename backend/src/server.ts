import { createApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv(process.env);
if (!env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required to start the backend');
}
const app = createApp({
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
});

app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Backend listening on port ${env.PORT}`);
});

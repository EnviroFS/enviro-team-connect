import 'reflect-metadata';
import { createApp } from './app.factory';
import { loadConfig } from './config';

async function bootstrap() {
  const config = loadConfig();
  const app = await createApp();
  await app.listen(config.PORT);
  console.log(`Enviro Team Connect API running on http://localhost:${config.PORT}/api`);
}

void bootstrap();

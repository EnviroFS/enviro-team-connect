import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json, raw, urlencoded } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { loadConfig } from './config';

/** Builds the server with its security settings. Used by the real server and the tests. */
export async function createApp(): Promise<INestApplication> {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: config.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
    bodyParser: false,
  });
  // Photos from phones are sent as text, so only the upload routes accept large bodies.
  app.use(/^\/api\/(submissions\/[^/]+\/attachments|chats\/[^/]+\/messages)$/, json({ limit: '5mb' }));
  // Policy documents are uploaded as raw file bytes (up to 20 MB) to this one route.
  app.use(/^\/api\/policies\/[^/]+\/draft\/file$/, raw({ type: 'application/octet-stream', limit: '21mb' }));
  // Client portal photos and files are uploaded the same way (up to 20 MB).
  app.use(/^\/api\/portal\/groups\/[^/]+\/files$/, raw({ type: 'application/octet-stream', limit: '21mb' }));
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: false, limit: '1mb' }));
  // Behind a load balancer in production: trust its record of the visitor's address.
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}

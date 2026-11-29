import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { loadAppConfig } from './config/app-config.js';
import { configureApp, NEST_APP_OPTIONS } from './configure-app.js';

const config = loadAppConfig();
const app = await NestFactory.create<NestExpressApplication>(
  AppModule.register(config),
  NEST_APP_OPTIONS,
);
configureApp(app, config);
app.enableShutdownHooks();
await app.listen(config.port);

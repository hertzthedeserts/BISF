// Must be first: loads apps/api/.env before any module reads process.env
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // SCIM clients send application/scim+json (Phase 7).
  app.useBodyParser('json', { type: ['application/json', 'application/scim+json'] });

  app.enableCors({
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.setGlobalPrefix('api/v1', { exclude: ['health'] });

  // Generated from the DTOs/controllers themselves (@ApiTags, @ApiProperty,
  // etc.) so the docs can't silently drift from the actual code the way a
  // hand-written API reference can. Every later phase should annotate its
  // new controllers/DTOs the same way rather than adding a separate doc.
  const config = new DocumentBuilder()
    .setTitle('Taxora API')
    .setDescription(
      'Phase 1: Foundation — auth, tenancy, RBAC, audit logging. ' +
        'See /docs/ARCHITECTURE.md in the repo for the system-level design.',
    )
    .setVersion('1.0-phase1')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = process.env.API_PORT ?? 4000;
  await app.listen(port);
  console.log(`API listening on :${port}`);
  console.log(`Swagger docs at :${port}/api/docs`);
}
bootstrap();

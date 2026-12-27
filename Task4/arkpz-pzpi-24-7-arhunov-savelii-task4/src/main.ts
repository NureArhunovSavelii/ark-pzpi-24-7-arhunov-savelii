import 'reflect-metadata';
import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { readFileSync } from 'node:fs';

async function bootstrap() {
  const httpsOptions = process.env.HC_TLS_KEY && process.env.HC_TLS_CERT
    ? { key: readFileSync(process.env.HC_TLS_KEY), cert: readFileSync(process.env.HC_TLS_CERT) }
    : undefined;
  const app = await NestFactory.create(AppModule, { httpsOptions });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  const config = new DocumentBuilder()
    .setTitle('HomeCare Assist REST API')
    .setDescription('Лабораторна робота №2: серверна частина прототипу HomeCare Assist')
    .setVersion('1.0.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-device-token' }, 'device')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
  const protocol = httpsOptions ? 'https' : 'http';
  console.log(`API: ${protocol}://127.0.0.1:${process.env.PORT ?? 3000}/api`);
  console.log(`Swagger: ${protocol}://127.0.0.1:${process.env.PORT ?? 3000}/docs`);
}
bootstrap().catch(error => { console.error(error); process.exit(1); });

import 'reflect-metadata';
import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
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
  console.log(`API: http://localhost:${process.env.PORT ?? 3000}/api`);
  console.log(`Swagger: http://localhost:${process.env.PORT ?? 3000}/docs`);
}
bootstrap().catch(error => { console.error(error); process.exit(1); });

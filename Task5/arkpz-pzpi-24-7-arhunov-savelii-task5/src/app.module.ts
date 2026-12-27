import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController, DevicesController, EventsController, JournalController, RequestsController, SummariesController, VisitsController, NotificationsController } from './controllers';
import { ENTITIES } from './entities';
import { dbOptions } from './db';
import { JwtGuard } from './auth';
import { ApiService } from './service';
import { AccountController, AdminController, AdminService } from './admin';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('Set JWT_SECRET to a random string with at least 32 characters');
}
@Module({
  imports: [
    TypeOrmModule.forRoot(dbOptions),
    TypeOrmModule.forFeature(ENTITIES),
    JwtModule.register({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '8h' } }),
  ],
  controllers: [AuthController, DevicesController, EventsController, RequestsController, VisitsController, JournalController, SummariesController, NotificationsController, AdminController, AccountController],
  providers: [ApiService, AdminService, { provide: APP_GUARD, useClass: JwtGuard }],
})
export class AppModule {}

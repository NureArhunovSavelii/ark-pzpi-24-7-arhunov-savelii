import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsDefined, IsEmail, IsIn, IsInt, IsObject, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { hash } from 'bcryptjs';
import { DataSource } from 'typeorm';
import { AuthRequest, ConsentEndpoint, Roles } from './auth';
import { Device, JournalEntry, User, UserRole } from './entities';

class SettingsDto {
  @ApiProperty({ minimum: 1, maximum: 365 })
  @IsInt() @Min(1) @Max(365) summaryDays!: number;
}

class ActiveDto {
  @ApiProperty()
  @IsBoolean() active!: boolean;
}
class CreateUserDto {
  @ApiProperty() @IsEmail() email!: string;
  @ApiProperty() @IsString() @Length(1, 100) name!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @Length(12, 100) password!: string;
  @ApiProperty({ enum: ['admin', 'family', 'caregiver'] })
  @IsIn(['admin', 'family', 'caregiver']) role!: UserRole;
}
class RoleDto {
  @ApiProperty({ enum: ['admin', 'family', 'caregiver'] })
  @IsIn(['admin', 'family', 'caregiver']) role!: UserRole;
}
class SettingsExportDto {
  @ApiProperty({ enum: ['homecare-settings'] }) @IsIn(['homecare-settings']) format!: string;
  @ApiProperty({ enum: [1] }) @IsIn([1]) version!: number;
  @ApiProperty({ type: SettingsDto }) @IsDefined() @IsObject() @ValidateNested() @Type(() => SettingsDto) settings!: SettingsDto;
}

@Injectable()
export class AdminService {
  constructor(private readonly db: DataSource) {}

  async settings() {
    const [row] = await this.db.query('SELECT "summaryDays" FROM lab_settings WHERE id = 1');
    return row;
  }

  async changeSettings(dto: SettingsDto, actor: string) {
    return this.db.transaction(async manager => {
      await manager.query('UPDATE lab_settings SET "summaryDays" = $1 WHERE id = 1', [dto.summaryDays]);
      await manager.getRepository(JournalEntry).save({ action: 'admin.settings_changed', entityId: actor, actorId: actor, details: { summaryDays: dto.summaryDays } });
      return { summaryDays: dto.summaryDays };
    });
  }

  async exportSettings() {
    return { format: 'homecare-settings', version: 1, settings: await this.settings() };
  }

  async checkImport(dto: SettingsExportDto, apply: boolean, actor: string) {
    return this.db.transaction(async manager => {
      await manager.query('LOCK TABLE devices, iot_events, help_requests, visits IN SHARE ROW EXCLUSIVE MODE');
      const [result] = await manager.query('SELECT (SELECT count(*) FROM devices) + (SELECT count(*) FROM iot_events) + (SELECT count(*) FROM help_requests) + (SELECT count(*) FROM visits) AS total');
      if (Number(result.total) !== 0) throw new BadRequestException('Import requires a new empty care domain');
      if (apply) {
        await manager.query('UPDATE lab_settings SET "summaryDays" = $1 WHERE id = 1', [dto.settings.summaryDays]);
        await manager.getRepository(JournalEntry).save({ action: 'admin.settings_imported', entityId: actor, actorId: actor, details: { summaryDays: dto.settings.summaryDays } });
      }
      return { valid: true, applied: apply, format: dto.format, version: dto.version, summaryDays: dto.settings.summaryDays };
    });
  }

  async users() {
    return this.db.getRepository(User).find({ select: { id: true, email: true, name: true, role: true, active: true, consent: true, createdAt: true } });
  }

  async createUser(dto: CreateUserDto, actor: string) {
    const passwordHash = await hash(dto.password, 11);
    return this.db.transaction(async manager => {
      const users = manager.getRepository(User);
      const email = dto.email.toLowerCase();
      if (await users.exist({ where: { email } })) throw new BadRequestException('Email already exists');
      const user = await users.save({ email, name: dto.name, role: dto.role, passwordHash, active: true, consent: true });
      await manager.getRepository(JournalEntry).save({ action: 'admin.user_created', entityId: user.id, actorId: actor, details: { role: user.role } });
      return { id: user.id, email: user.email, name: user.name, role: user.role, active: user.active };
    });
  }

  async setRole(id: string, role: UserRole, actor: string) {
    return this.db.transaction(async manager => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('homecare-admin-users'))");
      const users = manager.getRepository(User);
      const user = await users.findOneBy({ id });
      if (!user) throw new NotFoundException('User not found');
      if (user.active && user.role === 'admin' && role !== 'admin' && await users.countBy({ role: 'admin', active: true }) <= 1) {
        throw new BadRequestException('At least one administrator must remain active');
      }
      user.role = role;
      await users.save(user);
      await manager.getRepository(JournalEntry).save({ action: 'admin.user_role_changed', entityId: id, actorId: actor, details: { role } });
      return { id, role };
    });
  }

  async setDeviceActive(id: string, active: boolean, actor: string) {
    return this.db.transaction(async manager => {
      const devices = manager.getRepository(Device);
      const device = await devices.findOneBy({ id });
      if (!device) throw new NotFoundException('Device not found');
      device.active = active;
      await devices.save(device);
      await manager.getRepository(JournalEntry).save({ action: 'admin.device_active_changed', entityId: id, actorId: actor, details: { active } });
      return { id, active };
    });
  }

  async setConsent(id: string, consent: boolean) {
    return this.db.transaction(async manager => {
      const users = manager.getRepository(User);
      const user = await users.findOneByOrFail({ id });
      user.consent = consent;
      await users.save(user);
      await manager.getRepository(JournalEntry).save({ action: 'user.consent_changed', entityId: id, actorId: id, details: { consent } });
      return { consent };
    });
  }

  async setActive(id: string, active: boolean, actor: string) {
    return this.db.transaction(async manager => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('homecare-admin-users'))");
      const users = manager.getRepository(User);
      const user = await users.findOneBy({ id });
      if (!user) throw new NotFoundException('User not found');
      if (!active && user.active && user.role === 'admin' && await users.countBy({ role: 'admin', active: true }) <= 1) {
        throw new BadRequestException('At least one administrator must remain active');
      }
      user.active = active;
      await users.save(user);
      await manager.getRepository(JournalEntry).save({ action: 'admin.user_active_changed', entityId: user.id, actorId: actor, details: { active } });
      return { id: user.id, active: user.active };
    });
  }
}

class ConsentDto {
  @ApiProperty() @IsBoolean() consent!: boolean;
}

@ApiTags('Consent') @ApiBearerAuth() @Controller('account')
export class AccountController {
  constructor(private readonly admin: AdminService) {}
  @ConsentEndpoint() @Patch('consent')
  setConsent(@Body() dto: ConsentDto, @Req() req: AuthRequest) {
    return this.admin.setConsent(req.user.sub, dto.consent);
  }
}

@ApiTags('Administration') @ApiBearerAuth() @Roles('admin') @Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}
  @Get('settings') settings() { return this.admin.settings(); }
  @Patch('settings') changeSettings(@Body() dto: SettingsDto, @Req() req: AuthRequest) {
    return this.admin.changeSettings(dto, req.user.sub);
  }
  @Get('export') exportSettings() { return this.admin.exportSettings(); }
  @Post('import/preview') preview(@Body() dto: SettingsExportDto, @Req() req: AuthRequest) {
    return this.admin.checkImport(dto, false, req.user.sub);
  }
  @Post('import/apply') apply(@Body() dto: SettingsExportDto, @Req() req: AuthRequest) {
    return this.admin.checkImport(dto, true, req.user.sub);
  }
  @Get('users') users() { return this.admin.users(); }
  @Post('users') createUser(@Body() dto: CreateUserDto, @Req() req: AuthRequest) {
    return this.admin.createUser(dto, req.user.sub);
  }
  @Patch('users/:id/role') setRole(@Param('id') id: string, @Body() dto: RoleDto, @Req() req: AuthRequest) {
    return this.admin.setRole(id, dto.role, req.user.sub);
  }
  @Patch('devices/:id/active') setDeviceActive(@Param('id') id: string, @Body() dto: ActiveDto, @Req() req: AuthRequest) {
    return this.admin.setDeviceActive(id, dto.active, req.user.sub);
  }
  @Patch('users/:id/active') setActive(@Param('id') id: string, @Body() dto: ActiveDto, @Req() req: AuthRequest) {
    return this.admin.setActive(id, dto.active, req.user.sub);
  }
}

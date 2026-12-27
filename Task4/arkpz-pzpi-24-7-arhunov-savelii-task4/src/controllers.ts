import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthRequest, Public, Roles } from './auth';
import { CheckInDto, CreateDeviceDto, CreateVisitDto, DecisionDto, EventDto, LoginDto, ReviewDto, SubmitVisitDto } from './dto';
import { ApiService } from './service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly api: ApiService) {}
  @Public() @Post('login') @ApiOperation({ summary: 'Login with seeded demo account' })
  login(@Body() dto: LoginDto) { return this.api.login(dto.email, dto.password); }
}

@ApiTags('Devices') @ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly api: ApiService) {}
  @Roles('admin') @Post() @ApiOperation({ summary: 'Register ESP32 and receive API token once' })
  create(@Body() dto: CreateDeviceDto, @Req() req: AuthRequest) { return this.api.createDevice(dto, req.user.sub); }
  @Roles('admin', 'family') @Get() list() { return this.api.listDevices(); }
}

@ApiTags('IoT')
@Controller('iot')
export class EventsController {
  constructor(private readonly api: ApiService) {}
  @Public() @Post('events') @ApiSecurity('device')
  @ApiOperation({ summary: 'Idempotent event ingest authenticated by registered device token' })
  ingest(@Body() dto: EventDto, @Headers('x-device-token') token: string | undefined) { return this.api.ingest(dto, token); }
  @Get('events') @ApiBearerAuth() @Roles('admin', 'family') list() { return this.api.listEvents(); }
}

@ApiTags('Help requests') @ApiBearerAuth()
@Controller('requests')
export class RequestsController {
  constructor(private readonly api: ApiService) {}
  @Get() list(@Req() req: AuthRequest) { return this.api.listRequests(req.user.role, req.user.sub); }
  @Roles('caregiver') @Patch(':id/decision')
  decide(@Param('id') id: string, @Body() dto: DecisionDto, @Req() req: AuthRequest) { return this.api.decide(id, dto, req.user.sub); }
}

@ApiTags('Visits') @ApiBearerAuth()
@Controller('visits')
export class VisitsController {
  constructor(private readonly api: ApiService) {}
  @Roles('family', 'admin') @Post()
  create(@Body() dto: CreateVisitDto, @Req() req: AuthRequest) { return this.api.createVisit(dto, req.user.sub); }
  @Get() list(@Req() req: AuthRequest) { return this.api.listVisits(req.user.role, req.user.sub); }
  @Get(':id') detail(@Param('id') id: string, @Req() req: AuthRequest) { return this.api.visitDetail(id, req.user.role, req.user.sub); }
  @Roles('family', 'admin') @Post(':id/reopen')
  reopen(@Param('id') id: string, @Req() req: AuthRequest) { return this.api.reopenVisit(id, req.user.sub); }
  @Roles('caregiver') @Post(':id/check-in')
  checkIn(@Param('id') id: string, @Body() dto: CheckInDto, @Req() req: AuthRequest) { return this.api.checkIn(id, dto.qrCode, req.user.sub, dto.carePlace); }
  @Roles('caregiver') @Post(':id/submit')
  submit(@Param('id') id: string, @Body() dto: SubmitVisitDto, @Req() req: AuthRequest) { return this.api.submitVisit(id, dto, req.user.sub); }
  @Roles('family', 'admin') @Post(':id/review')
  review(@Param('id') id: string, @Body() dto: ReviewDto, @Req() req: AuthRequest) { return this.api.reviewVisit(id, dto, req.user.sub); }
}

@ApiTags('Notifications') @ApiBearerAuth() @Controller('notifications')
export class NotificationsController {
  constructor(private readonly api: ApiService) {}
  @Get() list(@Req() req: AuthRequest) { return this.api.listNotifications(req.user.sub); }
}

@ApiTags('Audit journal') @ApiBearerAuth()
@Controller('journal')
export class JournalController {
  constructor(private readonly api: ApiService) {}
  @Roles('admin', 'family') @Get() list() { return this.api.listJournal(); }
}

@ApiTags('Summaries') @ApiBearerAuth()
@Controller('summaries')
export class SummariesController {
  constructor(private readonly api: ApiService) {}
  @Roles('admin', 'family') @Get()
  summary(@Query('from') from?: string, @Query('to') to?: string) { return this.api.summary(from, to); }
}

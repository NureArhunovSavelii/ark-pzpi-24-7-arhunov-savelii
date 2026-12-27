import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { compare } from 'bcryptjs';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuthRequest } from './auth';
import { CreateDeviceDto, CreateVisitDto, DecisionDto, EventDto, ReviewDto, SubmitVisitDto } from './dto';
import { Device, HelpRequest, IoTEvent, JournalEntry, User, Visit, VisitTask } from './entities';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a, 'hex'), right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
};

@Injectable()
export class ApiService {
  constructor(
    private readonly db: DataSource,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Device) private readonly devices: Repository<Device>,
    @InjectRepository(IoTEvent) private readonly events: Repository<IoTEvent>,
    @InjectRepository(HelpRequest) private readonly requests: Repository<HelpRequest>,
    @InjectRepository(Visit) private readonly visits: Repository<Visit>,
    @InjectRepository(VisitTask) private readonly tasks: Repository<VisitTask>,
    @InjectRepository(JournalEntry) private readonly journalRepo: Repository<JournalEntry>,
  ) {}

  private async log(manager: EntityManager, action: string, entityId: string, actorId: string | null, details: Record<string, unknown> = {}) {
    await manager.getRepository(JournalEntry).save({ action, entityId, actorId, details });
  }

  async login(email: string, password: string) {
    const user = await this.users.findOneBy({ email: email.toLowerCase() });
    if (!user || !(await compare(password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role, email: user.email });
    return { accessToken, tokenType: 'Bearer', role: user.role, userId: user.id };
  }

  async createDevice(dto: CreateDeviceDto, actorId: string) {
    const apiToken = randomBytes(32).toString('hex');
    const device = await this.db.transaction(async manager => {
      const created = await manager.getRepository(Device).save({ name: dto.name, tokenHash: sha(apiToken), active: true });
      await this.log(manager, 'device.created', created.id, actorId);
      return created;
    });
    return { id: device.id, name: device.name, apiToken, warning: 'Save API token; it will not be shown again' };
  }

  async listDevices() {
    return this.devices.find({ select: { id: true, name: true, active: true, createdAt: true }, order: { createdAt: 'DESC' } });
  }

  async ingest(dto: EventDto, token: string | undefined) {
    if (!token) throw new UnauthorizedException('Missing x-device-token header');
    const device = await this.devices.findOneBy({ id: dto.deviceId });
    if (!device || !device.active || !sameHash(sha(token), device.tokenHash)) throw new UnauthorizedException('Invalid device credentials');
    if (dto.type === 'TEMPERATURE' && dto.temperatureC == null) throw new BadRequestException('temperatureC is required for TEMPERATURE');
    if (dto.type !== 'TEMPERATURE' && dto.temperatureC !== undefined) throw new BadRequestException('temperatureC is allowed only for TEMPERATURE');

    const duplicate = await this.events.findOneBy({ deviceId: device.id, externalId: dto.eventId });
    if (duplicate) {
      if (duplicate.temperatureC !== (dto.temperatureC ?? null) || duplicate.type !== dto.type || duplicate.happenedAt.getTime() !== new Date(dto.happenedAt).getTime())
        throw new ConflictException('eventId already used with different payload');
      const existingRequest = await this.requests.findOneBy({ eventId: duplicate.id });
      return { created: false, event: duplicate, helpRequestId: existingRequest?.id ?? null };
    }

    try {
      return await this.db.transaction(async manager => {
        const event = await manager.getRepository(IoTEvent).save({
          deviceId: device.id, externalId: dto.eventId, type: dto.type,
          happenedAt: new Date(dto.happenedAt), temperatureC: dto.temperatureC ?? null,
        });
        await this.log(manager, 'iot.event_received', event.id, null, { deviceId: device.id, type: event.type });
        let helpRequestId: string | null = null;
        if (dto.type === 'HELP_BUTTON') {
          const request = await manager.getRepository(HelpRequest).save({
            deviceId: device.id, eventId: event.id, status: 'new', caregiverId: null,
          });
          helpRequestId = request.id;
          await this.log(manager, 'request.created', request.id, null, { sourceEventId: event.id });
        }
        return { created: true, event, helpRequestId };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        const existing = await this.events.findOneBy({ deviceId: device.id, externalId: dto.eventId });
        if (existing) {
          if (existing.temperatureC !== (dto.temperatureC ?? null) || existing.type !== dto.type || existing.happenedAt.getTime() !== new Date(dto.happenedAt).getTime())
            throw new ConflictException('eventId already used with different payload');
          const req = await this.requests.findOneBy({ eventId: existing.id });
          return { created: false, event: existing, helpRequestId: req?.id ?? null };
        }
      }
      throw error;
    }
  }

  listEvents() { return this.events.find({ order: { receivedAt: 'DESC' }, take: 100 }); }
  listRequests() { return this.requests.find({ order: { createdAt: 'DESC' }, take: 100 }); }

  async decide(requestId: string, dto: DecisionDto, actorId: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(HelpRequest);
      const request = await repo.createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :requestId', { requestId }).getOne();
      if (!request) throw new NotFoundException('Request not found');
      if (request.status !== 'new') throw new ConflictException('Only new requests can be accepted/rejected');
      request.status = dto.decision === 'accept' ? 'accepted' : 'rejected';
      request.caregiverId = dto.decision === 'accept' ? actorId : null;
      await repo.save(request);
      await this.log(manager, `request.${request.status}`, request.id, actorId);
      return request;
    });
  }

  async createVisit(dto: CreateVisitDto, actorId: string) {
    const qrCode = randomBytes(18).toString('hex');
    const visit = await this.db.transaction(async manager => {
      const req = await manager.getRepository(HelpRequest).findOneBy({ id: dto.requestId });
      if (!req) throw new NotFoundException('Help request not found');
      if (req.status !== 'accepted' || !req.caregiverId) throw new ConflictException('Request must be accepted');
      if (await manager.getRepository(Visit).exist({ where: { requestId: req.id } })) throw new ConflictException('Visit already exists');
      const created = await manager.getRepository(Visit).save({
        requestId: req.id, caregiverId: req.caregiverId, scheduledAt: new Date(dto.scheduledAt),
        qrCodeHash: sha(qrCode), status: 'scheduled',
      });
      await this.log(manager, 'visit.scheduled', created.id, actorId, { requestId: req.id });
      return created;
    });
    return { id: visit.id, requestId: visit.requestId, caregiverId: visit.caregiverId, scheduledAt: visit.scheduledAt, status: visit.status, qrCode };
  }

  async listVisits(role: string, actorId: string) {
    const rows = await this.visits.find({ where: role === 'caregiver' ? { caregiverId: actorId } : {}, order: { createdAt: 'DESC' }, take: 100 });
    return role === 'caregiver' ? rows.map(v => ({ id: v.id, requestId: v.requestId, caregiverId: v.caregiverId, scheduledAt: v.scheduledAt, status: v.status, arrivedAt: v.arrivedAt, submittedAt: v.submittedAt, confirmedAt: v.confirmedAt })) : rows.map(v => ({ id: v.id, requestId: v.requestId, caregiverId: v.caregiverId, scheduledAt: v.scheduledAt, status: v.status, arrivedAt: v.arrivedAt, submittedAt: v.submittedAt, confirmedAt: v.confirmedAt }));
  }

  async checkIn(id: string, qrCode: string, actorId: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(Visit);
      const visit = await repo.createQueryBuilder('v').setLock('pessimistic_write').where('v.id = :id', { id }).getOne();
      if (!visit) throw new NotFoundException('Visit not found');
      if (visit.caregiverId !== actorId) throw new ForbiddenException('Visit belongs to another caregiver');
      if (visit.status !== 'scheduled') throw new ConflictException('Invalid visit status');
      if (!sameHash(sha(qrCode), visit.qrCodeHash)) throw new BadRequestException('Invalid QR code');
      visit.status = 'checked_in'; visit.arrivedAt = new Date();
      await repo.save(visit);
      await this.log(manager, 'visit.checked_in', visit.id, actorId);
      return { id: visit.id, status: visit.status, arrivedAt: visit.arrivedAt };
    });
  }

  async submitVisit(id: string, dto: SubmitVisitDto, actorId: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(Visit);
      const visit = await repo.createQueryBuilder('v').setLock('pessimistic_write').where('v.id = :id', { id }).getOne();
      if (!visit) throw new NotFoundException('Visit not found');
      if (visit.caregiverId !== actorId) throw new ForbiddenException('Visit belongs to another caregiver');
      if (visit.status !== 'checked_in') throw new ConflictException('Visit must be checked in');
      await manager.getRepository(VisitTask).save(dto.tasks.map(task => ({ visitId: id, title: task.title, done: task.done })));
      visit.status = 'submitted'; visit.submittedAt = new Date();
      await repo.save(visit);
      await this.log(manager, 'visit.submitted', visit.id, actorId, { tasksCount: dto.tasks.length });
      return { id: visit.id, status: visit.status, tasks: dto.tasks };
    });
  }

  async reviewVisit(id: string, dto: ReviewDto, actorId: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(Visit);
      const visit = await repo.createQueryBuilder('v').setLock('pessimistic_write').where('v.id = :id', { id }).getOne();
      if (!visit) throw new NotFoundException('Visit not found');
      if (visit.status !== 'submitted') throw new ConflictException('Visit is not submitted');
      visit.status = dto.approved ? 'confirmed' : 'rejected';
      visit.reviewerComment = dto.comment ?? null;
      visit.confirmedAt = dto.approved ? new Date() : null;
      await repo.save(visit);
      if (dto.approved) {
        const request = await manager.getRepository(HelpRequest).findOneByOrFail({ id: visit.requestId });
        request.status = 'completed';
        await manager.getRepository(HelpRequest).save(request);
        await this.log(manager, 'request.completed', request.id, actorId);
      }
      await this.log(manager, `visit.${visit.status}`, visit.id, actorId, { comment: visit.reviewerComment });
      return { id: visit.id, status: visit.status, reviewerComment: visit.reviewerComment };
    });
  }

  listJournal() { return this.journalRepo.find({ order: { createdAt: 'DESC' }, take: 200 }); }

  async summary(from: string | undefined, to: string | undefined) {
    const start = from ? new Date(from) : new Date('2000-01-01T00:00:00Z');
    const end = to ? new Date(to) : new Date('2100-01-01T00:00:00Z');
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) throw new BadRequestException('Invalid date range');
    const confirmed = await this.visits.createQueryBuilder('v')
      .where('v.status = :status', { status: 'confirmed' })
      .andWhere('v.confirmedAt BETWEEN :start AND :end', { start, end })
      .orderBy('v.confirmedAt', 'ASC').getMany();
    const ids = confirmed.map(v => v.id);
    const tasks = ids.length ? await this.tasks.createQueryBuilder('t').where('t.visitId IN (:...ids)', { ids }).getMany() : [];
    const done = tasks.filter(t => t.done).length;
    const text = `За вибраний період підтверджено ${confirmed.length} візит(ів). Виконано ${done} із ${tasks.length} пунктів чеклистів.`;
    return { from: start.toISOString(), to: end.toISOString(), visitsConfirmed: confirmed.length,
      tasksTotal: tasks.length, tasksDone: done, text,
      source: 'confirmed_records', generator: 'deterministic_template', isLLMGenerated: false,
      disclaimer: 'Навчальна автоматична зведення, не медична рекомендація. LLM інтеграція у цій версії не налаштована.' };
  }
}

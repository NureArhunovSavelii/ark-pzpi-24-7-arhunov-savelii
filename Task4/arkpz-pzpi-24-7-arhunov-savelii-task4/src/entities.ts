import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type UserRole = 'admin' | 'family' | 'caregiver';
export enum EventKind { HELP_BUTTON = 'HELP_BUTTON', DOOR_OPEN = 'DOOR_OPEN', TEMPERATURE = 'TEMPERATURE' }
export type RequestStatus = 'new' | 'accepted' | 'rejected' | 'completed';
export type VisitStatus = 'scheduled' | 'checked_in' | 'submitted' | 'confirmed' | 'rejected';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ unique: true }) email!: string;
  @Column() name!: string;
  @Column() passwordHash!: string;
  @Column({ type: 'varchar', length: 20 }) role!: UserRole;
  @Column({ default: true }) active!: boolean;
  @Column({ default: true }) consent!: boolean;
  @CreateDateColumn() createdAt!: Date;
}

@Entity('devices')
export class Device {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column() name!: string;
  @Column() tokenHash!: string;
  @Column({ default: true }) active!: boolean;
  @Column({ default: 'default', length: 100 }) carePlace!: string;
  @CreateDateColumn() createdAt!: Date;
}

@Entity('iot_events')
@Index(['deviceId', 'externalId'], { unique: true })
export class IoTEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') deviceId!: string;
  @Column({ length: 100 }) externalId!: string;
  @Column({ type: 'varchar', length: 20 }) type!: EventKind;
  @Column({ type: 'double precision', nullable: true }) temperatureC!: number | null;
  @Column({ type: 'timestamptz' }) happenedAt!: Date;
  @CreateDateColumn() receivedAt!: Date;
  @ManyToOne(() => Device, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deviceId' }) device!: Device;
}

@Entity('help_requests')
export class HelpRequest {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') deviceId!: string;
  @Column({ type: 'uuid', unique: true }) eventId!: string;
  @Column({ type: 'varchar', length: 20, default: 'new' }) status!: RequestStatus;
  @Column({ type: 'uuid', nullable: true }) caregiverId!: string | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
  @ManyToOne(() => Device, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deviceId' }) device!: Device;
  @ManyToOne(() => IoTEvent, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'eventId' }) event!: IoTEvent;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'caregiverId' }) caregiver!: User | null;
}

@Entity('visits')
export class Visit {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'uuid', unique: true }) requestId!: string;
  @Column('uuid') caregiverId!: string;
  @Column({ type: 'timestamptz' }) scheduledAt!: Date;
  @Column({ unique: true }) qrCodeHash!: string;
  @Column({ type: 'varchar', length: 20, default: 'scheduled' }) status!: VisitStatus;
  @Column({ type: 'timestamptz', nullable: true }) arrivedAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) submittedAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) confirmedAt!: Date | null;
  @Column({ type: 'text', nullable: true }) reviewerComment!: string | null;
  @CreateDateColumn() createdAt!: Date;
  @ManyToOne(() => HelpRequest, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'requestId' }) request!: HelpRequest;
  @ManyToOne(() => User, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'caregiverId' }) caregiver!: User;
}

@Entity('visit_tasks')
export class VisitTask {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') visitId!: string;
  @Column({ length: 200 }) title!: string;
  @Column({ default: false }) done!: boolean;
  @Column({ default: 1 }) revision!: number;
  @ManyToOne(() => Visit, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'visitId' }) visit!: Visit;
}

@Entity('journal_entries')
export class JournalEntry {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ length: 80 }) action!: string;
  @Column('uuid') entityId!: string;
  @Column({ type: 'uuid', nullable: true }) actorId!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) details!: Record<string, unknown>;
  @CreateDateColumn() createdAt!: Date;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'actorId' }) actor!: User | null;
}

export const ENTITIES = [User, Device, IoTEvent, HelpRequest, Visit, VisitTask, JournalEntry];

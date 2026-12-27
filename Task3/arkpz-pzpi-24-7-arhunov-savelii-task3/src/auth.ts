import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { UserRole } from './entities';
import { User } from './entities';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

export const PUBLIC_KEY = 'is_public';
export const ROLES_KEY = 'roles';
export const CONSENT_KEY = 'consent_endpoint';
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
export const ConsentEndpoint = () => SetMetadata(CONSENT_KEY, true);

export interface UserToken { sub: string; role: UserRole; email: string }
export type AuthRequest = Request & { user: UserToken };

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) throw new UnauthorizedException('Missing Bearer token');
    try {
      req.user = this.jwt.verify<UserToken>(auth.slice(7));
      if (!req.user?.sub || !req.user?.role) throw new Error('Invalid payload');
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const user = await this.users.findOneBy({ id: req.user.sub });
    const consentEndpoint = this.reflector.getAllAndOverride<boolean>(CONSENT_KEY, [context.getHandler(), context.getClass()]);
    if (!user || !user.active || (!user.consent && !consentEndpoint) || user.role !== req.user.role) {
      throw new UnauthorizedException('Account unavailable or token outdated');
    }
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (roles?.length && !roles.includes(req.user.role)) throw new ForbiddenException('Role is not permitted');
    return true;
  }
}

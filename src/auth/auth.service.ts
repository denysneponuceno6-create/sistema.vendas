import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Kysely } from 'kysely';
import { createHash, randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';

export interface JwtPayload { sub: string; tenantId: string; role: 'admin' | 'atendente'; email: string; }
export interface AuthUser { id: string; tenantId: string; name: string; email: string; role: 'admin' | 'atendente'; }

@Injectable()
export class AuthService {
  constructor(@InjectSystemKysely() private readonly db: Kysely<DB>, private readonly jwt: JwtService) {}

  async login(params: { email: string; password: string; ip?: string; userAgent?: string }) {
    const email = params.email.toLowerCase().trim();
    const user = await this.db.selectFrom('users').selectAll().where('email', '=', email).where('deleted_at', 'is', null).where('status', '=', 'active').executeTakeFirst();
    if (!user) throw new UnauthorizedException('Credenciais inválidas');
    const valid = await argon2.verify(user.password_hash, params.password);
    if (!valid) throw new UnauthorizedException('Credenciais inválidas');
    await this.db.updateTable('users').set({ last_login_at: new Date() }).where('id', '=', user.id).execute();
    const tokens = await this.issueTokens({ userId: user.id, tenantId: user.tenant_id, role: user.role as any, email: user.email, ip: params.ip, userAgent: params.userAgent });
    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresIn: 15 * 60, user: { id: user.id, tenantId: user.tenant_id, name: user.name, email: user.email, role: user.role } };
  }

  async refresh(refreshToken: string, ip?: string, userAgent?: string) {
    const hash = this.hashToken(refreshToken);
    const session = await this.db.selectFrom('user_sessions').selectAll().where('refresh_token_hash', '=', hash).where('revoked_at', 'is', null).executeTakeFirst();
    if (!session || session.expires_at < new Date()) throw new UnauthorizedException('Refresh token inválido ou expirado');
    const user = await this.db.selectFrom('users').selectAll().where('id', '=', session.user_id).where('deleted_at', 'is', null).where('status', '=', 'active').executeTakeFirst();
    if (!user) throw new UnauthorizedException('Usuário inválido');
    await this.db.updateTable('user_sessions').set({ revoked_at: new Date() }).where('id', '=', session.id).execute();
    const tokens = await this.issueTokens({ userId: user.id, tenantId: user.tenant_id, role: user.role as any, email: user.email, ip, userAgent });
    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresIn: 15 * 60 };
  }

  async logout(refreshToken: string) {
    await this.db.updateTable('user_sessions').set({ revoked_at: new Date() }).where('refresh_token_hash', '=', this.hashToken(refreshToken)).execute();
  }

  async validateAccessToken(token: string): Promise<AuthUser> {
    let payload: JwtPayload;
    try { payload = await this.jwt.verifyAsync<JwtPayload>(token, { secret: process.env.JWT_SECRET }); }
    catch { throw new UnauthorizedException('Token inválido'); }
    const user = await this.db.selectFrom('users').select(['id', 'tenant_id', 'name', 'email', 'role', 'status', 'deleted_at']).where('id', '=', payload.sub).executeTakeFirst();
    if (!user || user.deleted_at || user.status !== 'active') throw new UnauthorizedException('Usuário inválido');
    return { id: user.id, tenantId: user.tenant_id, name: user.name, email: user.email, role: user.role as any };
  }

  async createUser(params: { tenantId: string; name: string; email: string; password: string; role: 'admin' | 'atendente' }) {
    const email = params.email.toLowerCase().trim();
    if (params.password.length < 8) throw new BadRequestException('Senha deve ter no mínimo 8 caracteres');
    const passwordHash = await argon2.hash(params.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
    const id = uuidv7();
    await this.db.insertInto('users').values({ id, tenant_id: params.tenantId, name: params.name, email, password_hash: passwordHash, role: params.role, status: 'active', created_at: new Date(), updated_at: new Date() }).execute();
    return { id, email, role: params.role };
  }

  private async issueTokens(params: { userId: string; tenantId: string; role: 'admin' | 'atendente'; email: string; ip?: string; userAgent?: string }) {
    const payload: JwtPayload = { sub: params.userId, tenantId: params.tenantId, role: params.role, email: params.email };
    const accessToken = await this.jwt.signAsync(payload, { secret: process.env.JWT_SECRET, expiresIn: '15m' });
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(); expiresAt.setDate(expiresAt.getDate() + 30);
    await this.db.insertInto('user_sessions').values({ id: uuidv7(), tenant_id: params.tenantId, user_id: params.userId, refresh_token_hash: this.hashToken(refreshToken), ip: params.ip ?? null, user_agent: params.userAgent ?? null, expires_at: expiresAt, created_at: new Date() }).execute();
    return { accessToken, refreshToken };
  }

  private hashToken(token: string) { return createHash('sha256').update(token).digest('hex'); }
}

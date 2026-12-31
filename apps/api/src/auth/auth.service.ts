import { Inject, Injectable } from '@nestjs/common';
import type { Me, Parsed, Permission } from '@church/api-contract';
import { hash, verify } from '@node-rs/argon2';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { hashToken, newToken, newTotpSecret, seal, unseal, verifyTotp } from '../lib/crypto.js';
import { Db, type Query } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { rateLimit } from '../lib/rate-limit.js';
import type { Actor, Ctx } from '../lib/route.js';

export const COOKIE = 'church_session';
const MAX_FAILURES = 5;
let decoyHash: Promise<string> | undefined;

interface UserRow {
  id: string;
  passwordHash: string | null;
  status: string;
  locked: boolean;
  mfaEnabled: boolean;
  mfaSecret: string | null;
  mfaLastStep: string;
}
const USER = `SELECT id, password_hash, status, COALESCE(locked_until > now(), false) AS locked, mfa_enabled, mfa_secret, mfa_last_step FROM users`;

@Injectable()
export class AuthService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async login(body: Parsed<'login'>, ip: string, userAgent: string): Promise<string> {
    rateLimit('login', ip, 30);
    const [user] = await this.db.query<UserRow>(`${USER} WHERE email = $1`, [body.email]);
    // Unknown emails still cost one hash check, so response time does not reveal which accounts exist.
    const stored = user?.passwordHash ?? (await (decoyHash ??= hash(newToken())));
    const passwordOk = await verify(stored, body.password);
    if (user?.locked) throw new AppError('ACCOUNT_LOCKED');
    if (!user || !passwordOk || user.status !== 'active') {
      if (user) await this.recordFailure(user.id, ip);
      throw new AppError('INVALID_LOGIN');
    }
    if (user.mfaEnabled) {
      if (!body.code) throw new AppError('MFA_REQUIRED');
      if (!(await this.useMfaCode(user, body.code))) {
        await this.recordFailure(user.id, ip);
        throw new AppError('INVALID_LOGIN');
      }
    }
    const token = newToken();
    await this.db.tx(async (q) => {
      await q(
        `DELETE FROM sessions WHERE created_at < now() - interval '12 hours' OR last_seen_at < now() - interval '30 minutes'`,
      );
      await q(
        'INSERT INTO sessions (token_hash, user_id, csrf_token, ip, user_agent) VALUES ($1, $2, $3, $4, $5)',
        [hashToken(token), user.id, newToken(), ip, userAgent.slice(0, 300)],
      );
      await q(
        'UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1',
        [user.id],
      );
    });
    return token;
  }

  private async recordFailure(userId: string, ip: string) {
    const [row] = await this.db.query<{ locked: boolean }>(
      `UPDATE users SET
         failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
         locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + interval '15 minutes' END
       WHERE id = $1 RETURNING locked_until IS NOT NULL AS locked`,
      [userId, MAX_FAILURES],
    );
    if (row?.locked) await audit(this.db.query, { ip }, 'user.locked', 'user', userId);
  }

  private async useMfaCode(user: UserRow, code: string): Promise<boolean> {
    const secret = user.mfaSecret && unseal(this.config.appSecret, user.mfaSecret);
    const step = secret ? verifyTotp(secret, code, Number(user.mfaLastStep)) : null;
    if (step === null) return false;
    const used = await this.db.query(
      'UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND mfa_last_step < $2 RETURNING id',
      [user.id, step],
    );
    return used.length > 0;
  }

  async authenticate(cookieHeader: string | undefined): Promise<Actor | null> {
    const token = cookieHeader
      ?.split(/;\s*/)
      .find((c) => c.startsWith(COOKIE + '='))
      ?.slice(COOKIE.length + 1);
    if (!token) return null;
    const sessionHash = hashToken(token);
    const [row] = await this.db.query<Omit<Actor, 'permissions'> & { permissions: Permission[] }>(
      `WITH s AS (
         UPDATE sessions SET last_seen_at = now()
         WHERE token_hash = $1 AND last_seen_at > now() - interval '30 minutes' AND created_at > now() - interval '12 hours'
         RETURNING user_id, csrf_token)
       SELECT u.id, u.email, u.full_name, s.csrf_token, $1 AS session_hash,
         ARRAY(SELECT DISTINCT rp.permission FROM user_roles ur JOIN role_permissions rp USING (role_id) WHERE ur.user_id = u.id) AS permissions
       FROM s JOIN users u ON u.id = s.user_id WHERE u.status = 'active'`,
      [sessionHash],
    );
    return row ? { ...row, permissions: new Set(row.permissions) } : null;
  }

  async me(actor: Actor): Promise<Me> {
    const [row] = await this.db.query<{ mfaEnabled: boolean; roles: string[] }>(
      `SELECT mfa_enabled, ARRAY(SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY 1) AS roles
       FROM users u WHERE id = $1`,
      [actor.id],
    );
    const { id, email, fullName, csrfToken } = actor;
    return { id, email, fullName, csrfToken, permissions: [...actor.permissions], ...row! };
  }

  logout(actor: Actor) {
    return this.db.query('DELETE FROM sessions WHERE token_hash = $1', [actor.sessionHash]);
  }

  /** Creates a one-time password link, valid for 3 days. Older unused links stop working. */
  async createLink(q: Query, userId: string): Promise<string> {
    const token = newToken();
    await q('DELETE FROM password_links WHERE user_id = $1', [userId]);
    await q(
      `INSERT INTO password_links (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '3 days')`,
      [hashToken(token), userId],
    );
    return token;
  }

  async setPassword(token: string, password: string, ip: string) {
    const passwordHash = await hash(password);
    await this.db.tx(async (q) => {
      const [link] = await q<{ userId: string }>(
        `UPDATE password_links SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
        [hashToken(token)],
      );
      if (!link) throw new AppError('LINK_EXPIRED');
      await q(
        'UPDATE users SET password_hash = $2, failed_login_count = 0, locked_until = NULL WHERE id = $1',
        [link.userId, passwordHash],
      );
      await q('DELETE FROM sessions WHERE user_id = $1', [link.userId]);
      await audit(q, { ip }, 'user.password_set', 'user', link.userId);
    });
  }

  private async confirmPassword(ctx: Ctx, password: string): Promise<UserRow> {
    rateLimit('confirm', ctx.actor.id, 10);
    const [user] = await this.db.query<UserRow>(`${USER} WHERE id = $1`, [ctx.actor.id]);
    if (!user?.passwordHash || !(await verify(user.passwordHash, password)))
      throw new AppError('INVALID_LOGIN');
    return user;
  }

  async changePassword(ctx: Ctx, body: Parsed<'changePassword'>) {
    await this.confirmPassword(ctx, body.currentPassword);
    const passwordHash = await hash(body.password);
    await this.db.tx(async (q) => {
      await q('UPDATE users SET password_hash = $2 WHERE id = $1', [ctx.actor.id, passwordHash]);
      await q('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [
        ctx.actor.id,
        ctx.actor.sessionHash,
      ]);
      await audit(q, ctx, 'user.password_changed', 'user', ctx.actor.id);
    });
  }

  async mfaSetup(ctx: Ctx) {
    const secret = newTotpSecret();
    const rows = await this.db.query(
      'UPDATE users SET mfa_secret = $2 WHERE id = $1 AND NOT mfa_enabled RETURNING id',
      [ctx.actor.id, seal(this.config.appSecret, secret)],
    );
    if (!rows.length) throw new AppError('CONFLICT');
    return {
      secret,
      uri: `otpauth://totp/Church%20check-in:${encodeURIComponent(ctx.actor.email)}?secret=${secret}&issuer=Church%20check-in`,
    };
  }

  async mfaEnable(ctx: Ctx, code: string) {
    rateLimit('confirm', ctx.actor.id, 10);
    const [user] = await this.db.query<UserRow>(`${USER} WHERE id = $1`, [ctx.actor.id]);
    if (!user || !(await this.useMfaCode(user, code))) throw new AppError('INVALID_LOGIN');
    const rows = await this.db.query(
      'UPDATE users SET mfa_enabled = true WHERE id = $1 AND mfa_secret IS NOT NULL AND NOT mfa_enabled RETURNING id',
      [ctx.actor.id],
    );
    if (!rows.length) throw new AppError('CONFLICT');
    await audit(this.db.query, ctx, 'user.mfa_enabled', 'user', ctx.actor.id);
  }

  async mfaDisable(ctx: Ctx, password: string) {
    await this.confirmPassword(ctx, password);
    await this.db.query('UPDATE users SET mfa_enabled = false, mfa_secret = NULL WHERE id = $1', [
      ctx.actor.id,
    ]);
    await audit(this.db.query, ctx, 'user.mfa_disabled', 'user', ctx.actor.id);
  }
}

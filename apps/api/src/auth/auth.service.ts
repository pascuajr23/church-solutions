import { isMobile, passwordText, sendText } from '../lib/sms.js';
import { Inject, Injectable } from '@nestjs/common';
import { LIMITS, type Me, type Parsed, type Permission, type Place } from '@church/api-contract';
import { hash, verify } from '@node-rs/argon2';
import {
  Access,
  type BranchNode,
  type Grant,
  grantsOf,
  limitColumns,
  limitKinds,
  type Tree,
  treeOf,
} from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { hashToken, newToken, newTotpSecret, seal, unseal, verifyTotp } from '../lib/crypto.js';
import { Db, type Query } from '../lib/db.js';
import { sendLink } from '../lib/email.js';
import { AppError } from '../lib/errors.js';
import { rateLimit } from '../lib/rate-limit.js';
import type { Actor, Ctx } from '../lib/route.js';

export const COOKIE = 'church_session';
/** Set in the image by CI. The start time says when this version went live here. */
const VERSION = {
  commit: process.env.APP_COMMIT || 'dev',
  subject: process.env.APP_SUBJECT ?? '',
  committedAt: process.env.APP_COMMITTED_AT || null,
  builtAt: process.env.APP_BUILT_AT || null,
  startedAt: new Date().toISOString(),
};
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
    if (!user || !passwordOk || user.status !== 'active') {
      if (user && !user.locked) await this.recordFailure(user.id, ip);
      throw new AppError('INVALID_LOGIN');
    }
    if (user.locked) throw new AppError('ACCOUNT_LOCKED');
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

  private tree?: { at: number; value: Tree };

  /** Kept for a few seconds, because every request needs it and satellites rarely change. */
  private async branchTree() {
    if (!this.tree || Date.now() - this.tree.at > 5000)
      this.tree = {
        at: Date.now(),
        value: treeOf(await this.db.query<BranchNode>('SELECT id, parent_id FROM branches')),
      };
    return this.tree.value;
  }

  branchesChanged() {
    this.tree = undefined;
  }

  /** `place` narrows lists to one satellite or hub. It never adds anything. */
  async authenticate(cookieHeader: string | undefined, place?: string): Promise<Actor | null> {
    const token = cookieHeader
      ?.split(/;\s*/)
      .find((c) => c.startsWith(COOKIE + '='))
      ?.slice(COOKIE.length + 1);
    if (!token) return null;
    const sessionHash = hashToken(token);
    const [row] = await this.db.query<
      Omit<Actor, 'permissions' | 'access' | 'viewingAs'> & {
        grants: Grant[];
        duties: Permission[];
        viewingAs: Actor['viewingAs'] | null;
      }
    >(
      `WITH seen AS (UPDATE sessions SET last_seen_at = now()
         WHERE token_hash = $1 AND last_seen_at BETWEEN now() - interval '30 minutes' AND now() - interval '1 minute'),
       admin AS (SELECT EXISTS (SELECT 1 FROM sessions s JOIN user_roles ur ON ur.user_id = s.user_id
         JOIN roles r ON r.id = ur.role_id AND r.is_system WHERE s.token_hash = $1) AS yes),
       -- Testing as one role counts only for a system administrator, and then nothing else they hold counts.
       -- No role and a ministry: testing as that ministry's head.
       viewing AS (SELECT s.view_as_role_id AS role_id, COALESCE(r.name, 'Head of ' || m.name) AS role, b.id AS branch_id, b.name AS place,
           s.view_as_ministry_id AS ministry_id, s.view_as_life_stage_id AS life_stage_id, s.view_as_location_id AS location_id,
           m.life_stage_id AS ministry_stage, m.branch_id AS ministry_branch,
           COALESCE((SELECT for_children FROM life_stages WHERE id = COALESCE(s.view_as_life_stage_id, m.life_stage_id)), false) AS children,
           CASE WHEN r.id IS NULL THEN NULLIF(concat_ws(', ', ls.name, l.name), '')
                ELSE NULLIF(concat_ws(', ', m.name, ls.name, l.name), '') END AS limit_name
         FROM sessions s JOIN branches b ON b.id = s.view_as_branch_id LEFT JOIN roles r ON r.id = s.view_as_role_id
         LEFT JOIN ministries m ON m.id = s.view_as_ministry_id LEFT JOIN life_stages ls ON ls.id = s.view_as_life_stage_id
         LEFT JOIN locations l ON l.id = s.view_as_location_id, admin
         WHERE s.token_hash = $1 AND admin.yes AND (r.id IS NOT NULL OR m.id IS NOT NULL))
       SELECT u.id, u.email, u.full_name, u.attendee_id, a.branch_id AS home_branch_id, s.csrf_token, $1 AS session_hash,
         (SELECT yes FROM admin) AS is_system_admin,
         (SELECT json_build_object('role', role, 'place', place, 'limit', limit_name) FROM viewing) AS viewing_as,
         CASE WHEN EXISTS (SELECT 1 FROM viewing)
           THEN COALESCE((SELECT json_agg(g) FROM (
                  SELECT rp.permission, v.branch_id AS "branchId", v.ministry_id AS "ministryId", v.life_stage_id AS "lifeStageId",
                    v.location_id AS "locationId", v.ministry_stage AS "ministryStage", v.ministry_branch AS "ministryBranch"
                  FROM viewing v JOIN role_permissions rp ON rp.role_id = v.role_id
                  UNION ALL
                  -- What heading a ministry brings, as in the user_permissions view, and changing that ministry.
                  SELECT p, v.ministry_branch, NULL, NULL, NULL, NULL, v.ministry_branch FROM viewing v
                    CROSS JOIN unnest(ARRAY['attendee.search_limited', 'attendee.create']) p WHERE v.role_id IS NULL
                  UNION ALL
                  -- Their own events of the chosen/ministry life stage (or whole satellite when neither has one).
                  SELECT p, v.ministry_branch, v.ministry_id, v.life_stage_id, v.location_id, v.ministry_stage, v.ministry_branch FROM viewing v
                    CROSS JOIN unnest(ARRAY['event.read', 'event.manage', 'volunteer.manage', 'registration.manage', 'registration.override',
                      'checkin.perform', 'attendance.override', 'checkin.by_name', 'report.view', 'report.export']) p
                    WHERE v.role_id IS NULL
                  UNION ALL
                  -- Heading a ministry of a life stage puts them on its core team: all of its events.
                  SELECT 'event.all', v.ministry_branch, v.ministry_id, v.life_stage_id, v.location_id, v.ministry_stage, v.ministry_branch FROM viewing v
                    WHERE v.role_id IS NULL AND COALESCE(v.life_stage_id, v.ministry_stage) IS NOT NULL
                  UNION ALL
                  SELECT 'attendee.minors', v.ministry_branch, NULL, NULL, NULL, NULL, v.ministry_branch FROM viewing v WHERE v.role_id IS NULL AND v.children
                  UNION ALL
                  SELECT 'nxtgen.checkin', v.ministry_branch, v.ministry_id, v.life_stage_id, v.location_id, v.ministry_stage, v.ministry_branch FROM viewing v WHERE v.role_id IS NULL AND v.children
                  UNION ALL
                  SELECT 'ministry.manage', v.ministry_branch, v.ministry_id, v.life_stage_id, NULL, v.ministry_stage, v.ministry_branch FROM viewing v WHERE v.role_id IS NULL
                ) g), '[]')
           ELSE ${grantsOf('u.id')} END AS grants,
         CASE WHEN EXISTS (SELECT 1 FROM viewing) THEN '{}'::text[]
           ELSE ARRAY(SELECT DISTINCT permission FROM event_duties d WHERE d.user_id = u.id) END AS duties
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN attendees a ON a.id = u.attendee_id
       WHERE s.token_hash = $1 AND s.last_seen_at > now() - interval '30 minutes' AND s.created_at > now() - interval '12 hours'
         AND u.status = 'active'`,
      [sessionHash],
    );
    if (!row) return null;
    const { grants, duties, viewingAs, ...actor } = row;
    const access = new Access(grants, await this.branchTree(), actor.homeBranchId, place);
    // On registration or check-in duty they need the pages for it. What they may open is decided per event.
    return {
      ...actor,
      viewingAs: viewingAs ?? undefined,
      access,
      permissions: new Set([...access.permissions, ...duties]),
    };
  }

  async me(actor: Actor): Promise<Me> {
    const [row] = await this.db.query<Pick<Me, 'mfaEnabled' | 'roles' | 'home'>>(
      `SELECT mfa_enabled, (SELECT json_build_object('id', id, 'name', name) FROM branches WHERE id = $2) AS home, ARRAY(SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY 1) AS roles
       FROM users u WHERE id = $1`,
      [actor.id, actor.homeBranchId],
    );
    const places = await this.db.query<Omit<Place, 'makesEvents' | 'managesAccounts' | 'makesMinistries'>>(
      `SELECT id, name, kind, parent_id FROM branches WHERE id = ANY($1)
       ORDER BY (SELECT count(*) FROM branch_tree t WHERE t.descendant_id = branches.id), lower(name)`,
      [[...actor.access.places()]],
    );
    const { id, email, fullName, csrfToken, attendeeId } = actor;
    return {
      id,
      email,
      fullName,
      csrfToken,
      attendeeId,
      permissions: [...actor.permissions],
      places: places.map((p) => ({
        ...p,
        makesEvents: actor.access.eventLimitAt('event.manage', p.id) !== undefined,
        managesAccounts: actor.access.can('user.manage', p.id),
        makesMinistries: actor.access.ministryLimitAt('ministry.manage', p.id) !== undefined,
      })),
      ...row!,
      viewingAs: actor.viewingAs ?? null,
      debug: actor.isSystemAdmin
        ? {
            roles: await this.db.query(
              `SELECT r.id, r.name, ARRAY(SELECT permission FROM role_permissions WHERE role_id = r.id ORDER BY 1) AS permissions
               FROM roles r ORDER BY r.is_system DESC, lower(r.name)`,
            ),
            places: await this.db.query(
              `SELECT id, name FROM branches WHERE is_active ORDER BY kind <> 'church', kind <> 'hub', lower(name)`,
            ),
            ministries: await this.db.query(
              `SELECT m.id, m.name, m.branch_id, m.life_stage_id, l.name AS life_stage FROM ministries m LEFT JOIN life_stages l ON l.id = m.life_stage_id
               ORDER BY lower(m.name)`,
            ),
            lifeStages: await this.db.query('SELECT id, name FROM life_stages ORDER BY position'),
            locations: await this.db.query(
              'SELECT id, name, branch_id FROM locations WHERE is_active ORDER BY lower(name)',
            ),
            version: VERSION,
          }
        : null,
    };
  }

  /** Debug menu: a system administrator tests the app with one role at one place, until they stop or sign out. */
  async viewAs(ctx: Ctx, { roleId, branchId, limit }: Parsed<'viewAs'>) {
    const { actor } = ctx;
    if (!actor.isSystemAdmin) throw new AppError('FORBIDDEN');
    await this.db.tx(async (q) => {
      const [found] = await q(
        `SELECT 1 FROM branches b WHERE b.id = $2 AND b.is_active AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM roles WHERE id = $1))`,
        [roleId, branchId],
      );
      if (!found) throw new AppError('NOT_FOUND');
      const [ministry, stage, location] = await limitColumns(q, limit, branchId);
      const kinds = limitKinds(limit);
      if (roleId && kinds.length) {
        const granted = await q<{ permission: Permission }>(
          'SELECT permission FROM role_permissions WHERE role_id = $1',
          [roleId],
        );
        if (
          !granted.some((g) =>
            kinds.every((k) => (LIMITS[k] as readonly Permission[]).includes(g.permission)),
          )
        )
          throw new AppError('VALIDATION_FAILED', { title: 'That role cannot be limited that way.' });
      }
      await q(
        `UPDATE sessions SET view_as_role_id = $2, view_as_branch_id = $3, view_as_ministry_id = $4,
           view_as_life_stage_id = $5, view_as_location_id = $6 WHERE token_hash = $1`,
        [actor.sessionHash, roleId, branchId, ministry, stage, location],
      );
      await audit(q, ctx, 'user.view_as', 'user', actor.id, { after: { roleId, branchId, limit } });
    });
  }

  async stopViewAs(ctx: Ctx) {
    const { actor } = ctx;
    await this.db.tx(async (q) => {
      await q(
        `UPDATE sessions SET view_as_role_id = NULL, view_as_branch_id = NULL, view_as_ministry_id = NULL,
           view_as_life_stage_id = NULL, view_as_location_id = NULL WHERE token_hash = $1`,
        [actor.sessionHash],
      );
      if (actor.viewingAs) await audit(q, ctx, 'user.view_as_stopped', 'user', actor.id);
    });
  }

  logout(actor: Actor) {
    return this.db.query('DELETE FROM sessions WHERE token_hash = $1', [actor.sessionHash]);
  }

  /** A link an admin hands over lasts days; one sent by email on request lasts an hour, as an inbox can be read by others. */
  async createLink(q: Query, userId: string, lasts: '3 days' | '1 hour' = '3 days'): Promise<string> {
    const token = newToken();
    await q('DELETE FROM password_links WHERE user_id = $1', [userId]);
    await q(
      `INSERT INTO password_links (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3::interval)`,
      [hashToken(token), userId, lasts],
    );
    return token;
  }

  /** Emails an active account a new password link. Says nothing about whether the account exists. */
  async forgotPassword(email: string, ip: string) {
    rateLimit('forgot', ip, 5);
    rateLimit('forgot-email', email, 3, 3600);
    const token = await this.db.tx(async (q) => {
      const [user] = await q<{ id: string; fullName: string }>(
        `SELECT id, full_name FROM users WHERE email = $1 AND status = 'active'`,
        [email],
      );
      if (!user) return null;
      await audit(q, { ip }, 'user.forgot_password', 'user', user.id);
      // The third ask in a day without setting a password: the email is likely not arriving, so the link goes by text too.
      const [tries] = await q<{ n: number; phone: string | null; texted: boolean }>(
        `SELECT (SELECT count(*)::int FROM audit_logs l WHERE l.action = 'user.forgot_password' AND l.entity_id = $1
                   AND l.created_at > now() - interval '1 day'
                   AND l.created_at > COALESCE((SELECT max(p.created_at) FROM audit_logs p
                     WHERE p.action = 'user.password_set' AND p.entity_id = $1), '-infinity')) AS n,
                (SELECT a.phone_normalized FROM users u JOIN attendees a ON a.id = u.attendee_id WHERE u.id = $2) AS phone,
                EXISTS (SELECT 1 FROM message_log m WHERE m.user_id = $2 AND m.channel = 'sms' AND m.purpose = 'password_reset'
                   AND m.created_at > now() - interval '1 day') AS texted`,
        [user.id, user.id],
      );
      return {
        userId: user.id,
        name: user.fullName,
        token: await this.createLink(q, user.id, '1 hour'),
        phone: tries!.n >= 3 && !tries!.texted && isMobile(tries!.phone) ? tries!.phone : null,
      };
    });
    // Not awaited, so the reply takes the same time whether or not the account exists.
    if (!token) return;
    void sendLink(email, token.name, token.token, '1 hour', true);
    if (token.phone)
      void this.db
        .tx((q) =>
          sendText(q, {
            purpose: 'password_reset',
            phone: token.phone!,
            userId: token.userId,
            body: passwordText(`${process.env.APP_ORIGIN ?? ''}/set-password#${token.token}`),
          }),
        )
        .catch((e) => console.error('password text failed:', (e as Error).message));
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

  async confirmPassword(ctx: Ctx, password: string): Promise<UserRow> {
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

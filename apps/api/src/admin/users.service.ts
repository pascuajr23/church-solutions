import { Inject, Injectable } from '@nestjs/common';
import {
  LIMITS,
  type OneTimeLink,
  type Parsed,
  PERMISSIONS,
  type Permission,
  type Role,
  type User,
} from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
import { branchOf, limitColumns, limitJson, limitKinds } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { hashToken } from '../lib/crypto.js';
import { sendLink } from '../lib/email.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

/** Nobody can hand out, or take over an account with, a permission they do not hold themselves at that place. */
export function assertHolds(ctx: Ctx, permissions: Permission[], branchId: string) {
  if (!permissions.every((p) => ctx.actor.access.can(p, branchId))) throw new AppError('FORBIDDEN');
}

/** Also counts what someone may do as a ministry head. */
export async function assertBelow(q: Query, ctx: Ctx, userId: string) {
  // Limited ones too: a limit narrows a permission, it does not make it one the actor may hand out.
  const held = await q<{ permission: Permission; branchId: string }>(
    'SELECT DISTINCT permission, branch_id FROM user_grants WHERE user_id = $1 AND allow',
    [userId],
  );
  for (const h of held) assertHolds(ctx, [h.permission], h.branchId);
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  list(ctx: Ctx, attendeeId?: string) {
    return this.db.query<User>(
      `SELECT u.id, u.email, full_name, u.status, mfa_enabled, last_login_at, attendee_id, a.church_id, h.name AS branch_name,
         COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'branchId', b.id, 'branchName', b.name, 'limit', ${limitJson('ur')}) ORDER BY r.name, b.name)
                   FROM user_roles ur JOIN roles r ON r.id = ur.role_id JOIN branches b ON b.id = ur.branch_id WHERE ur.user_id = u.id), '[]') AS roles,
         COALESCE((SELECT json_agg(json_build_object('id', e.id, 'permission', e.permission, 'branchId', e.branch_id, 'branchName', b.name,
                     'allow', e.allow, 'limit', ${limitJson('e')}, 'note', e.note, 'grantedBy', g.full_name, 'grantedAt', e.granted_at) ORDER BY e.granted_at)
                   FROM user_exceptions e JOIN branches b ON b.id = e.branch_id LEFT JOIN users g ON g.id = e.granted_by WHERE e.user_id = u.id), '[]') AS exceptions
       FROM users u JOIN attendees a ON a.id = u.attendee_id JOIN branches h ON h.id = a.branch_id
       WHERE (a.branch_id = ANY($1) OR EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.branch_id = ANY($1)))
         AND ($2::text IS NULL OR a.id::text = $2)
       ORDER BY u.status, full_name LIMIT 1000`,
      [ctx.actor.access.units('user.manage'), attendeeId || null],
    );
  }

  /** Replaces the roles at places where the actor gives roles, and leaves the ones elsewhere. */
  private async setRoles(q: Query, ctx: Ctx, userId: string, roles: Parsed<'createUser'>['roles']) {
    for (const { roleId, branchId, limit } of roles) {
      const granted = await q<{ permission: Permission }>(
        'SELECT permission FROM role_permissions WHERE role_id = $1',
        [roleId],
      );
      assertHolds(ctx, ['user.manage', ...granted.map((g) => g.permission)], branchId);
      const kinds = limitKinds(limit);
      if (
        kinds.length &&
        !granted.some((g) => kinds.every((k) => (LIMITS[k] as readonly Permission[]).includes(g.permission)))
      )
        throw new AppError('VALIDATION_FAILED', { title: 'That role cannot be limited that way.' });
    }
    const limits = await Promise.all(roles.map((r) => limitColumns(q, r.limit, r.branchId)));
    const places = [...ctx.actor.access.places()].filter((id) => ctx.actor.access.can('user.manage', id));
    await q('DELETE FROM user_roles WHERE user_id = $1 AND branch_id = ANY($2)', [userId, places]);
    await q(
      `INSERT INTO user_roles (user_id, role_id, branch_id, ministry_id, life_stage_id, location_id)
       SELECT $1, r.id, x.branch, x.ministry, x.stage, x.location
       FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::uuid[], $6::uuid[]) x(role, branch, ministry, stage, location)
       JOIN roles r ON r.id = x.role ON CONFLICT DO NOTHING`,
      [
        userId,
        roles.map((r) => r.roleId),
        roles.map((r) => r.branchId),
        ...[0, 1, 2].map((i) => limits.map((l) => l[i])),
      ],
    );
  }

  /** The name on the church record. The row lock keeps the person from being erased while they are linked. */
  private async recordName(q: Query, ctx: Ctx, attendeeId: string) {
    const [person] = await q<{ fullName: string; branchId: string }>(
      `SELECT first_name || ' ' || last_name AS full_name, branch_id FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`,
      [attendeeId],
    );
    if (!person || !ctx.actor.access.can('user.manage', person.branchId)) throw new AppError('ID_NOT_FOUND');
    return person.fullName;
  }

  private async lockTarget(q: Query, ctx: Ctx, id: string) {
    const [user] = await q<{
      id: string;
      email: string;
      fullName: string;
      status: string;
      attendeeId: string;
    }>('SELECT id, email, full_name, status, attendee_id FROM users WHERE id = $1 FOR UPDATE', [id]);
    // Someone from this satellite, or someone who works here.
    const places = user && [
      await branchOf(q, 'user', id),
      ...(await q<{ branchId: string }>('SELECT branch_id FROM user_roles WHERE user_id = $1', [id])).map(
        (r) => r.branchId,
      ),
    ];
    if (!user || !places!.some((p) => ctx.actor.access.can('user.manage', p)))
      throw new AppError('NOT_FOUND');
    await assertBelow(q, ctx, id);
    return user;
  }

  /**
   * A permission given to one person, or taken away from them, at one place. Only someone who holds it there may do
   * either, and nobody changes their own.
   */
  addException(ctx: Ctx, userId: string, body: Parsed<'saveException'>) {
    if (userId === ctx.actor.id) throw new AppError('FORBIDDEN');
    const permission = body.permission as Permission;
    if (!Object.hasOwn(PERMISSIONS, permission))
      throw new AppError('VALIDATION_FAILED', {
        fields: { permission: 'Choose a permission from the list.' },
      });
    const kinds = limitKinds(body.limit);
    if (kinds.length && !kinds.every((k) => (LIMITS[k] as readonly Permission[]).includes(permission)))
      throw new AppError('VALIDATION_FAILED', { title: 'That permission cannot be limited that way.' });
    assertHolds(ctx, ['user.manage', permission], body.branchId);
    return this.db.tx(async (q) => {
      await this.lockTarget(q, ctx, userId);
      const [ministry, stage, location] = await limitColumns(q, body.limit, body.branchId);
      const key = [userId, permission, body.branchId, ministry, stage, location];
      await q(
        `DELETE FROM user_exceptions WHERE user_id = $1 AND permission = $2 AND branch_id = $3
           AND ministry_id IS NOT DISTINCT FROM $4 AND life_stage_id IS NOT DISTINCT FROM $5 AND location_id IS NOT DISTINCT FROM $6`,
        key,
      );
      const id = uuidv7();
      await q(
        `INSERT INTO user_exceptions (id, user_id, permission, branch_id, ministry_id, life_stage_id, location_id, allow, note, granted_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, ...key, body.allow, body.note || null, ctx.actor.id],
      );
      await audit(q, ctx, body.allow ? 'user.permission_given' : 'user.permission_taken', 'user', userId, {
        after: body,
      });
      return { id };
    });
  }

  removeException(ctx: Ctx, userId: string, exceptionId: string) {
    if (userId === ctx.actor.id) throw new AppError('FORBIDDEN');
    return this.db.tx(async (q) => {
      await this.lockTarget(q, ctx, userId);
      const [gone] = await q<{ permission: Permission; branchId: string }>(
        'SELECT permission, branch_id FROM user_exceptions WHERE id = $1 AND user_id = $2',
        [exceptionId, userId],
      );
      if (!gone) throw new AppError('NOT_FOUND');
      assertHolds(ctx, ['user.manage', gone.permission], gone.branchId);
      await q('DELETE FROM user_exceptions WHERE id = $1', [exceptionId]);
      await audit(q, ctx, 'user.permission_exception_removed', 'user', userId, { before: gone });
      return {};
    });
  }

  async create(ctx: Ctx, body: Parsed<'createUser'>): Promise<OneTimeLink> {
    const { id, fullName, token } = await this.db.tx(async (q) => {
      const id = uuidv7();
      const fullName = await this.recordName(q, ctx, body.attendeeId);
      await q('INSERT INTO users (id, email, full_name, attendee_id) VALUES ($1, $2, $3, $4)', [
        id,
        body.email,
        fullName,
        body.attendeeId,
      ]);
      await this.setRoles(q, ctx, id, body.roles);
      await assertBelow(q, ctx, id);
      await audit(q, ctx, 'user.created', 'user', id, { after: body });
      return { id, fullName, token: await this.auth.createLink(q, id) };
    });
    const emailed = await sendLink(body.email, fullName, token);
    if (emailed) await this.db.tx((q) => audit(q, ctx, 'user.link_emailed', 'user', id));
    return { id, token, emailed };
  }

  update(ctx: Ctx, id: string, body: Parsed<'updateUser'>) {
    // Changing your own access could lock the last administrator out.
    if (id === ctx.actor.id && (body.status || body.roles)) throw new AppError('FORBIDDEN');
    return this.db.tx(async (q) => {
      const before = await this.lockTarget(q, ctx, id);
      const attendeeId = body.attendeeId ?? before.attendeeId;
      const relinked = attendeeId !== before.attendeeId;
      // A church record brings the D-groups that person leads, so only a system administrator may pick their own.
      if (relinked && id === ctx.actor.id && !ctx.actor.permissions.has('role.manage'))
        throw new AppError('FORBIDDEN');
      const fullName = relinked ? await this.recordName(q, ctx, attendeeId) : null;
      await q(
        'UPDATE users SET full_name = COALESCE($2, full_name), status = COALESCE($3, status), attendee_id = $4 WHERE id = $1',
        [id, fullName, body.status ?? null, attendeeId],
      );
      if (body.roles) await this.setRoles(q, ctx, id, body.roles);
      if (relinked) await assertBelow(q, ctx, id);
      if (body.status === 'inactive') {
        await q('DELETE FROM sessions WHERE user_id = $1', [id]);
        await q('DELETE FROM password_links WHERE user_id = $1', [id]);
      }
      await audit(q, ctx, 'user.updated', 'user', id, { before, after: body });
    });
  }

  /** Emails the link the caller was just shown. Only a live link for that same account is sent. */
  async emailLink(ctx: Ctx, id: string, token: string) {
    const user = await this.db.tx(async (q) => {
      const target = await this.lockTarget(q, ctx, id);
      const [live] = await q<{ email: string }>(
        `SELECT u.email FROM password_links l JOIN users u ON u.id = l.user_id
         WHERE l.token_hash = $1 AND l.user_id = $2 AND l.used_at IS NULL AND l.expires_at > now()`,
        [hashToken(token), id],
      );
      if (!live) throw new AppError('LINK_EXPIRED');
      await audit(q, ctx, 'user.link_emailed', 'user', id);
      return { email: live.email, name: target.fullName };
    });
    if (!(await sendLink(user.email, user.name, token))) throw new AppError('EMAIL_NOT_SENT');
  }

  async reset(ctx: Ctx, id: string): Promise<OneTimeLink> {
    // Otherwise whoever finds a signed-in device could take over the account without knowing the password.
    if (id === ctx.actor.id)
      throw new AppError('FORBIDDEN', { title: 'Change your own password under My account.' });
    const { email, fullName, token } = await this.db.tx(async (q) => {
      const target = await this.lockTarget(q, ctx, id);
      await q(
        `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, failed_login_count = 0, locked_until = NULL WHERE id = $1`,
        [id],
      );
      await audit(q, ctx, 'user.reset_link_issued', 'user', id);
      return { email: target.email, fullName: target.fullName, token: await this.auth.createLink(q, id) };
    });
    const emailed = await sendLink(email, fullName, token, '3 days', true);
    if (emailed) await this.db.tx((q) => audit(q, ctx, 'user.link_emailed', 'user', id));
    return { id, token, emailed };
  }

  roles() {
    return this.db.query<Role>(
      `SELECT id, name, is_system, ARRAY(SELECT permission FROM role_permissions WHERE role_id = r.id ORDER BY 1) AS permissions FROM roles r ORDER BY name`,
    );
  }

  saveRole(ctx: Ctx, id: string | null, body: Parsed<'saveRole'>) {
    return this.db.tx(async (q) => {
      const roleId = id ?? uuidv7();
      if (id) {
        const [role] = await q<{ isSystem: boolean }>(
          'SELECT is_system FROM roles WHERE id = $1 FOR UPDATE',
          [id],
        );
        if (!role) throw new AppError('NOT_FOUND');
        if (role.isSystem) throw new AppError('FORBIDDEN');
      }
      const before = await q<{ permission: Permission }>(
        'SELECT permission FROM role_permissions WHERE role_id = $1',
        [roleId],
      );
      const old = before.map((b) => b.permission);
      for (const p of [...old, ...body.permissions])
        if (!ctx.actor.access.canEverywhere(p)) throw new AppError('FORBIDDEN');
      await q('INSERT INTO roles (id, name) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET name = $2', [
        roleId,
        body.name,
      ]);
      await q('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
      await q('INSERT INTO role_permissions (role_id, permission) SELECT $1, unnest($2::text[])', [
        roleId,
        [...new Set(body.permissions)],
      ]);
      await audit(q, ctx, id ? 'role.updated' : 'role.created', 'role', roleId, {
        before: { permissions: old },
        after: body,
      });
      return { id: roleId };
    });
  }
}

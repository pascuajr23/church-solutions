import { Inject, Injectable } from '@nestjs/common';
import type { OneTimeLink, Parsed, Permission, Role, User } from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

/** Nobody can hand out, or take over an account with, a permission they do not hold themselves. */
function assertHolds(ctx: Ctx, permissions: Permission[]) {
  if (!permissions.every((p) => ctx.actor.permissions.has(p))) throw new AppError('FORBIDDEN');
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  list() {
    return this.db.query<User>(
      `SELECT u.id, email, full_name, status, mfa_enabled, last_login_at,
         COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', r.name) ORDER BY r.name)
                   FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '[]') AS roles
       FROM users u ORDER BY status, full_name`,
    );
  }

  directory() {
    return this.db.query<{ id: string; fullName: string; roles: string[] }>(
      `SELECT u.id, full_name, ARRAY(SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY 1) AS roles
       FROM users u WHERE status = 'active' ORDER BY full_name`,
    );
  }

  private async setRoles(q: Query, ctx: Ctx, userId: string, roleIds: string[]) {
    const granted = await q<{ permission: Permission }>(
      'SELECT DISTINCT permission FROM role_permissions WHERE role_id = ANY($1)',
      [roleIds],
    );
    assertHolds(
      ctx,
      granted.map((g) => g.permission),
    );
    await q('DELETE FROM user_roles WHERE user_id = $1', [userId]);
    await q('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE id = ANY($2)', [
      userId,
      roleIds,
    ]);
  }

  private async lockTarget(q: Query, ctx: Ctx, id: string) {
    const [user] = await q<{ id: string; fullName: string; status: string }>(
      'SELECT id, full_name, status FROM users WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!user) throw new AppError('NOT_FOUND');
    const held = await q<{ permission: Permission }>(
      'SELECT DISTINCT permission FROM user_roles JOIN role_permissions USING (role_id) WHERE user_id = $1',
      [id],
    );
    assertHolds(
      ctx,
      held.map((h) => h.permission),
    );
    return user;
  }

  create(ctx: Ctx, body: Parsed<'createUser'>): Promise<OneTimeLink> {
    return this.db.tx(async (q) => {
      const id = uuidv7();
      await q('INSERT INTO users (id, email, full_name) VALUES ($1, $2, $3)', [
        id,
        body.email,
        body.fullName,
      ]);
      await this.setRoles(q, ctx, id, body.roleIds);
      await audit(q, ctx, 'user.created', 'user', id, { after: body });
      return { id, token: await this.auth.createLink(q, id) };
    });
  }

  update(ctx: Ctx, id: string, body: Parsed<'updateUser'>) {
    // Changing your own access could lock the last administrator out.
    if (id === ctx.actor.id && (body.status || body.roleIds)) throw new AppError('FORBIDDEN');
    return this.db.tx(async (q) => {
      const before = await this.lockTarget(q, ctx, id);
      await q(
        'UPDATE users SET full_name = COALESCE($2, full_name), status = COALESCE($3, status) WHERE id = $1',
        [id, body.fullName ?? null, body.status ?? null],
      );
      if (body.roleIds) await this.setRoles(q, ctx, id, body.roleIds);
      if (body.status === 'inactive') {
        await q('DELETE FROM sessions WHERE user_id = $1', [id]);
        await q('DELETE FROM password_links WHERE user_id = $1', [id]);
      }
      await audit(q, ctx, 'user.updated', 'user', id, { before, after: body });
    });
  }

  reset(ctx: Ctx, id: string): Promise<OneTimeLink> {
    return this.db.tx(async (q) => {
      await this.lockTarget(q, ctx, id);
      await q(
        `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, failed_login_count = 0, locked_until = NULL WHERE id = $1`,
        [id],
      );
      await audit(q, ctx, 'user.reset_link_issued', 'user', id);
      return { id, token: await this.auth.createLink(q, id) };
    });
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
      assertHolds(ctx, [...old, ...body.permissions]);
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

import type { Query } from './db.js';
import type { Ctx } from './route.js';

export function audit(
  q: Query,
  ctx: Partial<Ctx>,
  action: string,
  entityType: string,
  entityId: string | null,
  detail: { before?: unknown; after?: unknown; reason?: string | null } = {},
) {
  return q(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json, reason, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      ctx.actor?.id ?? null,
      action,
      entityType,
      entityId,
      detail.before ? JSON.stringify(detail.before) : null,
      detail.after ? JSON.stringify(detail.after) : null,
      detail.reason ?? null,
      ctx.ip ?? null,
    ],
  );
}

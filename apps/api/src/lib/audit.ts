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
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json, reason, ip, branch_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $3 IN ('role', 'settings', 'glc_course', 'backup') THEN NULL
       ELSE COALESCE(branch_of($3, $4), (SELECT a.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id WHERE u.id = $1)) END)`,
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

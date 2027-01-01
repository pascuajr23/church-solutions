import type { Permission } from '@church/api-contract';
import { Access, type BranchNode, eventAccess, type Grant, treeOf } from './access.js';
import { hashToken } from './crypto.js';
import type { Query } from './db.js';
import { AppError } from './errors.js';

/**
 * When the person at the station may not do something, someone who may (a ministry head, pastor or admin)
 * allows it once by scanning their own card there. Only a QR card counts, never a typed ID.
 * Returns who allowed it, for the audit log.
 */
export async function approver(q: Query, eventId: string, credential: string, permission: Permission) {
  if (!credential.startsWith('CHV1:')) throw new AppError('SCAN_REQUIRED');
  const [who] = await q<{ id: string; homeBranchId: string; name: string; grants: Grant[] }>(
    `SELECT u.id, a.branch_id AS home_branch_id, a.first_name || ' ' || a.last_name AS name,
       COALESCE((SELECT json_agg(json_build_object('permission', p.permission, 'branchId', p.branch_id))
                 FROM user_permissions p WHERE p.user_id = u.id), '[]') AS grants
     FROM attendee_identifiers i JOIN attendees a ON a.id = i.attendee_id AND a.status = 'active'
     JOIN users u ON u.attendee_id = a.id AND u.status = 'active'
     WHERE i.token_hash = $1 AND i.revoked_at IS NULL`,
    [hashToken(credential)],
  );
  if (!who) throw new AppError('NOT_AN_APPROVER');
  const tree = treeOf(await q<BranchNode>('SELECT id, parent_id FROM branches'));
  const at = await eventAccess(
    q,
    { id: who.id, access: new Access(who.grants, tree, who.homeBranchId) },
    eventId,
  );
  if (!at?.may.has(permission)) throw new AppError('NOT_AN_APPROVER');
  return { userId: who.id, name: who.name };
}

/** The signed-in person may, or someone who may scanned their card to allow it. Null when they needed nobody. */
export async function allowed(
  q: Query,
  may: Set<Permission> | undefined,
  eventId: string,
  permission: Permission,
  approvedBy: string | undefined,
) {
  if (may?.has(permission)) return null;
  if (!approvedBy) throw new AppError('FORBIDDEN');
  return approver(q, eventId, approvedBy, permission);
}

import { CHURCH_WIDE, type Permission } from '@church/api-contract';
import type { Query } from './db.js';

export interface Grant {
  permission: Permission;
  branchId: string;
}
export interface BranchNode {
  id: string;
  parentId: string | null;
}

/** Every place with the places under it, and itself. */
export function treeOf(branches: BranchNode[]) {
  const under = new Map(branches.map((b) => [b.id, [b.id]]));
  const above = new Map<string, string[]>();
  const parent = new Map(branches.map((b) => [b.id, b.parentId]));
  for (const { id } of branches) {
    const line: string[] = [];
    for (let at: string | null = id; at && !line.includes(at); at = parent.get(at) ?? null) line.push(at);
    above.set(id, line);
    for (const a of line.slice(1)) under.get(a)?.push(id);
  }
  return { under, above, church: branches.find((b) => b.parentId === null)?.id };
}
export type Tree = ReturnType<typeof treeOf>;

/** What someone may do, and at which places. Lists use `units`, single records use `can`. */
export class Access {
  private readonly everywhere = new Map<Permission, Set<string>>();
  /** At the place chosen in the app, or anywhere when none is chosen. */
  readonly permissions = new Set<Permission>();
  /** The person's own satellite and what it falls under. Events held there are for them too. */
  readonly audience: string[];
  /** The chosen place and what it falls under. Without one: their own satellite, where they have a role, and what those fall under. */
  readonly around: string[];
  private readonly chosen: Set<string> | null;

  constructor(
    grants: Grant[],
    private readonly tree: Tree,
    home: string,
    place?: string,
  ) {
    for (const { permission, branchId } of grants) {
      if (CHURCH_WIDE.includes(permission) && branchId !== tree.church) continue;
      const places = this.everywhere.get(permission) ?? new Set<string>();
      for (const id of tree.under.get(branchId) ?? []) places.add(id);
      this.everywhere.set(permission, places);
    }
    const under = place && tree.under.get(place);
    this.chosen = under ? new Set(under) : null;
    this.audience = tree.above.get(home) ?? [home];
    const near = place && this.places().has(place) ? [place] : [home, ...grants.map((g) => g.branchId)];
    this.around = [...new Set(near.flatMap((id) => tree.above.get(id) ?? []))];
    // Permissions for the whole church do not depend on the place that is chosen.
    for (const p of this.everywhere.keys())
      if (this.units(p).length || CHURCH_WIDE.includes(p)) this.permissions.add(p);
  }

  /** Places where a list may show things, within the chosen one. For `branch_id = ANY($n)`. */
  units(...permissions: Permission[]): string[] {
    const ids = new Set(permissions.flatMap((p) => [...(this.everywhere.get(p) ?? [])]));
    return [...ids].filter((id) => !this.chosen || this.chosen.has(id));
  }

  /** Not limited to the chosen place, so a link to a record always works. */
  can(permission: Permission, branchId: string | null | undefined) {
    return !!branchId && !!this.everywhere.get(permission)?.has(branchId);
  }

  isUnder(branchId: string, ancestorId: string) {
    return !!this.tree.above.get(branchId)?.includes(ancestorId);
  }

  /** At that place, or at any place under it. */
  canUnder(permission: Permission, ancestorId: string) {
    return [...(this.everywhere.get(permission) ?? [])].some((id) => this.isUnder(id, ancestorId));
  }

  holdsAny(permissions: Permission[]) {
    return permissions.some((p) => this.everywhere.has(p));
  }

  /** For the whole church, whatever place is chosen. */
  canEverywhere(permission: Permission) {
    return this.can(permission, this.tree.church);
  }

  /** Every permission held at one place. */
  at(branchId: string) {
    return [...this.everywhere].filter(([, places]) => places.has(branchId)).map(([p]) => p);
  }

  /** Every place where they hold any permission. */
  places() {
    return new Set([...this.everywhere.values()].flatMap((s) => [...s]));
  }
}

/** The place a record belongs to, or null when there is no such record. */
export async function branchOf(q: Query, kind: string, id: string) {
  const [row] = await q<{ branchId: string | null }>('SELECT branch_of($1, $2) AS branch_id', [kind, id]);
  return row?.branchId ?? null;
}

/**
 * What the user may do at one event: what they hold at its place if they made it or manage every event there,
 * and what their registration or check-in duty allows. Null when there is no such event.
 */
export async function eventAccess(q: Query, actor: { id: string; access: Access }, eventId: string) {
  const [event] = await q<{ branchId: string; mine: boolean; duties: Permission[] }>(
    `SELECT branch_id, EXISTS (SELECT 1 FROM event_staff s WHERE s.event_id = e.id AND s.user_id = $2) AS mine,
       ARRAY(SELECT permission FROM event_duties d WHERE d.event_id = e.id AND d.user_id = $2) AS duties
     FROM events e WHERE id = $1`,
    [eventId, actor.id],
  );
  if (!event) return null;
  const manages = event.mine || actor.access.can('event.all', event.branchId);
  return {
    branchId: event.branchId,
    manages,
    may: new Set([...event.duties, ...(manages ? actor.access.at(event.branchId) : [])]),
  };
}

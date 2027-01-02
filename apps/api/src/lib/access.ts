import { CHURCH_WIDE, type LimitKind, LIMITS, type Permission } from '@church/api-contract';
import type { Query } from './db.js';
import { AppError } from './errors.js';

export interface Grant {
  permission: Permission;
  branchId: string;
  /** At most one limit: only that ministry's, life stage's or location's events (and that ministry or location). */
  ministryId?: string | null;
  lifeStageId?: string | null;
  locationId?: string | null;
  /** The limiting ministry's life stage: its events are the ministry's. */
  ministryStage?: string | null;
  /** false takes the permission away at that place and everything under it. */
  allow?: boolean;
}
/** Everything that decides what a user may do, for json_agg in a query. */
export const grantsOf = (userId: string) =>
  `COALESCE((SELECT json_agg(json_build_object('permission', g.permission, 'branchId', g.branch_id, 'allow', g.allow,
     'ministryId', g.ministry_id, 'lifeStageId', g.life_stage_id, 'locationId', g.location_id,
     'ministryStage', (SELECT life_stage_id FROM ministries WHERE id = g.ministry_id)))
   FROM user_grants g WHERE g.user_id = ${userId}), '[]')`;

/** An event, as far as limits go. */
export interface EventPlace {
  branchId: string;
  lifeStageId: string | null;
  locationId: string | null;
}
interface Limited {
  permission: Permission;
  places: Set<string>;
  ministryId: string | null;
  /** The life stage whose events it reaches: its own, or the ministry's. */
  stage: string | null;
  /** A ministry without a life stage: it reaches events without one. */
  noStage: boolean;
  locationId: string | null;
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
  private readonly limited: Limited[] = [];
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
    for (const g of grants) {
      const { permission, branchId } = g;
      if (g.allow === false || (CHURCH_WIDE.includes(permission) && branchId !== tree.church)) continue;
      const under = tree.under.get(branchId) ?? [];
      const kind = g.ministryId ? 'ministry' : g.lifeStageId ? 'lifeStage' : g.locationId ? 'location' : null;
      if (kind) {
        if ((LIMITS[kind] as readonly Permission[]).includes(permission))
          this.limited.push({
            permission,
            places: new Set(under),
            ministryId: g.ministryId ?? null,
            stage: g.lifeStageId ?? g.ministryStage ?? null,
            noStage: kind === 'ministry' && !g.ministryStage,
            locationId: g.locationId ?? null,
          });
        continue;
      }
      const places = this.everywhere.get(permission) ?? new Set<string>();
      for (const id of under) places.add(id);
      this.everywhere.set(permission, places);
    }
    // Taken away from this one person: it wins over every role, at that place and under it.
    for (const { permission, branchId } of grants.filter((g) => g.allow === false))
      for (const id of tree.under.get(branchId) ?? []) {
        this.everywhere.get(permission)?.delete(id);
        for (const l of this.limited) if (l.permission === permission) l.places.delete(id);
      }
    const under = place && tree.under.get(place);
    this.chosen = under ? new Set(under) : null;
    this.audience = tree.above.get(home) ?? [home];
    const near = place && this.places().has(place) ? [place] : [home, ...grants.map((g) => g.branchId)];
    this.around = [...new Set(near.flatMap((id) => tree.above.get(id) ?? []))];
    // Permissions for the whole church do not depend on the place that is chosen.
    for (const p of this.everywhere.keys())
      if (this.units(p).length || CHURCH_WIDE.includes(p)) this.permissions.add(p);
    // A limited one still opens the pages for it; which records it reaches is decided per record.
    for (const l of this.limited)
      if ([...l.places].some((id) => !this.chosen || this.chosen.has(id))) this.permissions.add(l.permission);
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
    return permissions.some(
      (p) => this.everywhere.has(p) || this.limited.some((l) => l.permission === p && l.places.size),
    );
  }

  /** What limited grants give at one event. */
  atEvent(event: EventPlace) {
    return new Set(
      this.limited
        .filter(
          (l) =>
            l.places.has(event.branchId) &&
            (l.locationId
              ? l.locationId === event.locationId
              : l.noStage
                ? !event.lifeStageId
                : !!l.stage && l.stage === event.lifeStageId),
        )
        .map((l) => l.permission),
    );
  }

  /** At the event's place, or through a limit that matches it. */
  canAtEvent(permission: Permission, event: EventPlace) {
    return this.can(permission, event.branchId) || this.atEvent(event).has(permission);
  }

  /** Limited grants of a permission, within the chosen place, for {@link limitedEvents} in a list of events. */
  eventLimits(permission: Permission) {
    return JSON.stringify(
      this.limited
        .filter((l) => l.permission === permission && (l.stage || l.locationId || l.noStage))
        .map((l) => ({
          places: [...l.places].filter((id) => !this.chosen || this.chosen.has(id)),
          stage: l.locationId ? null : l.stage,
          nostage: !l.locationId && l.noStage,
          location: l.locationId,
        })),
    );
  }

  /** For one ministry: at its place, or through a role limited to it or its life stage. */
  canMinistry(
    permission: Permission,
    ministry: { id: string; branchId: string; lifeStageId?: string | null },
  ) {
    return (
      this.can(permission, ministry.branchId) ||
      this.limited.some(
        (l) =>
          l.permission === permission &&
          l.places.has(ministry.branchId) &&
          (l.ministryId === ministry.id ||
            (!l.ministryId && !l.locationId && !!l.stage && l.stage === ministry.lifeStageId)),
      )
    );
  }

  /** Ministries reached only through a ministry limit, for `m.id = ANY($n)`. */
  limitedMinistries(permission: Permission) {
    return this.limited.filter((l) => l.permission === permission && l.ministryId).map((l) => l.ministryId!);
  }

  /** Ministries reached through a life-stage limit, for {@link limitedMinistriesByStage}. */
  ministryStageLimits(permission: Permission) {
    return JSON.stringify(
      this.limited
        .filter((l) => l.permission === permission && !l.ministryId && !l.locationId && !!l.stage)
        .map((l) => ({
          places: [...l.places].filter((id) => !this.chosen || this.chosen.has(id)),
          stage: l.stage,
        })),
    );
  }

  /**
   * Someone who may only create ministries through a life-stage limit: the life stage a new ministry takes.
   * Null when they may create any ministry there, undefined when they may not create one at all.
   */
  ministryLimitAt(permission: Permission, branchId: string) {
    if (this.can(permission, branchId)) return null;
    const l = this.limited.find(
      (x) =>
        x.permission === permission && x.places.has(branchId) && !x.ministryId && !x.locationId && !!x.stage,
    );
    return l && { lifeStageId: l.stage! };
  }

  /** For one location: at its place, or through a role limited to it. */
  canLocation(permission: Permission, location: { id: string; branchId: string }) {
    return (
      this.can(permission, location.branchId) ||
      this.limited.some(
        (l) => l.permission === permission && l.locationId === location.id && l.places.has(location.branchId),
      )
    );
  }

  /** Locations reached only through a limit, for `l.id = ANY($n)`. */
  limitedLocations(permission: Permission) {
    return this.limited.filter((l) => l.permission === permission && l.locationId).map((l) => l.locationId!);
  }

  /**
   * Someone who may only make events through a limit: what a new event of theirs at that place takes, so it stays theirs.
   * Null when they may make any event there, undefined when they may not make one at all.
   */
  eventLimitAt(permission: Permission, branchId: string) {
    if (this.can(permission, branchId)) return null;
    const l = this.limited.find(
      (x) => x.permission === permission && x.places.has(branchId) && (x.stage || x.locationId || x.noStage),
    );
    return l && { lifeStageId: l.locationId ? null : l.stage, locationId: l.locationId };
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
    return new Set(
      [...this.everywhere.values(), ...this.limited.map((l) => l.places)].flatMap((s) => [...s]),
    );
  }
}

/** For a list of events: one the user reaches through a limited grant. The parameter is {@link Access.eventLimits}. */
export const limitedEvents = (e: string, param: string) =>
  `EXISTS (SELECT 1 FROM jsonb_to_recordset(${param}::jsonb) x(places uuid[], stage uuid, nostage boolean, location uuid)
     WHERE ${e}.branch_id = ANY(x.places) AND CASE WHEN x.location IS NOT NULL THEN ${e}.location_id = x.location
       WHEN x.nostage THEN ${e}.life_stage_id IS NULL ELSE ${e}.life_stage_id = x.stage END)`;

/** For a list of ministries: one the user reaches through a life-stage-limited grant. The parameter is {@link Access.ministryStageLimits}. */
export const limitedMinistriesByStage = (m: string, param: string) =>
  `EXISTS (SELECT 1 FROM jsonb_to_recordset(${param}::jsonb) x(places uuid[], stage uuid)
     WHERE ${m}.branch_id = ANY(x.places) AND ${m}.life_stage_id = x.stage)`;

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
  const [event] = await q<EventPlace & { mine: boolean; duties: Permission[] }>(
    `SELECT branch_id, life_stage_id, location_id,
       EXISTS (SELECT 1 FROM event_staff s WHERE s.event_id = e.id AND s.user_id = $2) AS mine,
       ARRAY(SELECT permission FROM event_duties d WHERE d.event_id = e.id AND d.user_id = $2) AS duties
     FROM events e WHERE id = $1`,
    [eventId, actor.id],
  );
  if (!event) return null;
  const limited = actor.access.atEvent(event);
  const manages = event.mine || actor.access.can('event.all', event.branchId) || limited.has('event.all');
  return {
    branchId: event.branchId,
    manages,
    // A limited role counts at the events it matches: all of it with "every event", else what reading needs.
    may: new Set([
      ...event.duties,
      ...(manages ? [...actor.access.at(event.branchId), ...limited] : []),
      ...[...limited].filter((p) => p === 'event.read'),
    ]),
  };
}

/**
 * The columns for a limit, once it is checked: a ministry of that place or one under it, any life stage, or a location
 * of that place, one under it or one above it (a church hall the satellite uses).
 */
export async function limitColumns(
  q: Query,
  limit: { kind: LimitKind; id: string } | null | undefined,
  branchId: string,
): Promise<[string | null, string | null, string | null]> {
  if (!limit) return [null, null, null];
  const sql = {
    ministry: `SELECT 1 FROM ministries m JOIN branch_tree t ON t.descendant_id = m.branch_id WHERE m.id = $1 AND t.ancestor_id = $2`,
    lifeStage: `SELECT 1 FROM life_stages WHERE id = $1 AND $2::uuid IS NOT NULL`,
    location: `SELECT 1 FROM locations l JOIN branch_tree t ON (t.descendant_id = l.branch_id AND t.ancestor_id = $2)
                 OR (t.ancestor_id = l.branch_id AND t.descendant_id = $2) WHERE l.id = $1`,
  }[limit.kind];
  if (!(await q(sql, [limit.id, branchId])).length)
    throw new AppError('VALIDATION_FAILED', { title: 'Choose a limit from that place.' });
  return [
    limit.kind === 'ministry' ? limit.id : null,
    limit.kind === 'lifeStage' ? limit.id : null,
    limit.kind === 'location' ? limit.id : null,
  ];
}

/** What a limit is called, for lists: json with kind, id and name, or null. `r` has the three limit columns. */
export const limitJson = (r: string) =>
  `CASE WHEN ${r}.ministry_id IS NOT NULL THEN json_build_object('kind', 'ministry', 'id', ${r}.ministry_id, 'name', (SELECT name FROM ministries WHERE id = ${r}.ministry_id))
        WHEN ${r}.life_stage_id IS NOT NULL THEN json_build_object('kind', 'lifeStage', 'id', ${r}.life_stage_id, 'name', (SELECT name FROM life_stages WHERE id = ${r}.life_stage_id))
        WHEN ${r}.location_id IS NOT NULL THEN json_build_object('kind', 'location', 'id', ${r}.location_id, 'name', (SELECT name FROM locations WHERE id = ${r}.location_id)) END`;

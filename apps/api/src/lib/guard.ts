import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { type Permission, type RouteDef, schemas } from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
import { branchOf, eventAccess } from './access.js';
import { Db } from './db.js';
import { AppError } from './errors.js';
import { type AppRequest, ROUTE } from './route.js';
import { rateLimit } from './rate-limit.js';
import { safeEqual } from './crypto.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Denies by default: a handler without a contract entry is unreachable. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(Db) private readonly db: Db,
  ) {}

  async canActivate(host: ExecutionContext): Promise<boolean> {
    const route: RouteDef | undefined = Reflect.getMetadata(ROUTE, host.getHandler());
    if (!route) throw new AppError('NOT_FOUND');
    const req = host.switchToHttp().getRequest<AppRequest>();

    if (route.access === 'public') {
      // A whole congregation can share one Wi-Fi address, so these limits are per minute and generous.
      // Photos have their own limit, so a home page full of them never blocks signing up.
      if (route.path.endsWith('/banner')) rateLimit('banner', req.clientIp, 3000);
      else if (route.path !== '/public/settings')
        rateLimit(route.method, req.clientIp, route.method === 'GET' ? 300 : 120);
    } else await this.authorize(route, req);

    for (const [name, value] of Object.entries(req.params))
      if (/id$/i.test(name) && !UUID.test(String(value))) throw new AppError('NOT_FOUND');

    if (Object.values(req.query).some((v) => typeof v !== 'string')) throw new AppError('VALIDATION_FAILED');

    if (route.body) {
      const parsed = schemas[route.body].safeParse(req.body ?? {});
      if (!parsed.success)
        throw new AppError('VALIDATION_FAILED', {
          fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])),
        });
      req.body = parsed.data;
    }
    return true;
  }

  private async authorize(route: RouteDef, req: AppRequest) {
    const actor = await this.auth.authenticate(req.headers.cookie, req.headers['x-place']?.toString());
    if (!actor) throw new AppError('UNAUTHENTICATED');
    req.actor = actor;
    if (route.method !== 'GET' && !safeEqual(req.headers['x-csrf-token']?.toString() ?? '', actor.csrfToken))
      throw new AppError('CSRF_FAILED');
    if (route.access === 'session') return;
    const accepted = [route.access].flat() as Permission[];
    const id = String(req.params.id);
    if ((route.eventScoped || route.on) && !UUID.test(id)) throw new AppError('NOT_FOUND');
    if (route.eventScoped) {
      const event = await eventAccess(this.db.query, actor, id);
      if (accepted.some((p) => event?.may.has(p))) return;
      // An event of another satellite gives no hint that it exists.
      const elsewhere = !event || !accepted.some((p) => actor.access.can(p, event.branchId));
      throw new AppError(actor.access.holdsAny(accepted) && elsewhere ? 'NOT_FOUND' : 'FORBIDDEN');
    }
    if (route.on) {
      if (!actor.access.holdsAny(accepted)) throw new AppError('FORBIDDEN');
      const branchId = await branchOf(this.db.query, route.on, id);
      const lifeStageId =
        route.on === 'ministry' && branchId
          ? (
              await this.db.query<{ lifeStageId: string | null }>(
                'SELECT life_stage_id FROM ministries WHERE id = $1',
                [id],
              )
            )[0]?.lifeStageId
          : null;
      const held = branchId
        ? accepted.filter((p) =>
            route.on === 'location'
              ? actor.access.canLocation(p, { id, branchId })
              : route.on === 'ministry'
                ? actor.access.canMinistry(p, { id, branchId, lifeStageId })
                : actor.access.can(p, branchId),
          )
        : [];
      if (!held.length) throw new AppError('NOT_FOUND');
      // Looking after children reaches a person only while they are under 18.
      if (held.every((p) => p === 'attendee.minors')) {
        const [child] = await this.db.query(
          `SELECT 1 FROM attendees WHERE id = $1 AND birth_date > current_date - interval '18 years'`,
          [id],
        );
        if (!child) throw new AppError('NOT_FOUND');
      }
      return;
    }
    if (!accepted.some((p) => actor.permissions.has(p))) throw new AppError('FORBIDDEN');
  }
}

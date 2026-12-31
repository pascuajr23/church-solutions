import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { type RouteDef, schemas } from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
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
    const actor = await this.auth.authenticate(req.headers.cookie);
    if (!actor) throw new AppError('UNAUTHENTICATED');
    req.actor = actor;
    if (route.method !== 'GET' && !safeEqual(req.headers['x-csrf-token']?.toString() ?? '', actor.csrfToken))
      throw new AppError('CSRF_FAILED');
    if (route.access !== 'session') {
      const accepted = [route.access].flat();
      if (!accepted.some((p) => actor.permissions.has(p as never))) throw new AppError('FORBIDDEN');
    }
    if (route.eventScoped && !actor.permissions.has('event.all')) {
      const id = String(req.params.id);
      if (!UUID.test(id)) throw new AppError('NOT_FOUND');
      const assigned = await this.db.query('SELECT 1 FROM event_staff WHERE event_id = $1 AND user_id = $2', [
        id,
        actor.id,
      ]);
      if (!assigned.length) throw new AppError('FORBIDDEN');
    }
  }
}

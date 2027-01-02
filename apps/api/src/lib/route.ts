import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  SetMetadata,
} from '@nestjs/common';
import { type Permission, type RouteDef, type RouteName, routes } from '@church/api-contract';
import type { Request } from 'express';
import type { Access } from './access.js';

export interface Actor {
  id: string;
  email: string;
  fullName: string;
  attendeeId: string;
  /** Their own satellite. */
  homeBranchId: string;
  /** Held at the chosen place, or anywhere. Only a first check: which records they may touch comes from `access`. */
  permissions: Set<Permission>;
  access: Access;
  sessionHash: string;
  csrfToken: string;
  /** Holds the system role, whatever they are testing as. */
  isSystemAdmin: boolean;
  /** Testing the app as one role at one place: then only that role's permissions count. */
  viewingAs?: { role: string; place: string; limit: string | null };
}
export interface AppRequest extends Request {
  requestId: string;
  clientIp: string;
  actor?: Actor;
}
/** Who is acting. `actor` is set on every route that is not public. */
export interface Ctx {
  ip: string;
  actor: Actor;
}

export const ROUTE = 'route';
const VERBS = { GET: Get, POST: Post, PUT: Put, PATCH: Patch };

/** Binds a handler to its entry in the API contract: path, permission and body validation. */
export function Route(name: RouteName) {
  const route: RouteDef = routes[name];
  return applyDecorators(VERBS[route.method](route.path), HttpCode(200), SetMetadata(ROUTE, route));
}

export const Context = createParamDecorator((_: unknown, host: ExecutionContext): Ctx => {
  const req = host.switchToHttp().getRequest<AppRequest>();
  return { ip: req.clientIp, actor: req.actor! };
});

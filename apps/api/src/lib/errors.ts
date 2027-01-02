import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import { ERRORS, type ErrorCode, type Problem } from '@church/api-contract';
import type { Response } from 'express';
import type { RecentError } from '@church/api-contract';
import type { AppRequest } from './route.js';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly extra: Partial<Problem> = {},
  ) {
    super(code);
  }
}

/** Unique indexes are the last line of defence when two requests race. */
const CONSTRAINTS: Record<string, ErrorCode> = {
  one_registration: 'ALREADY_REGISTERED',
  one_check_in: 'DUPLICATE_CHECKIN',
  one_pending_request: 'REQUEST_PENDING',
  users_email_key: 'EMAIL_TAKEN',
  branches_code_key: 'CODE_TAKEN',
  roles_name_key: 'CODE_TAKEN',
  users_attendee_id_key: 'PERSON_HAS_ACCOUNT',
  one_volunteer_request: 'REQUEST_PENDING',
  one_location_name: 'LOCATION_EXISTS',
  one_glc_course: 'CONFLICT',
  no_branch_loop: 'BRANCH_LOOP',
  one_dgroup: 'ALREADY_IN_DGROUP',
  one_ministry_name: 'MINISTRY_EXISTS',
  one_life_stage_name: 'LIFE_STAGE_EXISTS',
  one_ministry_role: 'ROLE_TAKEN',
  one_team_name: 'CONFLICT',
  one_open_kid_checkin: 'ALREADY_DROPPED_OFF',
  one_swap_offer: 'CONFLICT',
  volunteer_needs_dgroup: 'NOT_IN_DGROUP',
};

function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof HttpException)
    return new AppError(e.getStatus() === 404 ? 'NOT_FOUND' : 'VALIDATION_FAILED');
  const status = (e as { status?: number })?.status; // body-parser: malformed or oversized JSON
  if (status && status >= 400 && status < 500) return new AppError('VALIDATION_FAILED');
  const constraint = (e as { constraint?: string })?.constraint;
  return new AppError((constraint && CONSTRAINTS[constraint]) || 'INTERNAL');
}

/** shortcut: kept in memory, so a restart empties it; move to a table if errors must outlive restarts. */
export const recentErrors: RecentError[] = [];
export function keepError(e: RecentError) {
  recentErrors.unshift(e);
  recentErrors.length = Math.min(recentErrors.length, 100);
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<AppRequest>();
    const res = host.switchToHttp().getResponse<Response>();
    const { code, extra } = toAppError(e);
    const [status, title] = ERRORS[code];
    if (code === 'INTERNAL') {
      // Database errors can quote row values, so only the stack's code locations are logged.
      const at =
        e instanceof Error
          ? e.stack
              ?.split('\n')
              .filter((l) => /^\s+at /.test(l))
              .slice(0, 6)
          : [];
      const pgCode = (e as { code?: string })?.code;
      keepError({
        at: new Date().toISOString(),
        where: 'server',
        what: [(e as Error)?.name, pgCode && `database ${pgCode}`, at?.[0]?.trim()]
          .filter(Boolean)
          .join(' · '),
        page: `${req.method} ${req.route?.path ?? req.path}`,
        requestId: req.requestId ?? null,
        user: null,
      });
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'unhandled',
          requestId: req.requestId,
          name: (e as Error)?.name,
          pgCode,
          at,
        }),
      );
    }
    const problem: Problem = { type: 'about:blank', title, status, code, requestId: req.requestId, ...extra };
    res.status(status).type('application/problem+json').send(JSON.stringify(problem));
  }
}

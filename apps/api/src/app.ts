import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Response } from 'express';
import { AnalyticsController } from './analytics/analytics.controller.js';
import { AnalyticsService } from './analytics/analytics.service.js';
import { AdminController } from './admin/admin.controller.js';
import { SettingsService } from './admin/settings.service.js';
import { UsersService } from './admin/users.service.js';
import { AttendanceController } from './attendance/attendance.controller.js';
import { AttendanceService } from './attendance/attendance.service.js';
import { AttendeesController } from './attendees/attendees.controller.js';
import { AttendeesService } from './attendees/attendees.service.js';
import { ImportService } from './attendees/import.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { BackupsController } from './backups/backups.controller.js';
import { DgroupsController } from './dgroups/dgroups.controller.js';
import { DgroupsService } from './dgroups/dgroups.service.js';
import { EventsController } from './events/events.controller.js';
import { EventsService } from './events/events.service.js';
import { RegistrationsService } from './events/registrations.service.js';
import { GlcController } from './glc/glc.controller.js';
import { GlcService } from './glc/glc.service.js';
import { CONFIG, type Config } from './lib/config.js';
import { Db } from './lib/db.js';
import { ProblemFilter } from './lib/errors.js';
import { AccessGuard } from './lib/guard.js';
import { clientIp } from './lib/rate-limit.js';
import type { AppRequest } from './lib/route.js';
import { MinistriesController } from './ministries/ministries.controller.js';
import { MinistriesService } from './ministries/ministries.service.js';
import { NxtgenController } from './nxtgen/nxtgen.controller.js';
import { NxtgenService } from './nxtgen/nxtgen.service.js';
import { StationsController } from './stations/stations.controller.js';
import { StationsService } from './stations/stations.service.js';
import { CareController } from './care/care.controller.js';
import { CareService } from './care/care.service.js';
import { FirstTimersService } from './care/first-timers.service.js';
import { MessagesService } from './care/messages.service.js';
import { PastoralController } from './care/pastoral.controller.js';
import { PastoralService } from './care/pastoral.service.js';
import { logEmailsWith } from './lib/message-log.js';
import { JoinsController } from './joins/joins.controller.js';
import { JoinsService } from './joins/joins.service.js';
import { PortalController } from './portal/portal.controller.js';
import { PortalService } from './portal/portal.service.js';
import { LifeStagesController } from './lifestages/lifestages.controller.js';
import { LifeStagesService } from './lifestages/lifestages.service.js';
import { RoomsController } from './rooms/rooms.controller.js';
import { RoomsService } from './rooms/rooms.service.js';
import { PublicController } from './public/public.controller.js';
import { PublicService } from './public/public.service.js';
import { ReportsController } from './reports/reports.controller.js';
import { ReportsService } from './reports/reports.service.js';
import { VolunteersController } from './volunteers/volunteers.controller.js';
import { VolunteersService } from './volunteers/volunteers.service.js';

@Module({})
class AppModule {
  static with(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AuthController,
        AdminController,
        AttendeesController,
        EventsController,
        VolunteersController,
        DgroupsController,
        MinistriesController,
        GlcController,
        BackupsController,
        AttendanceController,
        ReportsController,
        PublicController,
        CareController,
        PastoralController,
        JoinsController,
        PortalController,
        NxtgenController,
        StationsController,
        RoomsController,
        LifeStagesController,
        AnalyticsController,
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        {
          provide: Db,
          useFactory: () => {
            const db = new Db(config.databaseUrl);
            logEmailsWith(db.query);
            return db;
          },
        },
        AuthService,
        UsersService,
        SettingsService,
        AttendeesService,
        EventsService,
        RegistrationsService,
        VolunteersService,
        MinistriesService,
        DgroupsService,
        ImportService,
        GlcService,
        AttendanceService,
        ReportsService,
        PublicService,
        CareService,
        FirstTimersService,
        MessagesService,
        PastoralService,
        JoinsService,
        PortalService,
        NxtgenService,
        StationsService,
        RoomsService,
        LifeStagesService,
        AnalyticsService,
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
    };
  }
}

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

function requestLog(secureCookies: boolean) {
  const headers = secureCookies
    ? { ...SECURITY_HEADERS, 'Strict-Transport-Security': 'max-age=15552000' }
    : SECURITY_HEADERS;
  return (req: AppRequest, res: Response, next: NextFunction) => {
    const started = performance.now();
    req.requestId = randomUUID();
    req.clientIp = clientIp(req);
    res.set(headers);
    if (req.path.startsWith('/api')) {
      res.set('Cache-Control', 'no-store');
      // The query string is left out: it can hold names typed into a search box.
      res.on('finish', () =>
        console.log(
          JSON.stringify({
            level: 'info',
            event: 'request',
            requestId: req.requestId,
            method: req.method,
            path: req.path,
            status: res.statusCode,
            ms: Math.round(performance.now() - started),
          }),
        ),
      );
    }
    next();
  };
}

export async function createApp(config: Config): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config), {
    logger: ['error', 'warn'],
  });
  app.disable('x-powered-by');
  app.use(requestLog(config.secureCookies));
  const db = app.get(Db);
  app.use('/health/ready', (_: unknown, res: Response) =>
    db.query('SELECT 1').then(
      () => res.json({ status: 'ok' }),
      () => res.status(503).json({ status: 'database unavailable' }),
    ),
  );
  app.use('/health', (_: unknown, res: Response) => res.json({ status: 'ok' }));
  if (config.webDir) {
    const webDir = config.webDir;
    app.use(
      '/assets',
      express.static(join(webDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }),
    );
    app.use(express.static(webDir, { index: false }));
    app.use((req: AppRequest, res: Response, next: NextFunction) =>
      (req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api')
        ? res.set('Cache-Control', 'no-cache').sendFile(join(webDir, 'index.html'))
        : next(),
    );
  }
  // Everything else keeps the small default limit. Nest skips its own parser when it finds one by name, so this is wrapped.
  const photo = express.json({ limit: '1500kb' });
  app.use('/api/v1/events/:id/banner', (req: AppRequest, res: Response, next: NextFunction) =>
    photo(req, res, next),
  );
  app.use('/api/v1/life-stages/:id/logo', (req: AppRequest, res: Response, next: NextFunction) =>
    photo(req, res, next),
  );
  app.use('/api/v1/events/:id/reminders', (req: AppRequest, res: Response, next: NextFunction) =>
    photo(req, res, next),
  );
  app.use('/api/v1/report-templates', (req: AppRequest, res: Response, next: NextFunction) =>
    photo(req, res, next),
  );
  app.use('/api/v1/attendee-import', (req: AppRequest, res: Response, next: NextFunction) =>
    photo(req, res, next),
  );
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  return app;
}

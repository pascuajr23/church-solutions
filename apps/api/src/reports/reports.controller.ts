import { Controller, Inject, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AppError } from '../lib/errors.js';
import { Context, type Ctx, Route } from '../lib/route.js';
import { ReportsService } from './reports.service.js';

function sendCsv(res: Response, file: { filename: string; content: string }) {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
  });
  return file.content;
}

/** A session in the query: only a real ID reaches the database. */
function uuidOrNothing(value?: unknown) {
  const text = value?.toString();
  if (!text) return undefined;
  if (!/^[0-9a-f-]{36}$/i.test(text)) throw new AppError('VALIDATION_FAILED');
  return text;
}

@Controller()
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Route('dashboard')
  dashboard(@Param('id') id: string) {
    return this.reports.dashboard(id);
  }

  @Route('reportDates')
  dates(@Param('id') id: string) {
    return this.reports.reportDates(id);
  }

  @Route('reportSummary')
  summary(@Param('id') id: string, @Query('session') session?: string) {
    return this.reports.summary(id, session?.toString() || undefined);
  }

  @Route('attendanceCsv')
  async csv(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('session') session?: string,
  ) {
    const file = await this.reports.csv(id, uuidOrNothing(session));
    await this.reports.recordExport(ctx, id);
    return sendCsv(res, file);
  }

  @Route('volunteersCsv')
  async volunteers(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('week') week?: string,
    @Query('session') session?: string,
  ) {
    const file = await this.reports.volunteersCsv(id, week?.toString(), uuidOrNothing(session));
    await this.reports.recordExport(ctx, id);
    return sendCsv(res, file);
  }

  @Route('listArchives')
  archives(@Param('id') id: string) {
    return this.reports.archives(id);
  }

  @Route('createArchive')
  createArchive(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.reports.archive(id, ctx);
  }

  @Route('downloadArchive')
  async download(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('archiveId') archiveId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.reports.download(id, archiveId);
    await this.reports.recordExport(ctx, id);
    return sendCsv(res, file);
  }
}

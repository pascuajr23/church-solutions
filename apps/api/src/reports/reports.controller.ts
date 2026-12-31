import { Controller, Inject, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Context, type Ctx, Route } from '../lib/route.js';
import { ReportsService } from './reports.service.js';

function sendCsv(res: Response, file: { filename: string; content: string }) {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
  });
  return file.content;
}

@Controller()
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Route('dashboard')
  dashboard(@Param('id') id: string) {
    return this.reports.dashboard(id);
  }

  @Route('attendanceCsv')
  async csv(@Context() ctx: Ctx, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.reports.csv(id);
    await this.reports.recordExport(ctx, id);
    return sendCsv(res, file);
  }

  @Route('volunteersCsv')
  async volunteers(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('week') week?: string,
  ) {
    const file = await this.reports.volunteersCsv(id, week?.toString());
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

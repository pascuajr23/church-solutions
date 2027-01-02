import { Body, Controller, Inject, Param, Query, StreamableFile } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { AnalyticsService } from './analytics.service.js';

@Controller()
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Route('analytics')
  get(@Context() ctx: Ctx, @Query('months') months?: string, @Query('lifeStage') lifeStage?: string) {
    return this.analytics.get(ctx, months, lifeStage);
  }

  @Route('satelliteReports')
  reports(@Context() ctx: Ctx) {
    return this.analytics.reports(ctx);
  }

  @Route('satelliteReportPdf')
  async pdf(@Context() ctx: Ctx, @Param('id') id: string) {
    const file = await this.analytics.pdf(ctx, id);
    return new StreamableFile(file.content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Route('emailSatelliteReport')
  email(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.analytics.email(ctx, id);
  }

  @Route('weeklySatelliteReport')
  weekly(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'weeklyReport'>) {
    return this.analytics.setWeekly(ctx, id, body.on);
  }
}

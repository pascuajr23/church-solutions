import { Controller, Inject, Query } from '@nestjs/common';
import { Context, type Ctx, Route } from '../lib/route.js';
import { AnalyticsService } from './analytics.service.js';

@Controller()
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Route('analytics')
  get(@Context() ctx: Ctx, @Query('months') months?: string, @Query('lifeStage') lifeStage?: string) {
    return this.analytics.get(ctx, months, lifeStage);
  }
}

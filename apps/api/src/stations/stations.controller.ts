import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { StationsService } from './stations.service.js';

@Controller()
export class StationsController {
  constructor(@Inject(StationsService) private readonly stations: StationsService) {}

  @Route('stationHeartbeat')
  heartbeat(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'stationHeartbeat'>) {
    return this.stations.heartbeat(ctx, id, body);
  }

  @Route('listStations')
  list(@Context() ctx: Ctx) {
    return this.stations.list(ctx);
  }

  @Route('messageLog')
  messages(@Query('channel') channel?: string, @Query('before') before?: string) {
    return this.stations.messages(channel, before);
  }

  @Route('listSyncConflicts')
  conflicts(@Context() ctx: Ctx, @Query('all') all?: string) {
    return this.stations.conflicts(ctx, all === '1');
  }

  @Route('reviewSyncConflict')
  review(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.stations.review(ctx, id);
  }

  @Route('systemStatus')
  status(@Context() ctx: Ctx) {
    return this.stations.status(ctx);
  }
}

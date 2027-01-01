import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { CareService } from './care.service.js';

@Controller()
export class CareController {
  constructor(@Inject(CareService) private readonly care: CareService) {}

  @Route('myCareRequests')
  mine(@Context() ctx: Ctx) {
    return this.care.mine(ctx);
  }

  @Route('sendCareRequest')
  send(@Context() ctx: Ctx, @Body() body: Parsed<'myCare'>) {
    return this.care.send(ctx, body);
  }

  @Route('careRequests')
  list(@Context() ctx: Ctx, @Query('done') done?: string) {
    return this.care.list(ctx, done);
  }

  @Route('logCareRequest')
  log(@Context() ctx: Ctx, @Body() body: Parsed<'logCare'>) {
    return this.care.log(ctx, body);
  }

  @Route('updateCareRequest')
  update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'updateCare'>) {
    return this.care.update(ctx, id, body);
  }
}

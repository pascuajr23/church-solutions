import { Body, Controller, Inject, Param } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { JoinsService } from './joins.service.js';

@Controller()
export class JoinsController {
  constructor(@Inject(JoinsService) private readonly joins: JoinsService) {}

  @Route('joinMinistry')
  joinMinistry(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'joinMinistry'>) {
    return this.joins.joinMinistry(ctx, id, body);
  }

  @Route('ministryDirectory')
  directory(@Context() ctx: Ctx) {
    return this.joins.directory(ctx);
  }

  @Route('myJoinRequests')
  mine(@Context() ctx: Ctx) {
    return this.joins.mine(ctx);
  }

  @Route('cancelJoinRequest')
  cancel(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.joins.cancel(ctx, id);
  }

  @Route('joinRequests')
  toAnswer(@Context() ctx: Ctx) {
    return this.joins.toAnswer(ctx);
  }

  @Route('decideJoinRequest')
  decide(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'decideJoin'>) {
    return this.joins.decide(ctx, id, body.approve);
  }
}

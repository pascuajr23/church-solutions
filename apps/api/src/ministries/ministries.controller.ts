import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { MinistriesService } from './ministries.service.js';

@Controller()
export class MinistriesController {
  constructor(@Inject(MinistriesService) private readonly ministries: MinistriesService) {}

  @Route('listMinistries')
  list(@Context() ctx: Ctx) {
    return this.ministries.list(ctx);
  }

  @Route('createMinistry')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'saveMinistry'>) {
    return this.ministries.save(ctx, null, body);
  }

  @Route('getMinistry')
  get(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.ministries.get(ctx, id);
  }

  @Route('updateMinistry')
  update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveMinistry'>) {
    return this.ministries.save(ctx, id, body);
  }

  @Route('deleteMinistry')
  async delete(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.ministries.delete(ctx, id);
    return {};
  }

  @Route('setMinistryMember')
  async setMember(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'ministryMember'>) {
    await this.ministries.setMember(ctx, id, body);
    return {};
  }

  @Route('removeMinistryMember')
  async removeMember(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'removeMinistryMember'>,
  ) {
    await this.ministries.removeMember(ctx, id, body.attendeeId);
    return {};
  }

  @Route('ministrySchedule')
  schedule(@Context() ctx: Ctx, @Param('id') id: string, @Query('month') month?: string) {
    return this.ministries.schedule(ctx, id, month?.toString());
  }

  @Route('assignMinistryVolunteer')
  async assign(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'assignVolunteer'>) {
    await this.ministries.assign(ctx, id, body);
    return {};
  }

  @Route('removeMinistryVolunteer')
  async unassign(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'removeVolunteer'>) {
    await this.ministries.unassign(ctx, id, body);
    return {};
  }

  @Route('decideMinistryRequest')
  async decide(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() body: Parsed<'decision'>,
  ) {
    await this.ministries.decide(ctx, id, requestId, body.approve);
    return {};
  }
}

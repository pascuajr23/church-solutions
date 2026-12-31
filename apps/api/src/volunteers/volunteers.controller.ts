import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { VolunteersService } from './volunteers.service.js';

@Controller()
export class VolunteersController {
  constructor(@Inject(VolunteersService) private readonly volunteers: VolunteersService) {}

  @Route('listVolunteers')
  list(@Param('id') id: string) {
    return this.volunteers.list(id);
  }

  @Route('assignVolunteer')
  async assign(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'assignVolunteer'>) {
    await this.volunteers.assign(ctx, id, body);
    return {};
  }

  @Route('removeVolunteer')
  async remove(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'removeVolunteer'>) {
    await this.volunteers.remove(ctx, id, body);
    return {};
  }

  @Route('getVolunteerNeeds')
  needs(@Param('id') id: string) {
    return this.volunteers.needs(id);
  }

  @Route('setVolunteerNeeds')
  async setNeeds(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'volunteerNeeds'>) {
    await this.volunteers.setNeeds(ctx, id, body.needs);
    return {};
  }

  @Route('listVolunteerRequests')
  requests(@Param('id') id: string) {
    return this.volunteers.requests(id);
  }

  @Route('decideVolunteerRequest')
  async decide(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() body: Parsed<'decision'>,
  ) {
    await this.volunteers.decide(ctx, id, requestId, body.approve);
    return {};
  }

  @Route('myVolunteering')
  mine(@Context() ctx: Ctx, @Query('elsewhere') elsewhere?: string) {
    return this.volunteers.mine(ctx, elsewhere);
  }

  @Route('takeSlot')
  take(@Context() ctx: Ctx, @Body() body: Parsed<'takeSlot'>) {
    return this.volunteers.take(ctx, body);
  }

  @Route('setAvailability')
  async setAvailability(@Context() ctx: Ctx, @Body() body: Parsed<'availability'>) {
    await this.volunteers.setAvailability(ctx, body);
    return {};
  }

  @Route('readNotices')
  async read(@Context() ctx: Ctx, @Body() body: Parsed<'readNotices'>) {
    await this.volunteers.read(ctx, body.ids);
    return {};
  }

  @Route('requestVolunteerChange')
  requestChange(@Context() ctx: Ctx, @Body() body: Parsed<'volunteerChange'>) {
    return this.volunteers.requestChange(ctx, body);
  }
}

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

  @Route('listTeams')
  teams(@Param('id') id: string) {
    return this.volunteers.teams(id);
  }

  @Route('createTeam')
  createTeam(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveTeam'>) {
    return this.volunteers.saveTeam(ctx, id, null, body);
  }

  @Route('updateTeam')
  updateTeam(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Body() body: Parsed<'saveTeam'>,
  ) {
    return this.volunteers.saveTeam(ctx, id, teamId, body);
  }

  @Route('deleteTeam')
  async deleteTeam(@Context() ctx: Ctx, @Param('id') id: string, @Param('teamId') teamId: string) {
    await this.volunteers.deleteTeam(ctx, id, teamId);
    return {};
  }

  @Route('applyTeam')
  applyTeam(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('teamId') teamId: string,
    @Body() body: Parsed<'applyTeam'>,
  ) {
    return this.volunteers.applyTeam(ctx, id, teamId, body);
  }

  @Route('buildRotation')
  rotation(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'buildRotation'>) {
    return this.volunteers.buildRotation(ctx, id, body);
  }

  @Route('answerServing')
  async answer(
    @Context() ctx: Ctx,
    @Param('sessionId') sessionId: string,
    @Body() body: Parsed<'answerServing'>,
  ) {
    await this.volunteers.answer(ctx, sessionId, body.accept);
    return {};
  }

  @Route('swapCandidates')
  swapCandidates(@Context() ctx: Ctx, @Param('sessionId') sessionId: string) {
    return this.volunteers.swapCandidates(ctx, sessionId);
  }

  @Route('offerSwap')
  async offerSwap(
    @Context() ctx: Ctx,
    @Param('sessionId') sessionId: string,
    @Body() body: Parsed<'offerSwap'>,
  ) {
    await this.volunteers.offerSwap(ctx, sessionId, body);
    return {};
  }

  @Route('mySwaps')
  swaps(@Context() ctx: Ctx) {
    return this.volunteers.swaps(ctx);
  }

  @Route('answerSwap')
  async answerSwap(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'answerServing'>) {
    await this.volunteers.answerSwap(ctx, id, body.accept);
    return {};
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

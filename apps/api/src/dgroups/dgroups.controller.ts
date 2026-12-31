import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { DgroupsService } from './dgroups.service.js';

@Controller()
export class DgroupsController {
  constructor(@Inject(DgroupsService) private readonly dgroups: DgroupsService) {}

  @Route('listDgroups')
  list(@Context() ctx: Ctx) {
    return this.dgroups.list(ctx);
  }

  @Route('listOpenDgroups')
  directory(@Context() ctx: Ctx) {
    return this.dgroups.directory(ctx);
  }

  @Route('joinDgroup')
  async join(@Context() ctx: Ctx, @Body() body: Parsed<'joinDgroup'>) {
    await this.dgroups.join(ctx, body.dgroupId);
    return {};
  }

  @Route('createDgroup')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'saveDgroup'>) {
    return this.dgroups.create(ctx, body);
  }

  @Route('getDgroup')
  get(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.dgroups.get(ctx, id);
  }

  @Route('updateDgroup')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveDgroup'>) {
    await this.dgroups.update(ctx, id, body);
    return {};
  }

  @Route('deleteDgroup')
  async delete(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.dgroups.delete(ctx, id);
    return {};
  }

  @Route('addDgroupMember')
  async add(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'addDgroupMember'>) {
    await this.dgroups.addMember(ctx, id, body);
    return {};
  }

  @Route('removeDgroupMember')
  async remove(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'removeDgroupMember'>) {
    await this.dgroups.removeMember(ctx, id, body.attendeeId);
    return {};
  }

  @Route('dgroupMeetings')
  meetings(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.dgroups.meetings(ctx, id);
  }

  @Route('logDgroupMeeting')
  logMeeting(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'dgroupMeeting'>) {
    return this.dgroups.saveMeeting(ctx, id, null, body);
  }

  @Route('updateDgroupMeeting')
  updateMeeting(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('meetingId') meetingId: string,
    @Body() body: Parsed<'dgroupMeeting'>,
  ) {
    return this.dgroups.saveMeeting(ctx, id, meetingId, body);
  }

  @Route('deleteDgroupMeeting')
  async deleteMeeting(@Context() ctx: Ctx, @Param('id') id: string, @Param('meetingId') meetingId: string) {
    await this.dgroups.deleteMeeting(ctx, id, meetingId);
    return {};
  }

  @Route('dgroupActivity')
  activity(
    @Context() ctx: Ctx,
    @Query('q') q?: string,
    @Query('show') show?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.dgroups.activity(ctx, q, show, cursor);
  }

  @Route('dgroupOverview')
  overview(@Context() ctx: Ctx) {
    return this.dgroups.overview(ctx);
  }
}

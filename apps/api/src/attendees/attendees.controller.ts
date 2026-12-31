import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { AttendeesService } from './attendees.service.js';

@Controller()
export class AttendeesController {
  constructor(@Inject(AttendeesService) private readonly attendees: AttendeesService) {}

  @Route('listAttendees')
  list(
    @Context() ctx: Ctx,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('show') show?: string,
  ) {
    return this.attendees.list(ctx, q?.toString(), cursor?.toString(), show?.toString());
  }

  @Route('lookupAttendees')
  lookup(@Context() ctx: Ctx, @Query('q') q?: string, @Query('elsewhere') elsewhere?: string) {
    return this.attendees.lookup(ctx, q?.toString(), elsewhere === '1');
  }

  @Route('createAttendee')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'createAttendee'>) {
    return this.attendees.create(ctx, body);
  }

  @Route('getAttendee')
  get(@Param('id') id: string) {
    return this.attendees.get(id);
  }

  @Route('updateAttendee')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'updateAttendee'>) {
    await this.attendees.update(ctx, id, body);
    return {};
  }

  @Route('rotateQr')
  rotate(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.attendees.rotateQr(ctx, id);
  }

  @Route('showCard')
  card(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.attendees.showCard(ctx, id);
  }

  @Route('eraseAttendee')
  async erase(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eraseAttendee'>) {
    await this.attendees.erase(ctx, id, body);
    return {};
  }

  @Route('mergeAttendee')
  async merge(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'mergeAttendee'>) {
    await this.attendees.merge(ctx, id, body.duplicateId);
    return {};
  }

  @Route('verifyGuardian')
  async verify(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.attendees.verifyGuardian(ctx, id);
    return {};
  }
}

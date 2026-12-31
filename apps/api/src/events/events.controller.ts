import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { EventsService } from './events.service.js';
import { RegistrationsService } from './registrations.service.js';

@Controller()
export class EventsController {
  constructor(
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(RegistrationsService) private readonly registrations: RegistrationsService,
  ) {}

  @Route('listEvents')
  list(@Context() ctx: Ctx, @Query('when') when?: string) {
    return this.events.list(ctx, when);
  }

  @Route('createEvent')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'saveEvent'>) {
    return this.events.create(ctx, body);
  }

  @Route('getEvent')
  get(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.events.get(ctx, id);
  }

  @Route('updateEvent')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveEvent'>) {
    await this.events.update(ctx, id, body);
    return {};
  }

  @Route('createRecurringEvent')
  createRecurring(@Context() ctx: Ctx, @Body() body: Parsed<'saveRecurringEvent'>) {
    return this.events.createRecurring(ctx, body);
  }

  @Route('updateRecurringEvent')
  async updateRecurring(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'saveRecurringEvent'>,
  ) {
    await this.events.updateRecurring(ctx, id, body);
    return {};
  }

  @Route('eventAction')
  async act(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eventAction'>) {
    await this.events.act(ctx, id, body.action);
    return {};
  }

  @Route('getEventStaff')
  staff(@Param('id') id: string) {
    return this.events.staff(id);
  }

  @Route('setEventStaff')
  async setStaff(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eventStaff'>) {
    await this.events.setStaff(ctx, id, body.userIds);
    return {};
  }

  @Route('listRegistrations')
  listRegistrations(@Param('id') id: string, @Query() filter: Record<string, string>) {
    return this.registrations.list(id, filter);
  }

  @Route('createRegistration')
  register(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'register'>) {
    return this.registrations.register(ctx, id, body);
  }

  @Route('cancelRegistration')
  async cancel(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('registrationId') registrationId: string,
  ) {
    await this.registrations.cancel(ctx, id, registrationId);
    return {};
  }
}

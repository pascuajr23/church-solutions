import { Body, Controller, Inject, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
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

  @Route('listReportTemplates')
  templates(@Context() ctx: Ctx) {
    return this.events.reportTemplates(ctx);
  }

  @Route('reportTemplateFile')
  templateFile(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.events.reportTemplateFile(ctx, id);
  }

  @Route('uploadReportTemplate')
  uploadTemplate(@Context() ctx: Ctx, @Body() body: Parsed<'uploadReportTemplate'>) {
    return this.events.uploadReportTemplate(ctx, body);
  }

  @Route('deleteReportTemplate')
  async deleteTemplate(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.events.deleteReportTemplate(ctx, id);
    return {};
  }

  @Route('proposeDgroupEvent')
  propose(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'dgroupEvent'>) {
    return this.events.proposeDgroupEvent(ctx, id, body);
  }

  @Route('approvals')
  approvals(@Context() ctx: Ctx) {
    return this.events.approvals(ctx);
  }

  @Route('decideEvent')
  async decide(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'decideEvent'>) {
    await this.events.decideEvent(ctx, id, body);
    return {};
  }

  @Route('eventTemplates')
  eventTemplates(@Context() ctx: Ctx) {
    return this.events.templates(ctx);
  }

  @Route('setEventTemplate')
  async setTemplate(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eventTemplate'>) {
    await this.events.setTemplate(ctx, id, body.template);
    return {};
  }

  @Route('listEvents')
  list(@Context() ctx: Ctx, @Query() filter: Record<string, string>) {
    return this.events.list(ctx, filter);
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

  @Route('changeServiceDate')
  async changeDate(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'changeServiceDate'>) {
    await this.events.changeDate(ctx, id, body);
    return {};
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

  @Route('myRegistrations')
  myRegistrations(@Context() ctx: Ctx, @Query('elsewhere') elsewhere?: string, @Query('code') code?: string) {
    return this.registrations.mine(ctx, elsewhere, code);
  }

  @Route('registerMine')
  async registerMine(@Context() ctx: Ctx, @Body() body: Parsed<'registerMine'>) {
    await this.registrations.registerMine(ctx, body);
    return {};
  }

  @Route('cancelMine')
  async cancelMine(@Context() ctx: Ctx, @Body() body: Parsed<'cancelMine'>) {
    await this.registrations.cancelMine(ctx, body);
    return {};
  }

  @Route('eventCalendar')
  calendar(
    @Context() ctx: Ctx,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('lifeStage') lifeStage?: string,
  ) {
    return this.events.calendar(ctx, from, to, lifeStage);
  }

  @Route('setEventBanner')
  async setBanner(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'banner'>) {
    await this.events.setBanner(ctx, id, body.image);
    return {};
  }

  @Route('publicBanner')
  async banner(@Param('code') code: string, @Res({ passthrough: true }) res: Response) {
    const { image, type } = await this.events.banner(code);
    // The address changes with every new photo.
    res.set('Cache-Control', 'public, max-age=86400');
    return new StreamableFile(image, { type });
  }

  @Route('eventReminders')
  reminders(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.events.reminders(ctx, id);
  }

  @Route('addEventReminder')
  addReminder(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'reminder'>) {
    return this.events.addReminder(ctx, id, body);
  }

  @Route('deleteEventReminder')
  async deleteReminder(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('reminderId') reminderId: string,
  ) {
    await this.events.deleteReminder(ctx, id, reminderId);
    return {};
  }

  @Route('eventReminderPhoto')
  async reminderPhoto(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('reminderId') reminderId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { image, type } = await this.events.reminderPhoto(ctx, id, reminderId);
    // Only for the people going, so never kept by shared caches.
    res.set('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(image, { type });
  }

  @Route('publicGuide')
  publicGuide(@Param('code') code: string) {
    return this.events.publicGuide(code);
  }

  @Route('publicGuidePhoto')
  async publicGuidePhoto(
    @Param('code') code: string,
    @Param('reminderId') reminderId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { image, type } = await this.events.publicGuidePhoto(code, reminderId);
    res.set('Cache-Control', 'public, max-age=3600');
    return new StreamableFile(image, { type });
  }

  @Route('eventAction')
  async act(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eventAction'>) {
    await this.events.act(ctx, id, body.action);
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

  @Route('updateRegistration')
  async updateRegistration(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('registrationId') registrationId: string,
    @Body() body: Parsed<'registrationDetails'>,
  ) {
    await this.registrations.updateDetails(ctx, id, registrationId, body);
    return {};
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

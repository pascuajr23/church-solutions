import { Body, Controller, Inject, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { AttendeesService } from './attendees.service.js';
import { ImportService } from './import.service.js';

@Controller()
export class AttendeesController {
  constructor(
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
    @Inject(ImportService) private readonly importer: ImportService,
  ) {}

  @Route('peopleTemplate')
  async template(
    @Context() ctx: Ctx,
    @Query('branchId') branchId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendCsv(res, await this.importer.template(ctx, branchId?.toString()));
  }

  @Route('exportPeople')
  async exportPeople(
    @Context() ctx: Ctx,
    @Query('branchId') branchId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendCsv(res, await this.importer.export(ctx, branchId?.toString()));
  }

  private sendCsv(res: Response, file: { filename: string; content: string }) {
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
    });
    return file.content;
  }

  @Route('importPeople')
  importPeople(@Context() ctx: Ctx, @Body() body: Parsed<'importPeople'>) {
    return this.importer.import(ctx, body);
  }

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

  @Route('dataQuality')
  quality(@Context() ctx: Ctx) {
    return this.attendees.quality(ctx);
  }

  @Route('duplicatePairs')
  pairs(@Context() ctx: Ctx) {
    return this.attendees.duplicatePairs(ctx);
  }

  @Route('notDuplicates')
  async notDuplicates(@Context() ctx: Ctx, @Body() body: Parsed<'notDuplicates'>) {
    await this.attendees.notDuplicates(ctx, body.firstId, body.secondId);
    return {};
  }

  @Route('fillAttendee')
  async fill(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'fillAttendee'>) {
    await this.attendees.fill(ctx, id, body);
    return {};
  }

  @Route('updateAttendee')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'updateAttendee'>) {
    await this.attendees.update(ctx, id, body);
    return {};
  }

  @Route('setSex')
  async setSex(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'setSex'>) {
    await this.attendees.setSex(ctx, id, body.sex);
    return {};
  }

  @Route('setAttendeeStatus')
  async setStatus(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'setStatus'>) {
    await this.attendees.setStatus(ctx, id, body.status);
    return {};
  }

  @Route('setAttendeeBranch')
  async setBranch(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'setBranch'>) {
    await this.attendees.setBranch(ctx, id, body.branchId);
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

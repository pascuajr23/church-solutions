import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { GlcService } from './glc.service.js';

@Controller()
export class GlcController {
  constructor(@Inject(GlcService) private readonly glc: GlcService) {}

  @Route('recordGlc')
  async record(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'recordGlc'>) {
    await this.glc.recordFinished(ctx, id, body);
    return {};
  }

  @Route('listGlcCourses')
  courses() {
    return this.glc.courses();
  }

  @Route('createGlcCourse')
  createCourse(@Context() ctx: Ctx, @Body() body: Parsed<'saveGlcCourse'>) {
    return this.glc.saveCourse(ctx, null, body);
  }

  @Route('updateGlcCourse')
  updateCourse(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveGlcCourse'>) {
    return this.glc.saveCourse(ctx, id, body);
  }

  @Route('listGlcClasses')
  list(@Context() ctx: Ctx, @Query('when') when?: string) {
    return this.glc.list(ctx, when);
  }

  @Route('createGlcClass')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'saveGlcClass'>) {
    return this.glc.create(ctx, body);
  }

  @Route('getGlcClass')
  get(@Param('id') id: string) {
    return this.glc.get(id);
  }

  @Route('updateGlcClass')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveGlcClass'>) {
    await this.glc.update(ctx, id, body);
    return {};
  }

  @Route('setGlcClassStatus')
  async setStatus(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'glcClassStatus'>) {
    await this.glc.setStatus(ctx, id, body.status);
    return {};
  }

  @Route('enrollGlc')
  enroll(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'glcEnroll'>) {
    return this.glc.enroll(ctx, id, body);
  }

  @Route('updateGlcEnrollment')
  async updateEnrollment(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'glcEnrollment'>,
  ) {
    await this.glc.updateEnrollment(ctx, id, body);
    return {};
  }

  @Route('setGlcAttendance')
  async setAttendance(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'glcAttendance'>) {
    await this.glc.setAttendance(ctx, id, body);
    return {};
  }

  @Route('myGlc')
  mine(@Context() ctx: Ctx) {
    return this.glc.records(ctx.actor.attendeeId);
  }
}

import { Body, Controller, Headers, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { AttendanceService } from './attendance.service.js';

@Controller()
export class AttendanceController {
  constructor(@Inject(AttendanceService) private readonly attendance: AttendanceService) {}

  @Route('groupCheckInSessions')
  groupSessions(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.attendance.groupSessions(ctx, id);
  }

  @Route('groupCheckIn')
  groupCheckIn(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'groupCheckIn'>) {
    return this.attendance.groupCheckIn(ctx, id, body);
  }

  @Route('checkIn')
  checkIn(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'checkIn'>,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.attendance.checkIn(ctx, id, body, key);
  }

  @Route('checkInSearch')
  search(@Param('id') id: string, @Query('q') q?: string, @Query('session') sessionId?: string) {
    return this.attendance.search(id, q, sessionId);
  }

  @Route('requestCheckIn')
  request(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'checkInRequest'>) {
    return this.attendance.request(ctx, id, body);
  }

  @Route('listCheckInRequests')
  requests(@Param('id') id: string) {
    return this.attendance.requests(id);
  }

  @Route('decideCheckInRequest')
  async decide(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() body: Parsed<'decision'>,
  ) {
    await this.attendance.decide(ctx, id, requestId, body.approve);
    return {};
  }

  @Route('listAttendance')
  list(@Param('id') id: string) {
    return this.attendance.list(id);
  }

  @Route('voidAttendance')
  async void(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('attendanceId') attendanceId: string,
    @Body() body: Parsed<'reason'>,
  ) {
    await this.attendance.void(ctx, id, attendanceId, body.reason);
    return {};
  }
}

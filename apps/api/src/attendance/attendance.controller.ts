import { Body, Controller, Headers, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { StationsService } from '../stations/stations.service.js';
import { AttendanceService } from './attendance.service.js';

@Controller()
export class AttendanceController {
  constructor(
    @Inject(AttendanceService) private readonly attendance: AttendanceService,
    @Inject(StationsService) private readonly stations: StationsService,
  ) {}

  @Route('groupCheckInSessions')
  groupSessions(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.attendance.groupSessions(ctx, id);
  }

  @Route('groupCheckIn')
  groupCheckIn(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'groupCheckIn'>) {
    return this.attendance.groupCheckIn(ctx, id, body);
  }

  @Route('selfCheckInNew')
  selfNew(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'selfCheckInNew'>) {
    return this.attendance.selfNew(ctx, id, body);
  }

  @Route('checkOut')
  checkOut(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('attendeeId') attendeeId: string,
    @Body() body: Parsed<'checkOut'>,
  ) {
    return this.attendance.checkOut(ctx, id, attendeeId, body);
  }

  @Route('checkIn')
  checkIn(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'checkIn'>,
    @Headers('idempotency-key') key?: string,
  ) {
    if (!body.queuedAt) return this.attendance.checkIn(ctx, id, body, key);
    // Sent from the queue of an offline station: a refusal is kept for one review as well as answered.
    return this.attendance.checkIn(ctx, id, body, key).catch(async (e: unknown) => {
      await this.stations.conflict(ctx, id, body, e);
      throw e;
    });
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

  @Route('listHeadcounts')
  headcounts(@Param('id') id: string) {
    return this.attendance.headcounts(id);
  }

  @Route('saveHeadcount')
  async saveHeadcount(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Parsed<'headcount'>,
  ) {
    await this.attendance.saveHeadcount(ctx, id, sessionId, body);
    return {};
  }

  @Route('phoneCheckInCode')
  phoneCode(@Param('id') id: string) {
    return this.attendance.phoneLink(id);
  }

  @Route('phoneCheckIn')
  byPhone(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'phoneCheckIn'>) {
    return this.attendance.byPhone(ctx, id, body.code);
  }

  @Route('undoCheckIn')
  async undo(@Context() ctx: Ctx, @Param('id') id: string, @Param('attendanceId') attendanceId: string) {
    await this.attendance.undo(ctx, id, attendanceId);
    return {};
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

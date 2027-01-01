import { Body, Controller, Inject, Param } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { RoomsService } from './rooms.service.js';

@Controller()
export class RoomsController {
  constructor(@Inject(RoomsService) private readonly rooms: RoomsService) {}

  @Route('listRooms')
  list(@Context() ctx: Ctx) {
    return this.rooms.rooms(ctx);
  }

  @Route('myBookings')
  mine(@Context() ctx: Ctx) {
    return this.rooms.mine(ctx);
  }

  @Route('roomBookings')
  bookings(@Context() ctx: Ctx) {
    return this.rooms.list(ctx);
  }

  @Route('requestBooking')
  request(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'requestBooking'>) {
    return this.rooms.request(ctx, id, body);
  }

  @Route('cancelBooking')
  cancel(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.rooms.cancel(ctx, id);
  }

  @Route('decideBooking')
  decide(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'decision'>) {
    return this.rooms.decide(ctx, id, body.approve);
  }
}

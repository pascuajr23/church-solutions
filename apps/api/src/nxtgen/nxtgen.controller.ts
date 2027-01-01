import { Body, Controller, Inject, Param } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { NxtgenService } from './nxtgen.service.js';

@Controller()
export class NxtgenController {
  constructor(@Inject(NxtgenService) private readonly nxtgen: NxtgenService) {}

  @Route('setEventOptions')
  set(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'eventOptions'>) {
    return this.nxtgen.setOptions(ctx, id, body);
  }

  @Route('nxtgenRooms')
  rooms(@Param('id') id: string) {
    return this.nxtgen.rooms(id);
  }

  @Route('nxtgenLookup')
  lookup(@Body() body: Parsed<'nxtgenLookup'>) {
    return this.nxtgen.lookup(body.credential);
  }

  @Route('nxtgenDropOff')
  dropOff(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'nxtgenDropOff'>) {
    return this.nxtgen.dropOff(ctx, id, body);
  }

  @Route('nxtgenRelease')
  release(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'nxtgenRelease'>) {
    return this.nxtgen.release(ctx, id, body);
  }

  @Route('nxtgenPickers')
  pickers(@Param('id') id: string, @Param('childId') childId: string) {
    return this.nxtgen.pickers(id, childId);
  }

  @Route('nxtgenPickUp')
  pickUp(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'nxtgenPickUp'>) {
    return this.nxtgen.pickUp(ctx, id, body);
  }
}

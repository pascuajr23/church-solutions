import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { MessagesService } from './messages.service.js';
import { PastoralService } from './pastoral.service.js';

@Controller()
export class PastoralController {
  constructor(
    @Inject(PastoralService) private readonly pastoral: PastoralService,
    @Inject(MessagesService) private readonly messages: MessagesService,
  ) {}

  @Route('attendancePattern')
  pattern(@Param('id') id: string) {
    return this.pastoral.pattern(id);
  }

  @Route('careList')
  careList(@Context() ctx: Ctx, @Query('pattern') pattern?: string) {
    return this.pastoral.careList(ctx, pattern);
  }

  @Route('assignCare')
  assign(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'assignCare'>) {
    return this.pastoral.assign(ctx, id, body);
  }

  @Route('careReached')
  reached(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.pastoral.reached(ctx, id);
  }

  @Route('careToCall')
  toCall(@Context() ctx: Ctx) {
    return this.pastoral.toCall(ctx);
  }

  @Route('careCalled')
  called(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.pastoral.called(ctx, id);
  }

  @Route('leaderReached')
  leaderReached(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.pastoral.leaderReached(ctx, id);
  }

  @Route('dgroupHealth')
  dgroupHealth(@Context() ctx: Ctx) {
    return this.pastoral.dgroupHealth(ctx);
  }

  @Route('myDgroupCare')
  myDgroupCare(@Context() ctx: Ctx) {
    return this.pastoral.myDgroupCare(ctx);
  }

  @Route('myMessages')
  myMessages(@Context() ctx: Ctx) {
    return this.messages.mine(ctx);
  }

  @Route('setMyMessages')
  setMyMessages(@Context() ctx: Ctx, @Body() body: Parsed<'myMessages'>) {
    return this.messages.setMine(ctx, body);
  }

  @Route('personMessages')
  personMessages(@Param('id') id: string) {
    return this.messages.person(id);
  }

  @Route('setPersonMessages')
  setPersonMessages(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'personMessages'>) {
    return this.messages.setPerson(ctx, id, body);
  }

  @Route('unsubscribe')
  unsubscribe(@Param('token') token: string) {
    return this.messages.unsubscribe(token);
  }
}

import { Body, Controller, Inject, Param } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { PortalService } from './portal.service.js';

@Controller()
export class PortalController {
  constructor(@Inject(PortalService) private readonly portal: PortalService) {}

  @Route('linkGuardian')
  linkGuardian(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'linkGuardian'>) {
    return this.portal.linkGuardian(ctx, id, body.churchId);
  }

  @Route('linkChild')
  linkChild(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'linkGuardian'>) {
    return this.portal.linkChild(ctx, id, body.churchId);
  }

  @Route('unlinkGuardian')
  unlinkGuardian(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.portal.unlinkGuardian(ctx, id);
  }

  @Route('myData')
  myData(@Context() ctx: Ctx) {
    return this.portal.myData(ctx);
  }

  @Route('myNotifications')
  notifications(@Context() ctx: Ctx) {
    return this.portal.notifications(ctx);
  }

  @Route('readNotifications')
  read(@Context() ctx: Ctx) {
    return this.portal.readNotifications(ctx);
  }

  @Route('myProfile')
  profile(@Context() ctx: Ctx) {
    return this.portal.profile(ctx);
  }

  @Route('updateMyProfile')
  updateProfile(@Context() ctx: Ctx, @Body() body: Parsed<'myProfile'>) {
    return this.portal.updateProfile(ctx, body);
  }

  @Route('myMissing')
  missing(@Context() ctx: Ctx) {
    return this.portal.missing(ctx);
  }

  @Route('myFamily')
  family(@Context() ctx: Ctx) {
    return this.portal.family(ctx);
  }

  @Route('addPickup')
  addPickup(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'addPickup'>) {
    return this.portal.addPickup(ctx, id, body);
  }

  @Route('listPickups')
  pickups(@Param('id') id: string) {
    return this.portal.pickups(id);
  }

  @Route('staffAddPickup')
  async staffAddPickup(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'addPickup'>) {
    await this.portal.addPickup(ctx, id, body, true);
    return this.portal.pickups(id);
  }

  @Route('staffRemovePickup')
  async staffRemovePickup(
    @Context() ctx: Ctx,
    @Param('id') id: string,
    @Body() body: Parsed<'removePickup'>,
  ) {
    await this.portal.removePickup(ctx, id, body.attendeeId, true);
    return this.portal.pickups(id);
  }

  @Route('removePickup')
  removePickup(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'removePickup'>) {
    return this.portal.removePickup(ctx, id, body.attendeeId);
  }
}

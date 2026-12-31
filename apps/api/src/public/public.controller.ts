import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { SettingsService } from '../admin/settings.service.js';
import { Context, type Ctx, Route } from '../lib/route.js';
import { PublicService } from './public.service.js';

@Controller()
export class PublicController {
  constructor(
    @Inject(PublicService) private readonly pub: PublicService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  @Route('publicSettings')
  publicSettings() {
    return this.settings.settings();
  }

  @Route('publicEvents')
  events(@Query('satellite') satellite?: string, @Query('cursor') cursor?: string) {
    return this.pub.events(satellite, cursor);
  }

  @Route('publicSatellites')
  satellites() {
    return this.pub.satellites();
  }

  @Route('publicEvent')
  event(@Param('code') code: string) {
    return this.pub.event(code);
  }

  @Route('publicNew')
  registerNew(@Param('code') code: string, @Body() body: Parsed<'publicNew'>, @Context() ctx: Ctx) {
    return this.pub.registerNew(code, body, ctx.ip);
  }

  @Route('publicReturning')
  registerReturning(@Param('code') code: string, @Body() body: Parsed<'publicReturning'>) {
    return this.pub.registerReturning(code, body);
  }

  @Route('publicClaim')
  registerClaim(@Param('code') code: string, @Body() body: Parsed<'publicClaim'>) {
    return this.pub.registerClaim(code, body.claim);
  }

  @Route('digitalId')
  digitalId(@Body() body: Parsed<'digitalId'>) {
    return this.pub.digitalId(body.token);
  }
}

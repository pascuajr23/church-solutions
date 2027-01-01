import { Body, Controller, Inject, Param, Res, StreamableFile } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import type { Response } from 'express';
import { Context, type Ctx, Route } from '../lib/route.js';
import { LifeStagesService } from './lifestages.service.js';

@Controller()
export class LifeStagesController {
  constructor(@Inject(LifeStagesService) private readonly stages: LifeStagesService) {}

  @Route('listLifeStages')
  list(@Context() ctx: Ctx) {
    return this.stages.list(ctx);
  }

  @Route('createLifeStage')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'lifeStage'>) {
    return this.stages.create(ctx, body.name);
  }

  @Route('updateLifeStage')
  async rename(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'lifeStage'>) {
    await this.stages.rename(ctx, id, body.name);
    return {};
  }

  @Route('deleteLifeStage')
  async remove(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.stages.remove(ctx, id);
    return {};
  }

  @Route('setLifeStageLogo')
  async setLogo(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'banner'>) {
    await this.stages.setLogo(ctx, id, body.image);
    return {};
  }

  @Route('publicLifeStageLogo')
  async logo(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const { logo, logoType } = await this.stages.logo(id);
    // The address changes with every new logo.
    res.set('Cache-Control', 'public, max-age=86400');
    return new StreamableFile(logo, { type: logoType });
  }
}

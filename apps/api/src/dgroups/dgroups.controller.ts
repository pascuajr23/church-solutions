import { Body, Controller, Inject, Param } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { DgroupsService } from './dgroups.service.js';

@Controller()
export class DgroupsController {
  constructor(@Inject(DgroupsService) private readonly dgroups: DgroupsService) {}

  @Route('listDgroups')
  list(@Context() ctx: Ctx) {
    return this.dgroups.list(ctx);
  }

  @Route('listOpenDgroups')
  directory(@Context() ctx: Ctx) {
    return this.dgroups.directory(ctx);
  }

  @Route('joinDgroup')
  async join(@Context() ctx: Ctx, @Body() body: Parsed<'joinDgroup'>) {
    await this.dgroups.join(ctx, body.dgroupId);
    return {};
  }

  @Route('createDgroup')
  create(@Context() ctx: Ctx, @Body() body: Parsed<'saveDgroup'>) {
    return this.dgroups.create(ctx, body);
  }

  @Route('getDgroup')
  get(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.dgroups.get(ctx, id);
  }

  @Route('updateDgroup')
  async update(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveDgroup'>) {
    await this.dgroups.update(ctx, id, body);
    return {};
  }

  @Route('deleteDgroup')
  async delete(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.dgroups.delete(ctx, id);
    return {};
  }

  @Route('addDgroupMember')
  async add(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'addDgroupMember'>) {
    await this.dgroups.addMember(ctx, id, body);
    return {};
  }

  @Route('removeDgroupMember')
  async remove(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'removeDgroupMember'>) {
    await this.dgroups.removeMember(ctx, id, body.attendeeId);
    return {};
  }
}

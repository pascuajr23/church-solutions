import { Body, Controller, Inject, Param, Query } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import { Context, type Ctx, Route } from '../lib/route.js';
import { SettingsService } from './settings.service.js';
import { UsersService } from './users.service.js';

@Controller()
export class AdminController {
  constructor(
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  @Route('listUsers')
  listUsers(@Context() ctx: Ctx, @Query('attendeeId') attendeeId?: string) {
    return this.users.list(ctx, attendeeId);
  }

  @Route('createUser')
  createUser(@Context() ctx: Ctx, @Body() body: Parsed<'createUser'>) {
    return this.users.create(ctx, body);
  }

  @Route('updateUser')
  async updateUser(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'updateUser'>) {
    await this.users.update(ctx, id, body);
    return {};
  }

  @Route('addException')
  addException(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveException'>) {
    return this.users.addException(ctx, id, body);
  }

  @Route('removeException')
  removeException(@Context() ctx: Ctx, @Param('id') id: string, @Param('exceptionId') exceptionId: string) {
    return this.users.removeException(ctx, id, exceptionId);
  }

  @Route('resetUser')
  resetUser(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.users.reset(ctx, id);
  }

  @Route('emailUserLink')
  async emailUserLink(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'emailLink'>) {
    await this.users.emailLink(ctx, id, body.token);
    return {};
  }

  @Route('listRoles')
  listRoles() {
    return this.users.roles();
  }

  @Route('createRole')
  createRole(@Context() ctx: Ctx, @Body() body: Parsed<'saveRole'>) {
    return this.users.saveRole(ctx, null, body);
  }

  @Route('updateRole')
  updateRole(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveRole'>) {
    return this.users.saveRole(ctx, id, body);
  }

  @Route('listBranches')
  listBranches(@Context() ctx: Ctx) {
    return this.settings.branches(ctx);
  }

  @Route('createBranch')
  createBranch(@Context() ctx: Ctx, @Body() body: Parsed<'createBranch'>) {
    return this.settings.createBranch(ctx, body);
  }

  @Route('updateBranch')
  async updateBranch(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'updateBranch'>) {
    await this.settings.updateBranch(ctx, id, body);
    return {};
  }

  @Route('deleteBranch')
  async deleteBranch(@Context() ctx: Ctx, @Param('id') id: string) {
    await this.settings.deleteBranch(ctx, id);
    return {};
  }

  @Route('listLocations')
  listLocations(@Context() ctx: Ctx) {
    return this.settings.locations(ctx);
  }

  @Route('listBookings')
  bookings(@Context() ctx: Ctx, @Query('from') from?: string, @Query('to') to?: string) {
    return this.settings.bookings(ctx, from, to);
  }

  @Route('createLocation')
  createLocation(@Context() ctx: Ctx, @Body() body: Parsed<'saveLocation'>) {
    return this.settings.saveLocation(ctx, null, body);
  }

  @Route('updateLocation')
  updateLocation(@Context() ctx: Ctx, @Param('id') id: string, @Body() body: Parsed<'saveLocation'>) {
    return this.settings.saveLocation(ctx, id, body);
  }

  @Route('updateSettings')
  async updateSettings(@Context() ctx: Ctx, @Body() body: Parsed<'settings'>) {
    await this.settings.updateSettings(ctx, body);
    return {};
  }

  @Route('listAudit')
  audit(@Context() ctx: Ctx, @Query() filter: Record<string, string>) {
    return this.settings.auditLog(ctx, filter);
  }
}

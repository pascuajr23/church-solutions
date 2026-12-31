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
  listUsers() {
    return this.users.list();
  }

  @Route('staffDirectory')
  directory() {
    return this.users.directory();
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

  @Route('resetUser')
  resetUser(@Context() ctx: Ctx, @Param('id') id: string) {
    return this.users.reset(ctx, id);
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
  listBranches() {
    return this.settings.branches();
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

  @Route('listLocations')
  listLocations() {
    return this.settings.locations();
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
  audit(@Query() filter: Record<string, string>) {
    return this.settings.auditLog(filter);
  }
}

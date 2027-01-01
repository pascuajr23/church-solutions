import { Body, Controller, Inject, Req, Res } from '@nestjs/common';
import type { Parsed } from '@church/api-contract';
import type { Response } from 'express';
import { CONFIG, type Config } from '../lib/config.js';
import { type AppRequest, Context, type Ctx, Route } from '../lib/route.js';
import { AuthService, COOKIE } from './auth.service.js';

@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private get cookie() {
    return { httpOnly: true, secure: this.config.secureCookies, sameSite: 'strict', path: '/api' } as const;
  }

  @Route('login')
  async login(
    @Body() body: Parsed<'login'>,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.cookie(
      COOKIE,
      await this.auth.login(body, req.clientIp, req.headers['user-agent'] ?? ''),
      this.cookie,
    );
    return {};
  }

  @Route('logout')
  async logout(@Context() ctx: Ctx, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(ctx.actor);
    res.clearCookie(COOKIE, this.cookie);
    return {};
  }

  @Route('me')
  me(@Context() ctx: Ctx) {
    return this.auth.me(ctx.actor);
  }

  @Route('setPassword')
  async setPassword(@Body() body: Parsed<'setPassword'>, @Context() ctx: Ctx) {
    await this.auth.setPassword(body.token, body.password, ctx.ip);
    return {};
  }

  @Route('forgotPassword')
  async forgotPassword(@Body() body: Parsed<'forgotPassword'>, @Context() ctx: Ctx) {
    await this.auth.forgotPassword(body.email, ctx.ip);
    return {};
  }

  @Route('viewAs')
  async viewAs(@Context() ctx: Ctx, @Body() body: Parsed<'viewAs'>) {
    await this.auth.viewAs(ctx, body);
    return {};
  }

  @Route('stopViewAs')
  async stopViewAs(@Context() ctx: Ctx) {
    await this.auth.stopViewAs(ctx);
    return {};
  }

  @Route('changePassword')
  async changePassword(@Body() body: Parsed<'changePassword'>, @Context() ctx: Ctx) {
    await this.auth.changePassword(ctx, body);
    return {};
  }

  @Route('mfaSetup')
  mfaSetup(@Context() ctx: Ctx) {
    return this.auth.mfaSetup(ctx);
  }

  @Route('mfaEnable')
  async mfaEnable(@Body() body: Parsed<'mfaCode'>, @Context() ctx: Ctx) {
    await this.auth.mfaEnable(ctx, body.code);
    return {};
  }

  @Route('mfaDisable')
  async mfaDisable(@Body() body: Parsed<'passwordOnly'>, @Context() ctx: Ctx) {
    await this.auth.mfaDisable(ctx, body.password);
    return {};
  }
}

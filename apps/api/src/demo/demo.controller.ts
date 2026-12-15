import { Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp, CurrentAuth, Public, Roles, type AuthContext } from '../common/decorators';
import { DemoService } from './demo.service';

@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  /** Whether this is the test version, and its sample logins (shown on the sign-in page). No passwords. */
  @Public()
  @Get()
  info() {
    return this.demo.info();
  }

  /** Test version only: wipe everything and start again with fresh sample data. Signs everyone out. */
  @Roles('OWNER')
  @Post('reset')
  @HttpCode(204)
  async reset(@CurrentAuth() auth: AuthContext, @Req() req: Request): Promise<void> {
    await this.demo.reset(auth, clientIp(req));
  }
}

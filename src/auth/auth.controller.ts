import { Controller, Post, Body, Req, HttpCode, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { email: string; password: string }, @Req() req: any) {
    return this.authService.login({ email: body.email, password: body.password, ip: req.ip, userAgent: req.headers['user-agent'] });
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() body: { refreshToken: string }, @Req() req: any) {
    return this.authService.refresh(body.refreshToken, req.ip, req.headers['user-agent']);
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Body() body: { refreshToken: string }) {
    await this.authService.logout(body.refreshToken);
    return { ok: true };
  }

  @Post('me')
  @UseGuards(AuthGuard)
  @HttpCode(200)
  async me(@Req() req: any) { return { user: req.user }; }
}

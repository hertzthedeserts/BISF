import { Body, Controller, Delete, Get, Param, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Length, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { SsoService } from './sso.service';

class SsoConfigDto {
  @ApiProperty({ example: 'https://login.microsoftonline.com/<directory-id>/v2.0' }) @IsString() @Length(8, 300) issuer: string;
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 200) clientId: string;
  @ApiPropertyOptional({ description: 'Required the first time; leave out to keep the stored one' }) @IsOptional() @IsString() @Length(1, 500) clientSecret?: string;
  @ApiPropertyOptional({ example: ['example.co.ke'] }) @IsOptional() @IsArray() @ArrayMaxSize(20)
  @Matches(/^@?[a-z0-9.-]+\.[a-z]{2,}$/i, { each: true, message: 'allowedDomains must be domains like example.co.ke' }) allowedDomains?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoProvision?: boolean;
  @ApiPropertyOptional({ enum: ['STAFF', 'ADMIN'] }) @IsOptional() @IsIn(['STAFF', 'ADMIN']) defaultRole?: 'STAFF' | 'ADMIN';
  @ApiPropertyOptional({ description: 'Turn off password sign-in for everyone except owners' }) @IsOptional() @IsBoolean() enforced?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
}

@ApiTags('sso')
@Controller()
export class SsoController {
  constructor(private readonly svc: SsoService) {}

  @ApiOperation({ summary: 'Start SSO sign-in for a business (browser redirect)' })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('auth/sso/:tenantSlug/start')
  async start(@Param('tenantSlug') slug: string, @Res() res: Response) {
    res.redirect(302, await this.svc.start(slug));
  }

  @ApiOperation({ summary: 'OIDC redirect URI (the identity provider sends the browser here)' })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('auth/sso/callback')
  async callback(
    @Query() q: { code?: string; state?: string; error?: string; error_description?: string }, @Req() req: Request, @Res() res: Response,
  ) {
    res.set('Referrer-Policy', 'no-referrer');
    res.redirect(302, await this.svc.callback(q, { ipAddress: req.ip, userAgent: req.headers['user-agent'] }));
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @RequirePermissions('sso:manage')
  @Get('sso')
  config(@CurrentUser() u: RequestUser) {
    return this.svc.getConfig(u.tenantId);
  }

  @ApiOperation({ summary: 'Configure OIDC single sign-on. The issuer is checked (discovery) before saving.' })
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @RequirePermissions('sso:manage')
  @Put('sso')
  save(@CurrentUser() u: RequestUser, @Body() dto: SsoConfigDto) {
    return this.svc.saveConfig(u.tenantId, u.userId, dto);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @RequirePermissions('sso:manage')
  @Delete('sso')
  remove(@CurrentUser() u: RequestUser) {
    return this.svc.deleteConfig(u.tenantId, u.userId);
  }
}

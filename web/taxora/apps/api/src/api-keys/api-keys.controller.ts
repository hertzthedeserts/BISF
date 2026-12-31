import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { ApiKeysService } from './api-keys.service';

class CreateKeyDto {
  @ApiProperty({ example: 'Accounting sync' }) @IsString() @IsNotEmpty() @Length(1, 80) name: string;
  @ApiProperty({ enum: ['API', 'SCIM'] }) @IsIn(['API', 'SCIM']) kind: 'API' | 'SCIM';
  @ApiPropertyOptional({ example: ['invoices:read'], description: 'API keys only: a subset of your own permissions' })
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) permissions?: string[];
  @ApiPropertyOptional({ example: 90 }) @IsOptional() @IsInt() @Min(1) @Max(730) expiresInDays?: number;
}

@ApiTags('api-keys')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly svc: ApiKeysService) {}

  @ApiOperation({ summary: 'API keys and SCIM tokens (never the secret itself)' })
  @RequirePermissions('apikeys:manage')
  @Get()
  list(@CurrentUser() u: RequestUser) {
    return this.svc.list(u.tenantId);
  }

  @ApiOperation({ summary: 'Create a key. The full key is in this response only — store it now.' })
  @RequirePermissions('apikeys:manage')
  @Post()
  create(@CurrentUser() u: RequestUser, @Body() dto: CreateKeyDto) {
    return this.svc.create(u, dto);
  }

  @ApiOperation({ summary: 'Revoke a key immediately' })
  @RequirePermissions('apikeys:manage')
  @Delete(':id')
  revoke(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.revoke(u, id);
  }
}

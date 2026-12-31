import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, Max, Min,
} from 'class-validator';
import { PERMIT_KINDS, PermitKind } from '../permits-domain';

export class CreateLocationDto {
  @ApiProperty({ example: 'Head office' }) @IsString() @IsNotEmpty() @Length(1, 100) name: string;
  @ApiProperty({ example: 'Nairobi', description: 'One of the 47 counties' }) @IsString() @IsNotEmpty() county: string;
  @ApiPropertyOptional({ example: 'Westlands' }) @IsOptional() @IsString() @Length(0, 100) town?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) address?: string;
}

export class UpdateLocationDto extends PartialType(CreateLocationDto) {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

export class CreatePermitDto {
  @ApiProperty() @IsUUID() locationId: string;
  @ApiProperty({ enum: PERMIT_KINDS }) @IsIn(PERMIT_KINDS as unknown as string[]) kind: PermitKind;
  @ApiProperty({ example: 'Single Business Permit 2026' }) @IsString() @IsNotEmpty() @Length(1, 150) name: string;
  @ApiProperty({ example: 'Nairobi City County' }) @IsString() @IsNotEmpty() @Length(1, 150) issuingAuthority: string;
  @ApiPropertyOptional({ example: 'SBP/2026/004512' }) @IsOptional() @IsString() @Length(0, 100) permitNumber?: string;
  @ApiPropertyOptional({ example: '2026-01-01' }) @IsOptional() @IsDateString() validFrom?: string;
  @ApiPropertyOptional({ example: '2026-12-31', description: 'Leave out while applied for but not yet issued' }) @IsOptional() @IsDateString() validUntil?: string;
  @ApiPropertyOptional({ example: '15000.00' }) @IsOptional() @Matches(MONEY, { message: 'feePaid must look like 15000 or 15000.00' }) feePaid?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() feePaidOn?: string;
  @ApiPropertyOptional({ example: 'QKX12ABC34' }) @IsOptional() @IsString() @Length(0, 100) paymentReference?: string;
  @ApiPropertyOptional({ example: 30 }) @IsOptional() @IsInt() @Min(0) @Max(365) renewalLeadDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}

export class UpdatePermitDto extends PartialType(CreatePermitDto) {}

/** Renewal copies kind/location/name/authority from the old permit; everything else is new. */
export class RenewPermitDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 150) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) permitNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validUntil?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONEY, { message: 'feePaid must look like 15000 or 15000.00' }) feePaid?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() feePaidOn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 100) paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}

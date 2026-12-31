import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export const MONEY = /^\d+(\.\d{1,2})?$/;

export class CreateProductDto {
  @ApiPropertyOptional({ example: 'CEM-50' }) @IsOptional() @IsString() sku?: string;
  @ApiProperty({ example: 'Cement 50kg' }) @IsString() @IsNotEmpty() name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;

  @ApiProperty({ example: '750.00', description: 'VAT-exclusive price, as a string to avoid float errors' })
  @Matches(MONEY, { message: 'unitPrice must be a decimal string like "750.00"' })
  unitPrice: string;

  @ApiProperty({ enum: ['STANDARD', 'ZERO_RATED', 'EXEMPT'] })
  @IsEnum(['STANDARD', 'ZERO_RATED', 'EXEMPT']) taxCategory: 'STANDARD' | 'ZERO_RATED' | 'EXEMPT';
}

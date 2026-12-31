import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, IsArray, IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, ValidateNested,
} from 'class-validator';

const QTY = /^\d+(\.\d{1,4})?$/;
const MONEY = /^\d+(\.\d{1,2})?$/;

export class InvoiceLineDto {
  @ApiPropertyOptional({ description: 'If set, description/unitPrice/taxCategory default from the product' })
  @IsOptional() @IsUUID() productId?: string;

  @ApiPropertyOptional({ example: 'Cement 50kg' })
  @IsOptional() @IsString() @IsNotEmpty() description?: string;

  @ApiProperty({ example: '10' })
  @Matches(QTY) quantity: string;

  @ApiPropertyOptional({ example: '750.00', description: 'VAT-exclusive' })
  @IsOptional() @Matches(MONEY) unitPrice?: string;

  @ApiPropertyOptional({ example: '0.00', description: 'Absolute discount for the whole line' })
  @IsOptional() @Matches(MONEY) discount?: string;

  @ApiPropertyOptional({ enum: ['STANDARD', 'ZERO_RATED', 'EXEMPT'] })
  @IsOptional() @IsEnum(['STANDARD', 'ZERO_RATED', 'EXEMPT']) taxCategory?: 'STANDARD' | 'ZERO_RATED' | 'EXEMPT';
}

export class CreateInvoiceDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiPropertyOptional({ example: '2026-11-08' }) @IsOptional() @IsDateString() issueDate?: string;
  @ApiPropertyOptional({ example: 'KES' }) @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto)
  lines: InvoiceLineDto[];
}

// Credit / debit notes: customer and currency come from the original invoice.
export class CreateAdjustmentDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() issueDate?: string;
  @ApiPropertyOptional({ description: 'Why this correction is being made' }) @IsOptional() @IsString() notes?: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto)
  lines: InvoiceLineDto[];
}

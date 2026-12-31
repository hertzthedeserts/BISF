import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateCustomerDto {
  @ApiProperty({ example: 'Wanjiku Hardware Ltd' })
  @IsString() @IsNotEmpty() name: string;

  @ApiPropertyOptional({ example: 'P051234567A', description: "Customer's KRA PIN (needed for eTIMS in Phase 3)" })
  @IsOptional() @IsString() kraPin?: string;

  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() address?: string;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

export class CreateAccountDto {
  @ApiProperty({ enum: ['MPESA', 'BANK'] })
  @IsIn(['MPESA', 'BANK']) kind: 'MPESA' | 'BANK';

  @ApiProperty({ example: 'M-Pesa Paybill 123456' })
  @IsString() @IsNotEmpty() @Length(1, 100) name: string;

  @ApiPropertyOptional({ example: '123456', description: 'Paybill/till number or bank account number' })
  @IsOptional() @IsString() @Length(0, 50) identifier?: string;
}

export class AllocateDto {
  @ApiProperty({ description: 'Issued invoice or debit note to apply the payment to' })
  @IsUUID() invoiceId: string;

  @ApiProperty({ example: '1500.00', description: 'Amount as a string, max 2 decimals' })
  @Matches(/^\d{1,16}(\.\d{1,2})?$/, { message: 'amount must look like 1500 or 1500.00' }) amount: string;

  @ApiPropertyOptional({ enum: ['MANUAL', 'SUGGESTION'], description: 'SUGGESTION when a person accepted a suggested match' })
  @IsOptional() @IsIn(['MANUAL', 'SUGGESTION']) source?: 'MANUAL' | 'SUGGESTION';
}

export class IgnoreLineDto {
  @ApiProperty({ example: 'Owner top-up, not a customer payment' })
  @IsString() @IsNotEmpty() @Length(1, 300) reason: string;
}

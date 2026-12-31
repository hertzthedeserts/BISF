import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

export class UpsertDeviceDto {
  @ApiProperty({ enum: ['SIMULATOR', 'OSCU'], description: 'SIMULATOR never contacts KRA; its receipts are not valid tax documents.' })
  @IsIn(['SIMULATOR', 'OSCU']) mode: 'SIMULATOR' | 'OSCU';

  @ApiProperty({ example: 'P051234567A', description: "The seller's KRA PIN" })
  @Matches(/^[AP]\d{9}[A-Z]$/i, { message: 'kraPin must look like P051234567A (A or P, 9 digits, a letter)' })
  kraPin: string;

  @ApiPropertyOptional({ example: '00', description: 'KRA branch ID; 00 is the head office' })
  @IsOptional() @Matches(/^\d{2}$/, { message: 'branchId must be two digits, e.g. 00' })
  branchId?: string;

  @ApiProperty({ example: 'KRACU0100000001', description: 'Device serial number KRA issued when approving the OSCU' })
  @IsString() @Length(1, 50) @Matches(/^[A-Za-z0-9_-]+$/, { message: 'deviceSerial may only contain letters, digits, - and _' })
  deviceSerial: string;
}

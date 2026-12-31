import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

export class SignupDto {
  @ApiProperty({ example: 'Acme Traders Ltd', description: 'Becomes the tenant name; a URL-safe slug is derived from it automatically.' })
  @IsString()
  @IsNotEmpty()
  tenantName: string;

  @ApiProperty({ example: 'owner@acme.co.ke' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'a very long passphrase', minLength: 12 })
  @IsString()
  @MinLength(12, { message: 'Password must be at least 12 characters' })
  password: string;

  @ApiProperty({ example: 'Jane Wanjiru' })
  @IsString()
  @IsNotEmpty()
  fullName: string;
}

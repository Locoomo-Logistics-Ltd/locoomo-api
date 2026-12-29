import {
  Equals,
  IsBoolean,
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Match } from '../../../../common/validators/match.decorator';

// POST /auth/first-sign-in: swap the emailed one-time password for your
// own, accepting the terms, and sign in.
export class FirstSignInDto {
  @IsEmail()
  @MaxLength(255)
  email!: string;

  /** The one-time password from the welcome email, e.g. "K7QM-2XRA-9PTW". */
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  temporaryPassword!: string;

  @IsString()
  @MinLength(12, { message: 'password must be at least 12 characters' })
  @MaxLength(128)
  password!: string;

  @IsString()
  @Match('password', { message: 'passwordConfirmation must match password' })
  passwordConfirmation!: string;

  @IsBoolean()
  @Equals(true, {
    message: 'You must accept the Terms of Service and Privacy Policy',
  })
  consentAccepted!: boolean;
}

import {
  AuthenticationException,
  AuthorizationException,
  BusinessException,
} from '../../../../common/exceptions';

// The one-time password was right, but it can't start a session: the user
// chooses their own password first (POST /auth/first-sign-in).
export class PasswordChangeRequiredException extends AuthorizationException {
  readonly errorCode = 'PASSWORD_CHANGE_REQUIRED';
  readonly httpStatus = 403;

  constructor() {
    super('Choose your own password to finish signing in');
  }
}

// Only ever after the one-time password itself checked out, so it tells
// nothing to someone who doesn't hold it.
export class TemporaryPasswordExpiredException extends AuthenticationException {
  readonly errorCode = 'TEMPORARY_PASSWORD_EXPIRED';
  readonly httpStatus = 401;

  constructor() {
    super(
      'This one-time password has expired. Use "Forgot password" to set a new one.',
    );
  }
}

// POST /auth/first-sign-in for an account whose password is already its
// own (or the one-time password was wrong).
export class FirstSignInNotAvailableException extends AuthenticationException {
  readonly errorCode = 'INVALID_CREDENTIALS';
  readonly httpStatus = 401;

  constructor() {
    super('Invalid email or one-time password');
  }
}

export class PasswordReuseException extends BusinessException {
  readonly errorCode = 'PASSWORD_REUSED';
  readonly httpStatus = 400;

  constructor() {
    super('Choose a new password, not the one-time password');
  }
}

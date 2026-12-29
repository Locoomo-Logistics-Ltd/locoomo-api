import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { UserRole } from '../../../common/auth/user-role.enum';
import { OutboxService } from '../../notifications/application/outbox.service';
import {
  LOCKOUT_DURATION_MINUTES,
  MAX_FAILED_LOGIN_ATTEMPTS,
} from '../domain/account-lockout.constants';
import { AccountSuspendedException } from '../domain/exceptions/account-suspended.exception';
import {
  FirstSignInNotAvailableException,
  PasswordReuseException,
  TemporaryPasswordExpiredException,
} from '../domain/exceptions/temporary-password.exceptions';
import { hashPassword, verifyPassword } from '../domain/password-hasher';
import {
  generateTemporaryPassword,
  temporaryPasswordExpiry,
} from '../domain/temporary-password';
import { UserStatus } from '../domain/user-status.enum';
import { UserEntity } from '../infrastructure/entities/user.entity';
import { AccountFlagsService } from './account-flags.service';
import { LoginResult, SessionStarterService } from './session-starter.service';
import { SessionClient } from './token-issuance.service';

export interface ExistingAccount {
  id: string;
  isAdmin: boolean;
  suspended: boolean;
}

export interface IssuedTemporaryPassword {
  userId: string;
  // Plain text: goes into the outbox email only. Never stored or returned
  // to an API caller.
  temporaryPassword: string;
  expiresAt: Date;
}

export interface FirstSignInState {
  // Still on the emailed one-time password (never signed in).
  pending: boolean;
  temporaryPasswordExpiresAt: Date | null;
}

// Accounts Locoomo creates on someone's behalf (sellers registered by a
// platform partner), signed in the first time with an emailed one-time
// password. Exported for the merchants module; it never sees UserEntity.
@Injectable()
export class ProvisionedAccountService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly flags: AccountFlagsService,
    private readonly sessionStarter: SessionStarterService,
  ) {}

  async findByEmail(
    email: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<ExistingAccount | null> {
    const user = await manager.findOne(UserEntity, {
      where: { email: email.toLowerCase() },
      select: { id: true, role: true, status: true },
    });
    return user
      ? {
          id: user.id,
          isAdmin: user.role === UserRole.ADMIN,
          suspended: user.status === UserStatus.SUSPENDED,
        }
      : null;
  }

  // A consumer account, usable once the owner swaps the one-time password
  // for their own. Email is verified then (they received the password).
  async createWithTemporaryPassword(
    fields: {
      email: string;
      firstName: string;
      lastName: string;
      phone: string | null;
    },
    manager: EntityManager,
  ): Promise<IssuedTemporaryPassword> {
    const temporaryPassword = generateTemporaryPassword();
    const expiresAt = temporaryPasswordExpiry();
    const user = await manager.save(
      manager.create(UserEntity, {
        email: fields.email.toLowerCase(),
        passwordHash: await hashPassword(temporaryPassword),
        temporaryPasswordExpiresAt: expiresAt,
        firstName: fields.firstName,
        lastName: fields.lastName,
        phone: fields.phone,
        role: UserRole.CONSUMER,
        status: UserStatus.ACTIVE,
        consentAcceptedAt: null,
        emailVerifiedAt: null,
      }),
    );
    return { userId: user.id, temporaryPassword, expiresAt };
  }

  // A fresh one-time password for an account that never signed in (the
  // old one stops working). Null once they have their own password.
  async reissueTemporaryPassword(
    userId: string,
    manager: EntityManager,
  ): Promise<IssuedTemporaryPassword | null> {
    const user = await manager.findOne(UserEntity, {
      where: { id: userId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!user?.temporaryPasswordExpiresAt) {
      return null;
    }
    const temporaryPassword = generateTemporaryPassword();
    const expiresAt = temporaryPasswordExpiry();
    await manager.update(UserEntity, user.id, {
      passwordHash: await hashPassword(temporaryPassword),
      temporaryPasswordExpiresAt: expiresAt,
      failedLoginAttempts: 0,
      lockedUntil: null,
    });
    return { userId: user.id, temporaryPassword, expiresAt };
  }

  async firstSignInStates(
    userIds: readonly string[],
  ): Promise<Map<string, FirstSignInState>> {
    if (userIds.length === 0) {
      return new Map();
    }
    const users = await this.dataSource.manager.find(UserEntity, {
      where: { id: In([...userIds]) },
      select: { id: true, temporaryPasswordExpiresAt: true },
    });
    return new Map(
      users.map((user) => [
        user.id,
        {
          pending: user.temporaryPasswordExpiresAt !== null,
          temporaryPasswordExpiresAt: user.temporaryPasswordExpiresAt,
        },
      ]),
    );
  }

  // POST /auth/first-sign-in: one-time password in, own password set,
  // signed in. Wrong password counts towards the lockout like a login.
  async completeFirstSignIn(
    input: {
      email: string;
      temporaryPassword: string;
      password: string;
    },
    client: SessionClient,
  ): Promise<LoginResult> {
    const user = await this.dataSource.manager.findOneBy(UserEntity, {
      email: input.email.toLowerCase(),
    });
    if (
      !user?.passwordHash ||
      (user.lockedUntil && user.lockedUntil.getTime() > Date.now())
    ) {
      throw new FirstSignInNotAvailableException();
    }
    const valid = await verifyPassword(
      input.temporaryPassword,
      user.passwordHash,
    );
    if (!valid) {
      await this.registerFailedAttempt(user);
      throw new FirstSignInNotAvailableException();
    }
    if (!user.temporaryPasswordExpiresAt) {
      // Their password is already their own: sign in normally.
      throw new FirstSignInNotAvailableException();
    }
    if (user.status === UserStatus.SUSPENDED) {
      throw new AccountSuspendedException();
    }
    if (user.temporaryPasswordExpiresAt.getTime() <= Date.now()) {
      throw new TemporaryPasswordExpiredException();
    }
    if (input.password === input.temporaryPassword) {
      throw new PasswordReuseException();
    }

    const passwordHash = await hashPassword(input.password);
    const now = new Date();
    const updated = await this.dataSource.transaction(async (manager) => {
      // Conditional on the one-time password still being the current one:
      // two tabs finishing at once can't both set a password.
      const result = await manager
        .createQueryBuilder()
        .update(UserEntity)
        .set({
          passwordHash,
          temporaryPasswordExpiresAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          emailVerifiedAt: user.emailVerifiedAt ?? now,
          consentAcceptedAt: user.consentAcceptedAt ?? now,
        })
        .where('id = :id AND "temporaryPasswordExpiresAt" IS NOT NULL', {
          id: user.id,
        })
        .execute();
      if (!result.affected) {
        throw new FirstSignInNotAvailableException();
      }
      await this.outbox.enqueueEmail(
        {
          to: user.email,
          subject: 'Your Locoomo password is set',
          text: `You chose your own password and signed in to Locoomo. If this wasn't you, reset your password and contact support immediately.`,
          html: `<p>You chose your own password and signed in to Locoomo.</p><p>If this wasn't you, reset your password and contact support immediately.</p>`,
        },
        manager,
      );
      return manager.findOneByOrFail(UserEntity, { id: user.id });
    });
    await this.flags.bust(user.id);
    return this.sessionStarter.start(updated, client);
  }

  private async registerFailedAttempt(user: UserEntity): Promise<void> {
    const attempts = user.failedLoginAttempts + 1;
    await this.dataSource.manager.update(UserEntity, user.id, {
      failedLoginAttempts: attempts,
      lockedUntil:
        attempts >= MAX_FAILED_LOGIN_ATTEMPTS
          ? new Date(Date.now() + LOCKOUT_DURATION_MINUTES * 60 * 1000)
          : user.lockedUntil,
    });
  }
}

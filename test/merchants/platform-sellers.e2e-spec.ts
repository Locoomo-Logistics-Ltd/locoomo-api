import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { AdminPermission } from '../../src/common/auth/admin-permission.enum';
import { UserRole } from '../../src/common/auth/user-role.enum';
import { hashPassword } from '../../src/modules/identity/domain/password-hasher';
import { UserStatus } from '../../src/modules/identity/domain/user-status.enum';
import { UserEntity } from '../../src/modules/identity/infrastructure/entities/user.entity';
import {
  ApiKeyScope,
  generateApiKey,
  hashApiKey,
} from '../../src/modules/merchants/domain/api-key';

const PASSWORD = 'Correct-Horse-Battery-1';
const NEW_PASSWORD = 'My-Own-Seller-Password-9';
const DOMAIN = 'platform.e2e.test';

interface ErrorBody {
  error: { code: string; details?: Record<string, unknown> };
}
interface Seller {
  id: string;
  externalId: string;
  type: string;
  status: string;
  tradingName: string;
  owner: { firstName: string; lastName: string; email: string } | null;
  contactPhone: string | null;
  account: { state: string; temporaryPasswordExpiresAt: string | null };
}

function cookiesFrom(response: request.Response): string[] {
  const raw = response.headers['set-cookie'] as unknown as string[] | undefined;
  return (raw ?? []).map((cookie) => cookie.split(';')[0]);
}

describe('Platform partners registering sellers (e2e)', () => {
  let app: INestApplication<App>;
  let users: Repository<UserEntity>;
  let dataSource: DataSource;
  let admin: string[];
  let platformId: string;
  let liveKey: string;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const code = (response: request.Response): string =>
    (response.body as ErrorBody).error.code;
  const data = <T>(response: request.Response): T =>
    (response.body as { data: T }).data;

  const withKey = (key: string) => ({
    get: (url: string) =>
      http()
        .get(`/api/v1/merchant${url}`)
        .set('Authorization', `Bearer ${key}`),
    post: (url: string, body: object = {}) =>
      http()
        .post(`/api/v1/merchant${url}`)
        .set('Authorization', `Bearer ${key}`)
        .send(body),
  });

  const sellerBody = (overrides: Record<string, unknown> = {}) => {
    const tag = randomUUID().slice(0, 8);
    return {
      externalId: `bumpa-${tag}`,
      type: 'individual',
      tradingName: `Ada Stores ${tag}`,
      owner: {
        firstName: 'Ada',
        lastName: 'Obi',
        email: `seller-${tag}@${DOMAIN}`,
        phone: '0803 123 4567',
      },
      address: {
        line1: '12 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
      },
      ...overrides,
    };
  };

  async function latestEmailTo(
    to: string,
  ): Promise<{ subject: string; text: string } | undefined> {
    const [row] = await dataSource.query<
      { payload: { subject: string; text: string } }[]
    >(
      `SELECT payload FROM outbox_events
        WHERE "eventType" = 'email' AND payload ->> 'to' = $1
        ORDER BY "createdAt" DESC, id DESC LIMIT 1`,
      [to],
    );
    return row?.payload;
  }
  const oneTimePasswordIn = (text: string): string =>
    /One-time password: ([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text)![1];

  async function makeUser(
    name: string,
    overrides: Partial<UserEntity> = {},
  ): Promise<UserEntity> {
    return users.save(
      users.create({
        email: `${name}@${DOMAIN}`,
        passwordHash: await hashPassword(PASSWORD),
        firstName: name,
        lastName: 'Tester',
        role: UserRole.CONSUMER,
        status: UserStatus.ACTIVE,
        consentAcceptedAt: new Date(),
        emailVerifiedAt: new Date(),
        ...overrides,
      }),
    );
  }

  function signIn(email: string, password = PASSWORD) {
    return http().post('/api/v1/auth/login').send({ email, password });
  }

  async function merchantFor(name: string): Promise<{
    id: string;
    owner: UserEntity;
    cookies: string[];
  }> {
    const owner = await makeUser(name);
    const cookies = cookiesFrom(await signIn(owner.email).expect(200));
    const id = data<{ merchant: { id: string } }>(
      await http()
        .post('/api/v1/merchant/account')
        .set('Cookie', cookies)
        .send({ type: 'business', tradingName: `${name} Ltd` })
        .expect(201),
    ).merchant.id;
    await dataSource.query(
      `UPDATE merchants SET status = 'approved', tier = 'business', "approvedAt" = now() WHERE id = $1`,
      [id],
    );
    return { id, owner, cookies };
  }

  async function keyFor(
    merchantId: string,
    createdBy: string,
    mode: 'test' | 'live',
    scopes: string[],
  ): Promise<string> {
    const secret = generateApiKey('secret', mode);
    await dataSource.query(
      `INSERT INTO api_keys ("merchantId", mode, kind, name, prefix, last4, "keyHash", scopes, "createdByUserId")
       VALUES ($1, $2, 'secret', 'Test', $3, $4, $5, $6, $7)`,
      [
        merchantId,
        mode,
        secret.slice(0, 8),
        secret.slice(-4),
        hashApiKey(secret),
        scopes,
        createdBy,
      ],
    );
    return secret;
  }

  function setPlatform(merchantId: string, isPlatform: boolean) {
    return http()
      .patch(`/api/v1/admin/merchants/${merchantId}/settings`)
      .set('Cookie', admin)
      .set('X-Locoomo-Client', 'web')
      .send({ isPlatform });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    users = moduleFixture.get(getRepositoryToken(UserEntity));
    dataSource = moduleFixture.get(DataSource);

    const adminUser = await makeUser('admin', {
      role: UserRole.ADMIN,
      adminPermissions: [AdminPermission.SUPER],
    });
    admin = cookiesFrom(await signIn(adminUser.email).expect(200));

    const platform = await merchantFor('bumpa');
    platformId = platform.id;
    liveKey = await keyFor(platformId, platform.owner.id, 'live', [
      ApiKeyScope.SHIPMENTS_WRITE,
      ApiKeyScope.SELLERS_MANAGE,
    ]);
  });

  afterAll(async () => {
    try {
      const pattern = `%@${DOMAIN}`;
      const ourMerchants = `SELECT "merchantId" FROM merchant_members WHERE "userId" IN (SELECT id FROM users WHERE email LIKE $1)`;
      await dataSource.query(
        `DELETE FROM audit_events WHERE "merchantId" IN (${ourMerchants}) OR "actorId" IN (SELECT id FROM users WHERE email LIKE $1)`,
        [pattern],
      );
      await dataSource.query(
        `DELETE FROM merchants WHERE "platformMerchantId" IN (${ourMerchants})`,
        [pattern],
      );
      await dataSource.query(
        `DELETE FROM merchants WHERE id IN (${ourMerchants})`,
        [pattern],
      );
      await dataSource.query(
        `DELETE FROM outbox_events WHERE payload ->> 'to' LIKE $1`,
        [pattern],
      );
      await dataSource.query(`DELETE FROM users WHERE email LIKE $1`, [
        pattern,
      ]);
    } finally {
      await app.close();
    }
  });

  it('is for platform partners only, with a live key that has sellers:manage', async () => {
    const other = await merchantFor('not-a-platform');
    const otherKey = await keyFor(other.id, other.owner.id, 'live', [
      ApiKeyScope.SELLERS_MANAGE,
    ]);
    const refused = await withKey(otherKey)
      .post('/platform/sellers', sellerBody())
      .expect(403);
    expect(code(refused)).toBe('NOT_A_PLATFORM');

    await setPlatform(platformId, true).expect(200);

    const platform = await dataSource.query<{ ownerId: string }[]>(
      `SELECT "userId" AS "ownerId" FROM merchant_members WHERE "merchantId" = $1`,
      [platformId],
    );
    const testKey = await keyFor(platformId, platform[0].ownerId, 'test', [
      ApiKeyScope.SELLERS_MANAGE,
    ]);
    const testMode = await withKey(testKey)
      .post('/platform/sellers', sellerBody())
      .expect(403);
    expect(code(testMode)).toBe('LIVE_MODE_ONLY');

    const noScope = await keyFor(platformId, platform[0].ownerId, 'live', [
      ApiKeyScope.SHIPMENTS_WRITE,
    ]);
    const scoped = await withKey(noScope)
      .post('/platform/sellers', sellerBody())
      .expect(403);
    expect(code(scoped)).toBe('INSUFFICIENT_SCOPE');
  });

  describe('a new seller', () => {
    let body: ReturnType<typeof sellerBody>;
    let seller: Seller;
    let oneTimePassword: string;

    beforeAll(async () => {
      await setPlatform(platformId, true).expect(200);
      body = sellerBody();
      const response = await withKey(liveKey)
        .post('/platform/sellers', body)
        .expect(201);
      seller = data<Seller>(response);
      // The one-time password goes to the seller only, never to the platform.
      expect(JSON.stringify(response.body)).not.toMatch(
        /[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/,
      );
      const email = await latestEmailTo(body.owner.email);
      oneTimePassword = oneTimePasswordIn(email!.text);
    });

    it('gets an approved merchant account and a welcome email', async () => {
      expect(seller).toMatchObject({
        externalId: body.externalId,
        type: 'individual',
        status: 'approved',
        tradingName: body.tradingName,
        owner: {
          firstName: 'Ada',
          lastName: 'Obi',
          email: body.owner.email,
        },
        contactPhone: '+2348031234567',
        account: { state: 'awaiting_first_sign_in' },
      });
      expect(seller.account.temporaryPasswordExpiresAt).not.toBeNull();

      const email = await latestEmailTo(body.owner.email);
      expect(email!.subject).toBe(
        `Your Locoomo seller account for ${body.tradingName}`,
      );
      expect(email!.text).toContain('bumpa Ltd has set up Locoomo');
      expect(email!.text).toContain('/login');
      expect(email!.text).toContain(`Email: ${body.owner.email}`);
    });

    it('can’t be registered twice under the same externalId', async () => {
      const again = await withKey(liveKey)
        .post('/platform/sellers', {
          ...sellerBody(),
          externalId: body.externalId,
        })
        .expect(409);
      expect(code(again)).toBe('SELLER_ALREADY_REGISTERED');
      expect((again.body as ErrorBody).error.details).toEqual({
        sellerId: seller.id,
      });
    });

    it('is listed and found by externalId', async () => {
      const page = data<{ items: Seller[] }>(
        await withKey(liveKey)
          .get(`/platform/sellers?externalId=${body.externalId}`)
          .expect(200),
      );
      expect(page.items.map((s) => s.id)).toEqual([seller.id]);
      await withKey(liveKey).get(`/platform/sellers/${seller.id}`).expect(200);
    });

    it('signs in the first time by choosing their own password', async () => {
      const login = await signIn(body.owner.email, oneTimePassword).expect(403);
      expect(code(login)).toBe('PASSWORD_CHANGE_REQUIRED');
      expect(cookiesFrom(login)).toEqual([]);

      const first = (temporaryPassword: string, password = NEW_PASSWORD) =>
        http().post('/api/v1/auth/first-sign-in').send({
          email: body.owner.email,
          temporaryPassword,
          password,
          passwordConfirmation: password,
          consentAccepted: true,
        });

      expect(code(await first('AAAA-BBBB-CCCC').expect(401))).toBe(
        'INVALID_CREDENTIALS',
      );
      expect(
        code(await first(oneTimePassword, oneTimePassword).expect(400)),
      ).toBe('PASSWORD_REUSED');

      const cookies = cookiesFrom(await first(oneTimePassword).expect(200));
      expect(cookies.length).toBeGreaterThan(0);

      // Their dashboard: the seller's own merchant account.
      const account = data<{
        merchant: {
          id: string;
          status: string;
          platform: { merchantId: string; sellerRef: string } | null;
        };
        me: { role: string };
      }>(
        await http()
          .get('/api/v1/merchant/account')
          .set('Cookie', cookies)
          .expect(200),
      );
      expect(account.merchant).toMatchObject({
        id: seller.id,
        status: 'approved',
        platform: { merchantId: platformId, sellerRef: body.externalId },
      });
      expect(account.me.role).toBe('owner');

      // The one-time password is spent.
      expect(code(await first(oneTimePassword).expect(401))).toBe(
        'INVALID_CREDENTIALS',
      );
      expect(
        code(await signIn(body.owner.email, oneTimePassword).expect(401)),
      ).toBe('INVALID_CREDENTIALS');
      await signIn(body.owner.email, NEW_PASSWORD).expect(200);

      const view = data<Seller>(
        await withKey(liveKey)
          .get(`/platform/sellers/${seller.id}`)
          .expect(200),
      );
      expect(view.account).toEqual({
        state: 'active',
        temporaryPasswordExpiresAt: null,
      });
      const resend = await withKey(liveKey)
        .post(`/platform/sellers/${seller.id}/resend-credentials`)
        .expect(409);
      expect(code(resend)).toBe('SELLER_ALREADY_SIGNED_IN');
    });
  });

  it('resends a fresh one-time password and retires the old one', async () => {
    const body = sellerBody();
    const seller = data<Seller>(
      await withKey(liveKey).post('/platform/sellers', body).expect(201),
    );
    const first = oneTimePasswordIn(
      (await latestEmailTo(body.owner.email))!.text,
    );
    await withKey(liveKey)
      .post(`/platform/sellers/${seller.id}/resend-credentials`)
      .expect(200);
    const email = (await latestEmailTo(body.owner.email))!;
    expect(email.subject).toBe('Your new Locoomo one-time password');
    const second = oneTimePasswordIn(email.text);
    expect(second).not.toBe(first);

    expect(code(await signIn(body.owner.email, first).expect(401))).toBe(
      'INVALID_CREDENTIALS',
    );
    expect(code(await signIn(body.owner.email, second).expect(403))).toBe(
      'PASSWORD_CHANGE_REQUIRED',
    );
  });

  it('says when the one-time password has expired', async () => {
    const body = sellerBody();
    await withKey(liveKey).post('/platform/sellers', body).expect(201);
    const otp = oneTimePasswordIn(
      (await latestEmailTo(body.owner.email))!.text,
    );
    await dataSource.query(
      `UPDATE users SET "temporaryPasswordExpiresAt" = now() - interval '1 minute' WHERE email = $1`,
      [body.owner.email],
    );
    expect(code(await signIn(body.owner.email, otp).expect(401))).toBe(
      'TEMPORARY_PASSWORD_EXPIRED',
    );
  });

  it('connects an existing Locoomo account instead of creating one', async () => {
    const existing = await makeUser('already-a-consumer');
    const body = sellerBody({
      owner: {
        firstName: 'Bola',
        lastName: 'Ade',
        email: existing.email,
        phone: '08031234567',
      },
    });
    const seller = data<Seller>(
      await withKey(liveKey).post('/platform/sellers', body).expect(201),
    );
    expect(seller.account.state).toBe('active');
    const email = (await latestEmailTo(existing.email))!;
    expect(email.subject).toBe(`${body.tradingName} is now on Locoomo`);
    expect(email.text).not.toMatch(/One-time password/);

    // Their own password still works, and now opens the seller's dashboard.
    const cookies = cookiesFrom(await signIn(existing.email).expect(200));
    const account = data<{ merchant: { id: string } }>(
      await http()
        .get('/api/v1/merchant/account')
        .set('Cookie', cookies)
        .expect(200),
    );
    expect(account.merchant.id).toBe(seller.id);
  });

  it('won’t take an email that is already on a merchant team', async () => {
    const taken = await merchantFor('has-a-team');
    const response = await withKey(liveKey)
      .post(
        '/platform/sellers',
        sellerBody({
          owner: {
            firstName: 'Chi',
            lastName: 'Eze',
            email: taken.owner.email,
            phone: '08031234567',
          },
        }),
      )
      .expect(409);
    expect(code(response)).toBe('SELLER_EMAIL_UNAVAILABLE');
  });

  it('keeps each platform’s sellers to itself', async () => {
    const body = sellerBody();
    const seller = data<Seller>(
      await withKey(liveKey).post('/platform/sellers', body).expect(201),
    );
    const rival = await merchantFor('rival-platform');
    await setPlatform(rival.id, true).expect(200);
    const rivalKey = await keyFor(rival.id, rival.owner.id, 'live', [
      ApiKeyScope.SELLERS_MANAGE,
    ]);
    await withKey(rivalKey).get(`/platform/sellers/${seller.id}`).expect(404);
    const page = data<{ items: Seller[] }>(
      await withKey(rivalKey).get('/platform/sellers').expect(200),
    );
    expect(page.items).toEqual([]);
  });

  it('won’t make a seller a platform', async () => {
    const body = sellerBody();
    const seller = data<Seller>(
      await withKey(liveKey).post('/platform/sellers', body).expect(201),
    );
    const response = await setPlatform(seller.id, true).expect(409);
    expect(code(response)).toBe('SELLER_CANNOT_BE_PLATFORM');
  });
});

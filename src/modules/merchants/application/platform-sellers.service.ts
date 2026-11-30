import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AuditActor, AuditService } from '../../../common/audit/audit.service';
import { isUniqueViolation } from '../../../common/database/is-unique-violation.util';
import { EntityNotFoundException } from '../../../common/exceptions';
import {
  CursorPage,
  cursorTime,
  decodeCursor,
  encodeCursor,
} from '../../../common/pagination/cursor';
import { ProvisionedAccountService } from '../../identity/application/provisioned-account.service';
import { UserLookupService } from '../../identity/application/user-lookup.service';
import { parseMonth } from '../domain/statement';
import {
  InvalidStatementMonthException,
  LiveModeOnlyException,
  NotAPlatformException,
  SellerAlreadyRegisteredException,
  SellerAlreadySignedInException,
  SellerEmailUnavailableException,
} from '../domain/exceptions/merchant.exceptions';
import { defaultTierFor } from '../domain/merchant-limits';
import {
  MerchantRole,
  MerchantStatus,
  MerchantType,
} from '../domain/merchant.enums';
import { MerchantMemberEntity } from '../infrastructure/entities/merchant-member.entity';
import { MerchantEntity } from '../infrastructure/entities/merchant.entity';
import { MerchantContextService } from './merchant-context.service';
import { MerchantNotifierService } from './merchant-notifier.service';
import { lockMerchant, MerchantCaller } from './merchant-state';

export interface RegisterSellerInput {
  externalId: string;
  type: MerchantType;
  tradingName: string;
  owner: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  address?: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
  };
  storeUrl?: string;
  category?: string;
}

export interface SellerUsageRow {
  sellerId: string;
  externalId: string;
  tradingName: string;
  // Parcels charged this month (received at a Node).
  parcels: number;
  // Fees, re-pricing and storage, net (positive = paid).
  chargedKobo: number;
  // Claim payouts credited for this seller's parcels.
  claimCreditsKobo: number;
}

export interface SellerUsage {
  month: string;
  mode: string;
  sellers: SellerUsageRow[];
  totals: { parcels: number; chargedKobo: number; claimCreditsKobo: number };
}

export type SellerAccountState =
  // Still on the emailed one-time password.
  'awaiting_first_sign_in' | 'active';

export interface SellerView {
  id: string;
  externalId: string;
  type: string;
  status: string;
  tradingName: string;
  owner: {
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  contactPhone: string | null;
  address: {
    line1: string | null;
    line2: string | null;
    city: string | null;
    state: string | null;
  };
  storeUrl: string | null;
  category: string | null;
  account: {
    state: SellerAccountState;
    temporaryPasswordExpiresAt: string | null;
  };
  createdAt: string;
}

// Platform partners (e.g. Bumpa) register their sellers here. Each seller
// becomes a merchant of its own, approved on the platform's word (it
// verified them; BUSINESS_DECISIONS #29), with a Locoomo account for the
// owner: a new one with a one-time password by email, or their existing
// account if the email already has one.
@Injectable()
export class PlatformSellersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly accounts: ProvisionedAccountService,
    private readonly userLookup: UserLookupService,
    private readonly contextService: MerchantContextService,
    private readonly notifier: MerchantNotifierService,
  ) {}

  async register(
    caller: MerchantCaller,
    input: RegisterSellerInput,
  ): Promise<SellerView> {
    this.assertLive(caller);
    const email = input.owner.email.toLowerCase();
    let created: { sellerId: string; userId: string };
    try {
      created = await this.dataSource.transaction(async (manager) => {
        const platform = await lockMerchant(manager, caller.merchantId);
        this.assertPlatform(platform);
        const existing = await this.byExternalId(
          manager,
          platform.id,
          input.externalId,
        );
        if (existing) {
          throw new SellerAlreadyRegisteredException(existing.id);
        }

        const account = await this.accounts.findByEmail(email, manager);
        let userId: string;
        let issued: { temporaryPassword: string; expiresAt: Date } | null =
          null;
        if (account) {
          if (account.isAdmin || account.suspended) {
            throw new SellerEmailUnavailableException();
          }
          const onATeam = await manager.findOneBy(MerchantMemberEntity, {
            userId: account.id,
          });
          if (onATeam) {
            throw new SellerEmailUnavailableException();
          }
          userId = account.id;
        } else {
          const fresh = await this.accounts.createWithTemporaryPassword(
            {
              email,
              firstName: input.owner.firstName,
              lastName: input.owner.lastName,
              phone: input.owner.phone,
            },
            manager,
          );
          userId = fresh.userId;
          issued = fresh;
        }

        const now = new Date();
        const seller = await manager.save(
          manager.create(MerchantEntity, {
            type: input.type,
            status: MerchantStatus.APPROVED,
            tradingName: input.tradingName,
            legalName:
              input.type === MerchantType.INDIVIDUAL
                ? `${input.owner.firstName} ${input.owner.lastName}`
                : null,
            category: input.category ?? null,
            storeUrl: input.storeUrl ?? null,
            contactEmail: email,
            contactPhone: input.owner.phone,
            addressLine1: input.address?.line1 ?? null,
            addressLine2: input.address?.line2 ?? null,
            city: input.address?.city ?? null,
            state: input.address?.state ?? null,
            tier: defaultTierFor(input.type),
            approvedAt: now,
            decidedAt: now,
            platformMerchantId: platform.id,
            platformSellerRef: input.externalId,
            createdByUserId: userId,
          }),
        );
        await manager.save(
          manager.create(MerchantMemberEntity, {
            merchantId: seller.id,
            userId,
            role: MerchantRole.OWNER,
            invitedByUserId: null,
          }),
        );

        const actor = this.callerActor(caller);
        const after = {
          externalId: input.externalId,
          type: input.type,
          tradingName: input.tradingName,
          ownerUserId: userId,
          newAccount: issued !== null,
        };
        await this.audit.record(
          {
            actor,
            action: 'merchant.platform_seller_registered',
            merchantId: platform.id,
            target: { type: 'merchant', id: seller.id },
            after,
            context: caller.context,
          },
          manager,
        );
        await this.audit.record(
          {
            actor,
            action: 'merchant.created_by_platform',
            merchantId: seller.id,
            target: { type: 'merchant', id: seller.id },
            after: { ...after, platformMerchantId: platform.id },
            context: caller.context,
          },
          manager,
        );

        const greeting = {
          email,
          firstName: input.owner.firstName,
          sellerName: seller.tradingName,
          platformName: platform.tradingName,
        };
        if (issued) {
          await this.notifier.sellerWelcome(
            { ...greeting, ...issued, reissued: false },
            manager,
          );
        } else {
          await this.notifier.sellerLinked(greeting, manager);
        }
        return { sellerId: seller.id, userId };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Lost a race: the same externalId, or the same email, at once.
        const existing = await this.byExternalId(
          this.dataSource.manager,
          caller.merchantId,
          input.externalId,
        );
        if (existing) {
          throw new SellerAlreadyRegisteredException(existing.id);
        }
        throw new SellerEmailUnavailableException();
      }
      throw error;
    }
    await this.contextService.bust(created.userId);
    return this.get(caller, created.sellerId);
  }

  async list(
    caller: MerchantCaller,
    query: { limit: number; cursor?: string; externalId?: string },
  ): Promise<CursorPage<SellerView>> {
    await this.platformOf(caller);
    const qb = this.dataSource.manager
      .getRepository(MerchantEntity)
      .createQueryBuilder('m')
      .where('m."platformMerchantId" = :platformId', {
        platformId: caller.merchantId,
      });
    if (query.externalId) {
      qb.andWhere('m."platformSellerRef" = :ref', { ref: query.externalId });
    }
    const position = decodeCursor(query.cursor);
    const created = cursorTime('m."createdAt"');
    if (position) {
      qb.andWhere(`(${created}, m.id) < (:t, :id)`, {
        t: position.t,
        id: position.id,
      });
    }
    const rows = await qb
      .orderBy(created, 'DESC')
      .addOrderBy('m.id', 'DESC')
      .limit(query.limit + 1)
      .getMany();
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const hasMore = rows.length > query.limit;
    return {
      items: await this.views(page),
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }

  async get(caller: MerchantCaller, sellerId: string): Promise<SellerView> {
    await this.platformOf(caller);
    const seller = await this.sellerOf(
      this.dataSource.manager,
      caller.merchantId,
      sellerId,
    );
    const [view] = await this.views([seller]);
    return view;
  }

  // A new one-time password by email, for a seller who never signed in
  // (lost the email, or it expired). The old one stops working.
  async resendCredentials(
    caller: MerchantCaller,
    sellerId: string,
  ): Promise<SellerView> {
    this.assertLive(caller);
    await this.dataSource.transaction(async (manager) => {
      const platform = await lockMerchant(manager, caller.merchantId);
      this.assertPlatform(platform);
      const seller = await this.sellerOf(manager, platform.id, sellerId);
      const owner = await this.ownerOf(manager, seller.id);
      const issued = owner
        ? await this.accounts.reissueTemporaryPassword(owner.userId, manager)
        : null;
      if (!owner || !issued) {
        throw new SellerAlreadySignedInException();
      }
      const [contact] = await this.userLookup.getContacts([owner.userId]);
      await this.notifier.sellerWelcome(
        {
          email: contact.email,
          firstName: contact.firstName,
          sellerName: seller.tradingName,
          platformName: platform.tradingName,
          temporaryPassword: issued.temporaryPassword,
          expiresAt: issued.expiresAt,
          reissued: true,
        },
        manager,
      );
      await this.audit.record(
        {
          actor: this.callerActor(caller),
          action: 'merchant.platform_seller_credentials_resent',
          merchantId: platform.id,
          target: { type: 'merchant', id: seller.id },
          context: caller.context,
        },
        manager,
      );
    });
    return this.get(caller, sellerId);
  }

  // What each seller cost the platform's wallet in a month (Lagos), from
  // the ledger: the per-seller breakdown of the platform's statement.
  async usage(caller: MerchantCaller, month: string): Promise<SellerUsage> {
    await this.platformOf(caller);
    const range = parseMonth(month);
    if (!range) {
      throw new InvalidStatementMonthException(month);
    }
    const rows = await this.dataSource.query<
      {
        sellerId: string;
        externalId: string;
        tradingName: string;
        parcels: number;
        chargedKobo: number;
        claimCreditsKobo: number;
      }[]
    >(
      `SELECT sm.id AS "sellerId", sm."platformSellerRef" AS "externalId",
              sm."tradingName",
              COUNT(DISTINCT e."shipmentId") FILTER (WHERE e.type = 'shipment_charge')::int
                AS parcels,
              COALESCE(-SUM(e."amountKobo") FILTER (
                WHERE e.type IN ('shipment_charge', 'shipment_adjustment', 'storage_fee')
              ), 0)::float8 AS "chargedKobo",
              COALESCE(SUM(e."amountKobo") FILTER (WHERE e.type = 'claim_credit'), 0)::float8
                AS "claimCreditsKobo"
         FROM wallet_entries e
         JOIN merchant_shipments s ON s.id = e."shipmentId"
         JOIN merchants sm ON sm.id = s."merchantId"
        WHERE e."merchantId" = $1 AND e.mode = $2
          AND sm."platformMerchantId" = $1
          AND e."createdAt" >= $3 AND e."createdAt" < $4
        GROUP BY sm.id
        ORDER BY "chargedKobo" DESC, sm.id`,
      [caller.merchantId, caller.mode, range.start, range.end],
    );
    const sum = (key: 'parcels' | 'chargedKobo' | 'claimCreditsKobo') =>
      rows.reduce((total, row) => total + Number(row[key]), 0);
    return {
      month,
      mode: caller.mode,
      sellers: rows.map((row) => ({
        ...row,
        parcels: Number(row.parcels),
        chargedKobo: Number(row.chargedKobo),
        claimCreditsKobo: Number(row.claimCreditsKobo),
      })),
      totals: {
        parcels: sum('parcels'),
        chargedKobo: sum('chargedKobo'),
        claimCreditsKobo: sum('claimCreditsKobo'),
      },
    };
  }

  private async views(sellers: MerchantEntity[]): Promise<SellerView[]> {
    if (sellers.length === 0) {
      return [];
    }
    const owners = await this.dataSource.manager.find(MerchantMemberEntity, {
      where: sellers.map((s) => ({
        merchantId: s.id,
        role: MerchantRole.OWNER,
      })),
    });
    const ownerOf = new Map(owners.map((m) => [m.merchantId, m.userId]));
    const userIds = owners.map((m) => m.userId);
    const contacts = new Map(
      (await this.userLookup.getContacts(userIds)).map((c) => [c.id, c]),
    );
    const states = await this.accounts.firstSignInStates(userIds);
    return sellers.map((seller) => {
      const userId = ownerOf.get(seller.id);
      const contact = userId ? contacts.get(userId) : undefined;
      const state = userId ? states.get(userId) : undefined;
      return {
        id: seller.id,
        externalId: seller.platformSellerRef ?? '',
        type: seller.type,
        status: seller.status,
        tradingName: seller.tradingName,
        owner: contact
          ? {
              firstName: contact.firstName,
              lastName: contact.lastName,
              email: contact.email,
            }
          : null,
        contactPhone: seller.contactPhone,
        address: {
          line1: seller.addressLine1,
          line2: seller.addressLine2,
          city: seller.city,
          state: seller.state,
        },
        storeUrl: seller.storeUrl,
        category: seller.category,
        account: {
          state: state?.pending ? 'awaiting_first_sign_in' : 'active',
          temporaryPasswordExpiresAt:
            state?.temporaryPasswordExpiresAt?.toISOString() ?? null,
        },
        createdAt: seller.createdAt.toISOString(),
      };
    });
  }

  private assertLive(caller: MerchantCaller): void {
    if (caller.mode !== 'live') {
      throw new LiveModeOnlyException(
        'Sellers get real Locoomo accounts, so they are registered with a live key. Test your integration on the staging environment.',
      );
    }
  }

  private assertPlatform(merchant: MerchantEntity): void {
    if (!merchant.isPlatform || merchant.status !== MerchantStatus.APPROVED) {
      throw new NotAPlatformException();
    }
  }

  private async platformOf(caller: MerchantCaller): Promise<MerchantEntity> {
    const platform = await this.dataSource.manager.findOneBy(MerchantEntity, {
      id: caller.merchantId,
    });
    if (!platform) {
      throw new EntityNotFoundException('Merchant', caller.merchantId);
    }
    // Listing stays open to a suspended platform (its sellers still exist);
    // registering does not.
    if (!platform.isPlatform) {
      throw new NotAPlatformException();
    }
    return platform;
  }

  private byExternalId(
    manager: EntityManager,
    platformId: string,
    externalId: string,
  ): Promise<MerchantEntity | null> {
    return manager.findOneBy(MerchantEntity, {
      platformMerchantId: platformId,
      platformSellerRef: externalId,
    });
  }

  private async sellerOf(
    manager: EntityManager,
    platformId: string,
    sellerId: string,
  ): Promise<MerchantEntity> {
    const seller = await manager.findOneBy(MerchantEntity, {
      id: sellerId,
      platformMerchantId: platformId,
    });
    if (!seller) {
      throw new EntityNotFoundException('Seller', sellerId);
    }
    return seller;
  }

  private ownerOf(
    manager: EntityManager,
    merchantId: string,
  ): Promise<MerchantMemberEntity | null> {
    return manager.findOneBy(MerchantMemberEntity, {
      merchantId,
      role: MerchantRole.OWNER,
    });
  }

  private callerActor(caller: MerchantCaller): AuditActor {
    return caller.via === 'api_key'
      ? { type: 'api_key', id: caller.keyId, role: null }
      : { type: 'user', id: caller.userId };
  }
}

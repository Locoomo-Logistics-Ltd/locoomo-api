import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThanOrEqual, Repository } from 'typeorm';
import { shouldRunBackgroundJobs } from '../../../common/process/background-jobs';
import { Env } from '../../../config/env.validation';
import { NodesService } from '../../nodes/application/nodes.service';
import { PaymentReferenceNotFoundException } from '../domain/exceptions/payment-reference-not-found.exception';
import {
  PAYMENT_INTENT_EARLY_RECHECK_AFTER_MS,
  PAYMENT_INTENT_EARLY_RECHECK_EVERY_MS,
  PAYMENT_INTENT_EXPIRY_POLL_INTERVAL_MS,
  PAYMENT_INTENT_NOT_FOUND_GRACE_MS,
} from '../domain/payment-intent.constants';
import { PaymentIntentStatus } from '../domain/payment-intent-status.enum';
import { PaymentIntentEntity } from '../infrastructure/entities/payment-intent.entity';
import type { PaymentVerificationResult } from '../domain/ports/payment-provider.port';
import { PaymentProviderRegistry } from '../infrastructure/payment-provider.registry';
import { ReconcilePaymentIntentService } from './reconcile-payment-intent.service';

const EXPIRY_BATCH_SIZE = 50;

// Sweeps PENDING PaymentIntents past their TTL. Two jobs in one pass:
// 1. Reconciliation — re-verify server-to-server before giving up, in case
//    the webhook simply never arrived (real networks drop things;  A recovered payment goes
//    through the exact same idempotency scope/key as the webhook handler,
//    so if the webhook shows up moments later it's a safe no-op.
// 2. Expiry — anything genuinely unpaid past its TTL is marked EXPIRED and
//    its Node capacity slot released, so abandoned checkouts don't hold a
//    slot hostage forever.
@Injectable()
export class ExpirePaymentIntentsService {
  private readonly logger = new Logger(ExpirePaymentIntentsService.name);
  // Same overlapping-run guard as OutboxPollerService — single in-process
  // instance today.
  private isPolling = false;

  constructor(
    @InjectRepository(PaymentIntentEntity)
    private readonly paymentIntents: Repository<PaymentIntentEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly nodesService: NodesService,
    private readonly paymentProviderRegistry: PaymentProviderRegistry,
    private readonly reconcilePaymentIntentService: ReconcilePaymentIntentService,
    @Inject(ConfigService)
    private readonly configService: ConfigService<Env, true>,
  ) {}

  // Same test-suite-skip precedent as OutboxPollerService — e2e tests call
  // poll() directly rather than letting this timer race real app boot.
  @Interval(PAYMENT_INTENT_EXPIRY_POLL_INTERVAL_MS)
  async handleInterval(): Promise<void> {
    if (!shouldRunBackgroundJobs(this.configService)) {
      return;
    }
    await this.poll();
  }

  async poll(): Promise<void> {
    if (this.isPolling) {
      return;
    }
    this.isPolling = true;

    try {
      const staleIntents = await this.paymentIntents.find({
        where: {
          status: PaymentIntentStatus.PENDING,
          expiresAt: LessThanOrEqual(new Date()),
        },
        order: { expiresAt: 'ASC' },
        take: EXPIRY_BATCH_SIZE,
      });

      for (const intent of staleIntents) {
        await this.processStaleIntent(intent);
      }
      await this.recheckRecent();
    } finally {
      this.isPolling = false;
    }
  }

  // PENDING intents still inside their window: ask the provider from a
  // minute old, every couple of minutes, so a payment whose webhook went
  // astray is confirmed within minutes even if the payer closed the page
  // (rather than at expiry). Never expires anything.
  private async recheckRecent(now = new Date()): Promise<void> {
    const due = await this.paymentIntents
      .createQueryBuilder('i')
      .where('i.status = :pending', { pending: PaymentIntentStatus.PENDING })
      .andWhere('i."providerReference" IS NOT NULL')
      .andWhere('i."expiresAt" > :now', { now })
      .andWhere('i."createdAt" <= :old', {
        old: new Date(now.getTime() - PAYMENT_INTENT_EARLY_RECHECK_AFTER_MS),
      })
      .andWhere(
        '(i."lastReconciledAt" IS NULL OR i."lastReconciledAt" <= :recent)',
        {
          recent: new Date(
            now.getTime() - PAYMENT_INTENT_EARLY_RECHECK_EVERY_MS,
          ),
        },
      )
      .orderBy('i."createdAt"', 'ASC')
      .take(EXPIRY_BATCH_SIZE)
      .getMany();
    for (const intent of due) {
      await this.paymentIntents.update(intent.id, { lastReconciledAt: now });
      try {
        const verification = await this.paymentProviderRegistry
          .get(intent.provider)
          .verify(intent.providerReference as string);
        if (
          await this.reconcilePaymentIntentService.confirmIfPaid(
            intent,
            verification,
          )
        ) {
          this.logger.log(
            `Confirmed intent ${intent.id} by re-verifying (no webhook yet)`,
          );
        }
      } catch (error) {
        // Not paid yet, unknown to the provider, or the provider is down:
        // the next pass (or expiry) asks again.
        this.logger.debug(
          `Early re-check of intent ${intent.id} inconclusive: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  private async processStaleIntent(intent: PaymentIntentEntity): Promise<void> {
    const skipExpiry = await this.tryRecover(intent);
    if (skipExpiry) {
      return;
    }

    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(PaymentIntentEntity);
      // Re-read inside the transaction — a webhook may have processed this
      // intent concurrently between the batch query above and now.
      const fresh = await repo.findOneBy({ id: intent.id });
      if (!fresh || fresh.status !== PaymentIntentStatus.PENDING) {
        return;
      }

      fresh.status = PaymentIntentStatus.EXPIRED;
      await repo.save(fresh);
      await this.nodesService.releaseCapacitySlot(fresh.originNodeId, manager);
    });
  }

  // Returns true when the caller should NOT expire this intent yet: either
  // it turned out to actually be paid and was just recovered, or the
  // provider was unreachable and we'd rather retry next poll than expire an
  // intent prematurely on our own infrastructure's account. Returns false
  // only when the provider was reachable and confirms it's genuinely unpaid,
  // or has reported the reference missing for longer than the grace period
  // — the caller is then safe to expire it.
  private async tryRecover(intent: PaymentIntentEntity): Promise<boolean> {
    if (!intent.providerReference) {
      return false;
    }

    const provider = this.paymentProviderRegistry.get(intent.provider);
    let verification: PaymentVerificationResult;
    try {
      verification = await provider.verify(intent.providerReference);
    } catch (error) {
      if (
        error instanceof PaymentReferenceNotFoundException &&
        Date.now() - intent.expiresAt.getTime() >=
          PAYMENT_INTENT_NOT_FOUND_GRACE_MS
      ) {
        this.logger.warn(
          `Expiring intent ${intent.id}: provider has no such reference`,
        );
        return false;
      }
      this.logger.warn(
        `Reconciliation verify failed for intent ${intent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return true; // treat as "not resolved yet" — don't expire, retry next poll
    }

    return this.reconcilePaymentIntentService.confirmIfPaid(
      intent,
      verification,
    );
  }
}

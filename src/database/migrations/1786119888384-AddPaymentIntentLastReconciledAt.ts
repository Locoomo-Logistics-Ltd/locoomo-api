import { MigrationInterface, QueryRunner } from 'typeorm';

// Pending checkouts are re-verified with Paystack from a minute old (not
// only once expired), at most every couple of minutes each: this records
// the last check.
export class AddPaymentIntentLastReconciledAt1786119888384 implements MigrationInterface {
  name = 'AddPaymentIntentLastReconciledAt1786119888384';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_intents" ADD "lastReconciledAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_intents" DROP COLUMN "lastReconciledAt"`,
    );
  }
}

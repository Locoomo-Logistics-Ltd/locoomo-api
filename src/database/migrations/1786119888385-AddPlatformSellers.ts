import { MigrationInterface, QueryRunner } from 'typeorm';

// Platform partners (e-commerce platforms such as Bumpa) register their
// sellers through the API. Each seller is a merchant of its own, linked to
// the platform, with a Locoomo account created on registration. The owner
// gets a one-time password by email and must choose their own password on
// first sign-in (users."temporaryPasswordExpiresAt" set = still temporary).
export class AddPlatformSellers1786119888385 implements MigrationInterface {
  name = 'AddPlatformSellers1786119888385';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "merchants" ADD "isPlatform" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" ADD "platformMerchantId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" ADD "platformSellerRef" character varying(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" ADD CONSTRAINT "FK_merchants_platform" FOREIGN KEY ("platformMerchantId") REFERENCES "merchants"("id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" ADD CONSTRAINT "CHK_merchants_platform_seller" CHECK (("platformMerchantId" IS NULL) = ("platformSellerRef" IS NULL))`,
    );
    // One seller per platform reference; also the platform's seller list
    // (newest first).
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_merchants_platform_seller_ref" ON "merchants" ("platformMerchantId", "platformSellerRef") WHERE "platformMerchantId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_merchants_platform_created" ON "merchants" ("platformMerchantId", "createdAt" DESC, "id" DESC) WHERE "platformMerchantId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "temporaryPasswordExpiresAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "temporaryPasswordExpiresAt"`,
    );
    await queryRunner.query(`DROP INDEX "IDX_merchants_platform_created"`);
    await queryRunner.query(`DROP INDEX "UQ_merchants_platform_seller_ref"`);
    await queryRunner.query(
      `ALTER TABLE "merchants" DROP CONSTRAINT "CHK_merchants_platform_seller"`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" DROP CONSTRAINT "FK_merchants_platform"`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" DROP COLUMN "platformSellerRef"`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchants" DROP COLUMN "platformMerchantId"`,
    );
    await queryRunner.query(`ALTER TABLE "merchants" DROP COLUMN "isPlatform"`);
  }
}

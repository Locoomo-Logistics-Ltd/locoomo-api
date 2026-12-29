import { MigrationInterface, QueryRunner } from 'typeorm';

// Seller Nodes: a platform partner registers its seller's shop as a Node
// (nodes."merchantId" = the seller). There is no Node staff there, so a
// courier collects with a pickup code the seller reads out
// (handoff code type seller_pickup).
export class AddSellerNodes1786119888386 implements MigrationInterface {
  name = 'AddSellerNodes1786119888386';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "nodes" ADD "merchantId" uuid`);
    await queryRunner.query(
      `ALTER TABLE "nodes" ADD CONSTRAINT "FK_nodes_merchant" FOREIGN KEY ("merchantId") REFERENCES "merchants"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_nodes_merchant" ON "nodes" ("merchantId") WHERE "merchantId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."nodes_onboardingtype_enum" ADD VALUE IF NOT EXISTS 'platform_seller'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."handoff_code_type_enum" ADD VALUE IF NOT EXISTS 'seller_pickup'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres can't drop enum values; rebuild the types without them.
    await queryRunner.query(
      `DELETE FROM "handoff_codes" WHERE "type" = 'seller_pickup'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."handoff_code_type_enum" RENAME TO "handoff_code_type_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."handoff_code_type_enum" AS ENUM('rider_pickup', 'rider_arrival', 'receiver_collection', 'sender_collection')`,
    );
    await queryRunner.query(
      `ALTER TABLE "handoff_codes" ALTER COLUMN "type" TYPE "public"."handoff_code_type_enum" USING "type"::text::"public"."handoff_code_type_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."handoff_code_type_enum_old"`);

    await queryRunner.query(
      `UPDATE "nodes" SET "onboardingType" = 'portal' WHERE "onboardingType" = 'platform_seller'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."nodes_onboardingtype_enum" RENAME TO "nodes_onboardingtype_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."nodes_onboardingtype_enum" AS ENUM('field_recruited', 'warm_lead', 'chain_partner', 'franchise', 'portal')`,
    );
    await queryRunner.query(
      `ALTER TABLE "nodes" ALTER COLUMN "onboardingType" TYPE "public"."nodes_onboardingtype_enum" USING "onboardingType"::text::"public"."nodes_onboardingtype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."nodes_onboardingtype_enum_old"`,
    );

    await queryRunner.query(`DROP INDEX "IDX_nodes_merchant"`);
    await queryRunner.query(
      `ALTER TABLE "nodes" DROP CONSTRAINT "FK_nodes_merchant"`,
    );
    await queryRunner.query(`ALTER TABLE "nodes" DROP COLUMN "merchantId"`);
  }
}

import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261226140009 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "product_gift_card_setting" ("id" text not null, "accepts_gift_cards" boolean not null default true, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_gift_card_setting_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_product_gift_card_setting_deleted_at" ON "product_gift_card_setting" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "product_gift_card_setting" cascade;`);
  }

}

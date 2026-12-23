-- CreateTable
CREATE TABLE "notifications"."telegram_link_tokens" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "chat_id" TEXT,
    "channel_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_link_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_link_tokens_token_hash_key" ON "notifications"."telegram_link_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "telegram_link_tokens_owner_id_project_id_created_at_idx" ON "notifications"."telegram_link_tokens"("owner_id", "project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "channels_one_telegram_per_project" ON "notifications"."channels"("project_id", "owner_id") WHERE ("type" = 'telegram');

-- AddForeignKey
ALTER TABLE "notifications"."telegram_link_tokens" ADD CONSTRAINT "telegram_link_tokens_project_id_owner_id_fkey" FOREIGN KEY ("project_id", "owner_id") REFERENCES "notifications"."project_ownership"("project_id", "owner_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- CreateEnum
CREATE TYPE "notifications"."channel_type" AS ENUM ('email', 'telegram');

-- CreateEnum
CREATE TYPE "notifications"."delivery_status" AS ENUM ('sending', 'sent', 'failed');

-- CreateTable
CREATE TABLE "notifications"."project_ownership" (
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,

    CONSTRAINT "project_ownership_pkey" PRIMARY KEY ("project_id")
);

-- CreateTable
CREATE TABLE "notifications"."channels" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "type" "notifications"."channel_type" NOT NULL,
    "settings" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "disabled_reason" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications"."deliveries" (
    "id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "incident_id" UUID,
    "event_type" TEXT NOT NULL,
    "status" "notifications"."delivery_status" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_ownership_project_id_owner_id_key" ON "notifications"."project_ownership"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "channels_project_id_owner_id_enabled_idx" ON "notifications"."channels"("project_id", "owner_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_incident_id_channel_id_event_type_key" ON "notifications"."deliveries"("incident_id", "channel_id", "event_type");

-- AddForeignKey
ALTER TABLE "notifications"."channels" ADD CONSTRAINT "channels_project_id_owner_id_fkey" FOREIGN KEY ("project_id", "owner_id") REFERENCES "notifications"."project_ownership"("project_id", "owner_id") ON DELETE CASCADE ON UPDATE RESTRICT;

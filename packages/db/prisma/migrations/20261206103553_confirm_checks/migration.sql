-- AlterTable
ALTER TABLE "monitoring"."check_results" ADD COLUMN     "is_recheck" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "publish_event" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "monitoring"."monitor_config" (
    "monitor_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "enabled" BOOLEAN NOT NULL,

    CONSTRAINT "monitor_config_pkey" PRIMARY KEY ("monitor_id")
);

-- CreateTable
CREATE TABLE "monitoring"."check_confirmations" (
    "monitor_id" UUID NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "first_failed" BOOLEAN NOT NULL DEFAULT false,
    "second_failed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "check_confirmations_pkey" PRIMARY KEY ("monitor_id")
);

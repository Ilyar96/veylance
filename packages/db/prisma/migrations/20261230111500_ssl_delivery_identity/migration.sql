-- AlterTable
ALTER TABLE "notifications"."deliveries" ADD COLUMN "fingerprint" TEXT,
ADD COLUMN "monitor_id" UUID,
ADD COLUMN "threshold" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_monitor_id_fingerprint_threshold_channel_id_key" ON "notifications"."deliveries"("monitor_id", "fingerprint", "threshold", "channel_id");

-- AlterTable
ALTER TABLE "monitoring"."check_results" ADD COLUMN     "execution_id" TEXT;

-- CreateIndex
CREATE INDEX "check_results_monitor_id_execution_id_idx" ON "monitoring"."check_results"("monitor_id", "execution_id");

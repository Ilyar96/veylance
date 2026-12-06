-- CreateTable
CREATE TABLE "monitoring"."check_results" (
    "monitor_id" UUID NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "status_code" INTEGER,
    "dns_ms" DOUBLE PRECISION NOT NULL,
    "tcp_ms" DOUBLE PRECISION,
    "tls_ms" DOUBLE PRECISION,
    "ttfb_ms" DOUBLE PRECISION,
    "total_ms" DOUBLE PRECISION NOT NULL,
    "error" TEXT,

    CONSTRAINT "check_results_pkey" PRIMARY KEY ("monitor_id","checked_at")
);

-- CreateTable
CREATE TABLE "monitoring"."monitor_state" (
    "monitor_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "monitor_state_pkey" PRIMARY KEY ("monitor_id")
);

-- CreateIndex
CREATE INDEX "monitor_state_owner_id_project_id_idx" ON "monitoring"."monitor_state"("owner_id", "project_id");

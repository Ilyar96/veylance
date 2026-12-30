-- CreateTable
CREATE TABLE "monitoring"."ssl_certificates" (
    "monitor_id" UUID NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "issuer" JSONB,
    "subject" JSONB,
    "alt_names" TEXT[],
    "valid_from" TIMESTAMPTZ(3),
    "valid_to" TIMESTAMPTZ(3),
    "fingerprint" TEXT,
    "chain" JSONB,
    "trust_error" TEXT,
    "last_error" TEXT,

    CONSTRAINT "ssl_certificates_pkey" PRIMARY KEY ("monitor_id")
);

-- CreateTable
CREATE TABLE "monitoring"."ssl_expiry_events" (
    "monitor_id" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "ssl_expiry_events_pkey" PRIMARY KEY ("monitor_id","fingerprint","threshold")
);

-- CreateIndex
CREATE INDEX "ssl_expiry_events_monitor_id_published_at_idx" ON "monitoring"."ssl_expiry_events"("monitor_id", "published_at");

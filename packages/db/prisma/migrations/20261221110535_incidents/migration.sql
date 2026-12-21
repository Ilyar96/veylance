-- CreateTable
CREATE TABLE "incidents"."incidents" (
    "id" UUID NOT NULL,
    "monitor_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "monitor_name" TEXT NOT NULL,
    "monitor_url" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by" UUID,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents"."incident_events" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "incident_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents"."processed_checks" (
    "monitor_id" UUID NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "notification" JSONB,

    CONSTRAINT "processed_checks_pkey" PRIMARY KEY ("monitor_id","checked_at")
);

-- CreateIndex
CREATE UNIQUE INDEX "incidents_one_open_per_monitor" ON "incidents"."incidents"("monitor_id") WHERE ("resolved_at" IS NULL);

-- CreateIndex
CREATE INDEX "incident_events_incident_id_created_at_idx" ON "incidents"."incident_events"("incident_id", "created_at");

-- AddForeignKey
ALTER TABLE "incidents"."incident_events" ADD CONSTRAINT "incident_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"."incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

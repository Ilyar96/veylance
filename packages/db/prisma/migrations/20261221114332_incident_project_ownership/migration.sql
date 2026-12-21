BEGIN;

LOCK TABLE "projects"."projects" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "incidents"."project_ownership" (
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,

    CONSTRAINT "project_ownership_pkey" PRIMARY KEY ("project_id")
);

-- CreateIndex
CREATE INDEX "incidents_owner_id_project_id_started_at_id_idx" ON "incidents"."incidents"("owner_id", "project_id", "started_at", "id");

CREATE FUNCTION "incidents"."sync_project_ownership"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        DELETE FROM "incidents"."project_ownership";
        RETURN NULL;
    ELSIF TG_OP = 'DELETE' THEN
        DELETE FROM "incidents"."project_ownership" WHERE "project_id" = OLD."id";
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD."id" <> NEW."id" THEN
        DELETE FROM "incidents"."project_ownership" WHERE "project_id" = OLD."id";
    END IF;
    INSERT INTO "incidents"."project_ownership" ("project_id", "owner_id")
    VALUES (NEW."id", NEW."owner_id")
    ON CONFLICT ("project_id") DO UPDATE SET "owner_id" = EXCLUDED."owner_id";
    RETURN NEW;
END;
$$;

CREATE TRIGGER "sync_incident_project_ownership"
AFTER INSERT OR UPDATE OF "id", "owner_id" OR DELETE ON "projects"."projects"
FOR EACH ROW EXECUTE FUNCTION "incidents"."sync_project_ownership"();

CREATE TRIGGER "truncate_incident_project_ownership"
AFTER TRUNCATE ON "projects"."projects"
FOR EACH STATEMENT EXECUTE FUNCTION "incidents"."sync_project_ownership"();

INSERT INTO "incidents"."project_ownership" ("project_id", "owner_id")
SELECT "id", "owner_id" FROM "projects"."projects";

COMMIT;

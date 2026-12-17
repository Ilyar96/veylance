BEGIN;

LOCK TABLE "projects"."projects", "projects"."monitors" IN SHARE ROW EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "monitoring"."project_ownership" (
    "project_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,

    CONSTRAINT "project_ownership_pkey" PRIMARY KEY ("project_id")
);

-- CreateTable
CREATE TABLE "monitoring"."monitor_ownership" (
    "monitor_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,

    CONSTRAINT "monitor_ownership_pkey" PRIMARY KEY ("monitor_id")
);

-- CreateIndex
CREATE INDEX "project_ownership_owner_id_idx" ON "monitoring"."project_ownership"("owner_id");

-- CreateIndex
CREATE INDEX "monitor_ownership_project_id_idx" ON "monitoring"."monitor_ownership"("project_id");

CREATE FUNCTION "monitoring"."sync_project_ownership"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        DELETE FROM "monitoring"."monitor_ownership";
        DELETE FROM "monitoring"."project_ownership";
        RETURN NULL;
    ELSIF TG_OP = 'DELETE' THEN
        DELETE FROM "monitoring"."project_ownership" WHERE "project_id" = OLD."id";
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD."id" <> NEW."id" THEN
        DELETE FROM "monitoring"."project_ownership" WHERE "project_id" = OLD."id";
    END IF;
    INSERT INTO "monitoring"."project_ownership" ("project_id", "owner_id")
    VALUES (NEW."id", NEW."owner_id")
    ON CONFLICT ("project_id") DO UPDATE SET "owner_id" = EXCLUDED."owner_id";
    RETURN NEW;
END;
$$;

CREATE FUNCTION "monitoring"."sync_monitor_ownership"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        DELETE FROM "monitoring"."monitor_ownership";
        RETURN NULL;
    ELSIF TG_OP = 'DELETE' THEN
        DELETE FROM "monitoring"."monitor_ownership" WHERE "monitor_id" = OLD."id";
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD."id" <> NEW."id" THEN
        DELETE FROM "monitoring"."monitor_ownership" WHERE "monitor_id" = OLD."id";
    END IF;
    INSERT INTO "monitoring"."monitor_ownership" ("monitor_id", "project_id")
    VALUES (NEW."id", NEW."project_id")
    ON CONFLICT ("monitor_id") DO UPDATE SET "project_id" = EXCLUDED."project_id";
    RETURN NEW;
END;
$$;

CREATE TRIGGER "sync_project_ownership"
AFTER INSERT OR UPDATE OF "id", "owner_id" OR DELETE ON "projects"."projects"
FOR EACH ROW EXECUTE FUNCTION "monitoring"."sync_project_ownership"();

CREATE TRIGGER "truncate_project_ownership"
AFTER TRUNCATE ON "projects"."projects"
FOR EACH STATEMENT EXECUTE FUNCTION "monitoring"."sync_project_ownership"();

CREATE TRIGGER "sync_monitor_ownership"
AFTER INSERT OR UPDATE OF "id", "project_id" OR DELETE ON "projects"."monitors"
FOR EACH ROW EXECUTE FUNCTION "monitoring"."sync_monitor_ownership"();

CREATE TRIGGER "truncate_monitor_ownership"
AFTER TRUNCATE ON "projects"."monitors"
FOR EACH STATEMENT EXECUTE FUNCTION "monitoring"."sync_monitor_ownership"();

INSERT INTO "monitoring"."project_ownership" ("project_id", "owner_id")
SELECT "id", "owner_id" FROM "projects"."projects";

INSERT INTO "monitoring"."monitor_ownership" ("monitor_id", "project_id")
SELECT "id", "project_id" FROM "projects"."monitors";

COMMIT;

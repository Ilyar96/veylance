BEGIN;
LOCK TABLE projects.projects IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION notifications.sync_project_ownership() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        DELETE FROM notifications.project_ownership;
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.id = NEW.id AND OLD.owner_id = NEW.owner_id THEN
        RETURN NEW;
    END IF;
    IF TG_OP <> 'INSERT' THEN
        DELETE FROM notifications.project_ownership WHERE project_id = OLD.id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
        INSERT INTO notifications.project_ownership (project_id, owner_id)
        VALUES (NEW.id, NEW.owner_id);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER sync_notification_project_ownership
AFTER INSERT OR UPDATE OF id, owner_id OR DELETE ON projects.projects
FOR EACH ROW EXECUTE FUNCTION notifications.sync_project_ownership();

CREATE TRIGGER truncate_notification_project_ownership
AFTER TRUNCATE ON projects.projects
FOR EACH STATEMENT EXECUTE FUNCTION notifications.sync_project_ownership();

INSERT INTO notifications.project_ownership (project_id, owner_id)
SELECT id, owner_id FROM projects.projects;
COMMIT;
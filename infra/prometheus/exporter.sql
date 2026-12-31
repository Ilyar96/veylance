\getenv exporter_password POSTGRES_EXPORTER_PASSWORD
SELECT format('CREATE ROLE veylance_exporter LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT PASSWORD %L; COMMENT ON ROLE veylance_exporter IS ''Veylance observability exporter''', :'exporter_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'veylance_exporter') \gexec
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'veylance_exporter'
      AND (shobj_description(oid, 'pg_authid') IS DISTINCT FROM 'Veylance observability exporter'
           OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR NOT rolinherit
           OR EXISTS (
             SELECT 1 FROM pg_auth_members membership
             JOIN pg_roles granted_role ON granted_role.oid = membership.roleid
             WHERE membership.member = pg_roles.oid AND granted_role.rolname <> 'pg_monitor'
           ))
  ) THEN
    RAISE EXCEPTION 'Existing veylance_exporter role is not the expected observability role';
  END IF;
END
$$;
SELECT format('ALTER ROLE veylance_exporter PASSWORD %L', :'exporter_password') \gexec
GRANT pg_monitor TO veylance_exporter;

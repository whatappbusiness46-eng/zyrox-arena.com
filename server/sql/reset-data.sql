-- ZYROX ARENA: clear all application data while keeping database tables/schema.
-- PostgreSQL only. Run only after taking a backup.
--
-- By default this clears tables in the "public" schema.
-- Migration metadata tables are intentionally preserved so your app's
-- migration system does not mistakenly try to recreate existing tables.

BEGIN;

DO $$
DECLARE
    tbl RECORD;
BEGIN
    FOR tbl IN
        SELECT schemaname, tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename NOT IN (
              'schema_migrations',
              'knex_migrations',
              'knex_migrations_lock',
              '_prisma_migrations',
              'SequelizeMeta',
              'typeorm_migrations'
          )
    LOOP
        EXECUTE format(
            'TRUNCATE TABLE %I.%I RESTART IDENTITY CASCADE',
            tbl.schemaname,
            tbl.tablename
        );
    END LOOP;
END
$$;

COMMIT;

-- Verify remaining row counts manually in your database dashboard.

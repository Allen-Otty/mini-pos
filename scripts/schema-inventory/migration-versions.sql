-- Optional: only if catalog inspection confirms this Supabase metadata table and version column exist.
-- Do not select statements or other migration payload columns.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='3s';
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;
ROLLBACK;

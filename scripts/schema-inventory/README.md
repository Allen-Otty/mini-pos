# Read-only schema inventory

These files are inspection scripts, NOT migrations. Do not put them under supabase/migrations.
No database was contacted when preparing them.

## Operator procedure

1. Prefer an isolated staging database restored from a sanitized schema-only export.
2. Confirm the database host and database name privately before connecting. Use a least-privileged, explicitly authorized inspection account. Do not share a connection URL or password in GitHub, chat, or a shell command history.
3. In psql, using a locally configured connection service (example name dogo_staging), run:

```sh
umask 077
mkdir -p "$HOME/dogo-schema-private"
psql "service=dogo_staging" -X -v ON_ERROR_STOP=1 -f scripts/schema-inventory/catalog.sql > "$HOME/dogo-schema-private/catalog.txt"
```

4. Review the catalog output privately. Defaults, view definitions, ACLs, policies, and object names can reveal sensitive information. Obtain explicit authorization before collecting routine bodies:

```sh
psql "service=dogo_staging" -X -v ON_ERROR_STOP=1 -f scripts/schema-inventory/routine-definitions.sql > "$HOME/dogo-schema-private/routines.txt"
```

5. If the Supabase migration metadata relation and version column exist (inspect via catalog or administrator), optionally run:

```sh
psql "service=dogo_staging" -X -v ON_ERROR_STOP=1 -f scripts/schema-inventory/migration-versions.sql > "$HOME/dogo-schema-private/versions.txt"
```

The SQL uses read-only transactions, local timeouts and rollback. No table data is selected except the optional migration version metadata. No application routine is invoked. Catalog visibility may be incomplete for a restricted role; note the inspection role. Do not bypass permissions.

For Supabase SQL Editor use one file at a time in an explicitly authorized environment; psql is preferred for retaining every result set. Do not execute the existing migration directory as a substitute for inventory.

## Deliverables and redaction

- catalog.sql: public relations, columns, constraints, indexes, RLS (public/storage), triggers, routine identities/ACLs, effective common role grants, views, enums, extension list, core object presence.
- routine-definitions.sql: all public routine definitions, opt-in only; inspect and remove embedded secrets before sharing.
- migration-versions.sql: optional metadata version list; no migration bodies.
- repository-migrations.tsv: exact Git blob inventory of the pinned Phase 1 revision.

Do not commit outputs or exports to this public repository. Keep them outside the checkout and share only a sanitized copy via a secure channel. No API keys, credentials, PII, transaction rows, raw provider callbacks or authentication records are needed. If an export is incomplete, document missing objects rather than guessing.

## Parity checks

Compare all overloads, function definitions, ACLs, table definitions and constraints; match migration versions by content/meaning, not only filename. In particular inspect process_sale, process_sale_offline, ensure_unique_receipt, current_business_id, is_platform_admin, business_is_active, stock_is_manager, sale-item/stock triggers and subscription payment functions. Obtain missing deployed Edge Function source separately with secrets removed. A successful catalog export alone is not evidence of tested RLS or payment behavior.

Scripts are prepared but have not been executed against PostgreSQL in this task.

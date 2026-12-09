# Database migrations

`npm run db:setup` brings a new database to the current schema, roles and
settings, so a fresh install needs no migration. A migration is only for a
change to data that **already exists** in a running installation — a field
renamed, a value remapped, a permission revoked from stored roles.

There are none yet. Migrations 001–025 converted pre-release data; the
databases were recreated with `db:setup`, and their scripts live in git history
(before the "fresh-install" restructuring).

## Commands

```bash
npm run db:migrate:status                        # applied / satisfied / pending
npm run db:migrate                               # dry run of every pending migration
npm run db:migrate -- --apply                    # apply them, in filename order
npm run db:migrate -- --apply --confirm-production   # the same on NODE_ENV=production
```

- **Dry run by default.** Nothing is written without `--apply`.
- **Production guard.** With `NODE_ENV=production` every command refuses
  without `--confirm-production`. Take a backup and review the dry run first.
- **Recorded.** Each applied migration is written to `MigrationState`
  (`mode: 'applied'`, rows changed, summary) and to the audit trail before the
  next one starts. Applied migrations are skipped on later runs.
- **Stops on the first failure.** Later migrations are not attempted; fix the
  cause and re-run (the failed one is still pending).
- **Requires `db:setup`.** The runner refuses a database that has not been set
  up. On a fresh database `db:setup` records every migration already on disk as
  `satisfied-at-setup` (there is nothing for it to change), so `db:migrate`
  never runs an old migration against new data.

## Writing one

Copy `_template.mjs` to `NNN-short-name.mjs` with the next free three-digit
number. Files starting with `_` are never run.

```js
export const description = 'What changes, for which rows, and why.';

export async function up({ dryRun, log }) {
  // plan; log each row; write only when !dryRun
  return { changed: 3, summary: '3 clients converted' };
}
```

Rules:

1. Write only when `dryRun` is false, and have the dry run report exactly what
   the apply would change.
2. Idempotent: a second run on the same data changes nothing.
3. Never invent a value. Rows that cannot be converted are listed and the
   migration throws (writing nothing) so a person decides.
4. Keep what you overwrite when it cannot be derived again (a backup field, or
   the values in the summary), so a follow-up migration can undo it.
5. Deploy code that works with both the old and new shape first; the
   migration runs after the deploy.
6. If the change also affects new installs (a new permission, a new setting),
   change `src/config/permissions.js` or `settings.defaults.js` as well:
   `db:setup` is what a fresh database gets. A permission KEY that is new to
   the code is granted to existing roles by the next `db:setup` (see
   `src/db/setup.js`); revoking or remapping one needs a migration.
7. Add a test: see `tests/verify-db-commands.mjs` for how the runner is
   exercised against a temporary migrations directory.

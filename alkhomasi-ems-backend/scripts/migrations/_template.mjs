/**
 * TEMPLATE — copy to `NNN-short-name.mjs` (next free number, three digits) and
 * fill in. The runner skips files starting with `_`, so this one never runs.
 *
 * Rules (scripts/migrations/README.md):
 *   - Write ONLY when `dryRun` is false. The dry run must report exactly what
 *     the apply would change.
 *   - Idempotent: a second run on the same data changes nothing.
 *   - Never invent a value. Rows that cannot be converted are listed and the
 *     migration throws (nothing written) so a person decides.
 *   - Keep what you overwrite when the change is not derivable (a backup field
 *     or the audit row) so it can be undone by a follow-up migration.
 *   - Return { changed, summary }: recorded in MigrationState and the audit trail.
 *   - The code must already work with BOTH shapes of the data: the API is
 *     deployed before the migration runs.
 */
import { Employee } from '../../src/models/employee.model.js';

export const description = 'Example: what changes, for which rows, and why.';

export async function up({ dryRun, log }) {
  const rows = await Employee.find({ /* rows still in the old shape */ }).select('_id employeeCode').lean();
  for (const row of rows) log(`${row.employeeCode}: would change`);
  if (!dryRun) {
    // await Employee.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { /* new shape */ } });
  }
  return { changed: rows.length, summary: `${rows.length} employee(s) converted` };
}

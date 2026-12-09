import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/**
 * What has been done to this database, recorded rather than remembered: a
 * database with no record of a change is indistinguishable from one that never
 * had it.
 *
 * One document per migration in `scripts/migrations/` (written by
 * `npm run db:migrate -- --apply`, or by `db:setup` on a fresh database, where
 * there is nothing for an existing migration to change), plus one `db-setup`
 * document written by every `npm run db:setup`.
 */
const migrationStateSchema = new mongoose.Schema(
  {
    /** The migration's filename stem, e.g. '001-example', or 'db-setup'. */
    migrationId: { type: String, required: true, unique: true, trim: true },
    /**
     * 'applied'            — the migration ran against this database.
     * 'satisfied-at-setup' — db:setup found a fresh database; there was nothing
     *                        for it to change, and it has NOT been executed.
     * 'setup'              — the db:setup record itself.
     */
    mode: { type: String, required: true, enum: ['applied', 'satisfied-at-setup', 'setup'] },
    /** Why, in words. Stored so a later reader does not have to infer it. */
    reason: { type: String, default: '' },
    appliedAt: { type: Date, default: Date.now },
    rowsAffected: { type: Number, default: 0 },
    /** db:setup: the permission keys known at the last run, run count, first run. */
    details: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

migrationStateSchema.plugin(toJSONPlugin);

export const MigrationState = mongoose.model('MigrationState', migrationStateSchema);
export default MigrationState;

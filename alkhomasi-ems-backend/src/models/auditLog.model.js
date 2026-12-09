import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import {
  IMMUTABLE_QUERY_OPS,
  DUAL_SCOPE_OPS,
  refuseMutation,
  refuseResave,
} from './auditImmutability.js';

/**
 * Append-only trail of state-changing actions.
 *
 * "Append-only" here is enforced by the MODEL, not merely by the absence of a
 * mutating route. No POST/PATCH/DELETE endpoint exists for this collection, but
 * that only says the HTTP surface is read-only — it says nothing about service
 * code, a script, or a future module calling `AuditLog.updateOne(...)`
 * directly. The hooks at the bottom of this file close that gap: every mongoose
 * update and delete path throws, so a user cannot modify their own audit
 * history and neither can anyone else through the ORM.
 *
 * Two limits worth stating plainly rather than leaving implied:
 *   - this is application-level, not storage-level. A direct driver call that
 *     bypasses mongoose, or anyone with database credentials, is unaffected.
 *     True immutability needs a write-once store or a restricted Mongo role
 *     granting only `insert` and `find` on this collection.
 *   - authorised retention deletion (§14) does not exist yet. When it is built
 *     it must add an explicit, narrowly-scoped exception HERE, and write its
 *     own audit entry recording the purge — not bypass these hooks.
 */
const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorName: { type: String, default: 'System' },
    actorRole: { type: String, default: '' },
    // Employee code of the actor, denormalised so an audit row stays readable
    // after the user record is renamed or deactivated.
    actorEmployeeId: { type: String, default: '', index: true },
    action: { type: String, required: true, index: true },
    module: { type: String, required: true, index: true },
    // Route or screen the action was performed from (§3), e.g. '/employees'.
    page: { type: String, default: '' },
    entityType: { type: String, default: '' },
    entityId: { type: String, default: '' },
    description: { type: String, default: '' },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info', index: true },
    // Field-level diff. Sensitive fields are reduced to { changed: true } by
    // audit.service.redactChanges before they reach this path.
    changes: { type: mongoose.Schema.Types.Mixed, default: null },
    ipAddress: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    // Derived from userAgent at write time by utils/userAgent.js.
    browser: { type: String, default: '' },
    operatingSystem: { type: String, default: '' },
    deviceType: { type: String, default: '' },
    requestId: { type: String, default: '' },
    status: { type: String, enum: ['Success', 'Failure'], default: 'Success' },
    // Machine-readable cause for status 'Failure' (UNKNOWN_EMAIL,
    // BAD_PASSWORD, ACCOUNT_LOCKED, ACCOUNT_DEACTIVATED, PERMISSION_DENIED…).
    // Never holds a submitted credential.
    failureReason: { type: String, default: '', index: true },

    /*
     * LEGAL HOLD — declared now, written by nothing yet.
     *
     * This is not premature scaffolding, it is the specific bug this codebase
     * has already shipped four times. Mongoose `strict: true` silently DROPS a
     * path the schema does not declare: no error, no warning, the write
     * succeeds and the field is simply absent. That is how `employeeCount`,
     * `aadhaarLast4`, the trainee fields and six AuditLog fields all went
     * missing.
     *
     * If the field were added later alongside the code that sets it, there is a
     * window — one deploy, one hotfix, one script run against an older build —
     * in which `legalHold: true` is accepted and discarded, and a row under
     * hold looks exactly like a row that is not. Retention is the one place
     * where that particular silent drop is unrecoverable, so the path exists
     * before anything can write to it.
     *
     * The retention preview already reads it and reports held rows separately,
     * so the day something sets it, the number moves.
     */
    legalHold: { type: Boolean, default: false },
    legalHoldReason: { type: String, default: '' },
  },
  { timestamps: true }
);

auditLogSchema.plugin(toJSONPlugin);
auditLogSchema.index({ createdAt: -1 });
// The critical-activity trend on the audit dashboard.
auditLogSchema.index({ severity: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ module: 1, action: 1, createdAt: -1 });
/*
 * Partial index: only the held rows. A retention preview and any future purge
 * both need "which rows are under hold", and that set is expected to be tiny or
 * empty, so indexing the `false` majority would be pure overhead.
 */
auditLogSchema.index({ legalHold: 1, createdAt: -1 }, { partialFilterExpression: { legalHold: true } });

/* ------------------------------------------------------------------ *
 * Write-once enforcement
 *
 * The handlers and the op list live in ./auditImmutability.js, which imports
 * nothing, so verify-audit.mjs executes the real handlers and checks the real
 * op list without a mongoose install. See that file for what this does and
 * does not cover.
 * ------------------------------------------------------------------ */

auditLogSchema.pre('save', refuseResave);

for (const op of IMMUTABLE_QUERY_OPS) {
  if (DUAL_SCOPE_OPS.includes(op)) {
    auditLogSchema.pre(op, { document: true, query: true }, refuseMutation);
  } else {
    auditLogSchema.pre(op, refuseMutation);
  }
}

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export default AuditLog;

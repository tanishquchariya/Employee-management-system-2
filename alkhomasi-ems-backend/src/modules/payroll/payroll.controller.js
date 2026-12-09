import * as service from './payroll.service.js';
import * as audit from '../audit/audit.service.js';
import { recordSensitiveRead } from '../audit/sensitiveRead.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { ApiError } from '../../utils/ApiError.js';
import { currentMonthKey } from '../../utils/dates.js';

/** Without payroll.view, a caller only ever sees their own payslips. */
async function resolveScope(req) {
  if (await userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW)) return {};
  if (!req.user.employeeId) {
    throw ApiError.forbidden('Your account is not linked to an employee record, so no payslips are available.');
  }
  return { restrictToEmployee: req.user.employeeId };
}

export const list = asyncHandler(async (req, res) => {
  const scope = await resolveScope(req);
  const { data, meta } = await service.list(req.query, scope);
  return sendPaginated(res, { data, meta, message: 'Payroll records retrieved.' });
});

export const getById = asyncHandler(async (req, res) => {
  const record = await service.getById(req.params.id);
  const canViewAll = await userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW);
  if (!canViewAll && String(record.employeeId) !== String(req.user.employeeId)) {
    throw ApiError.forbidden('You may only view your own payslips.');
  }

  /*
   * A payslip IS the compensation record — gross, net, every deduction and the
   * statutory contributions. There is no stripped version of it, so unlike the
   * employee directory there is no `includeSensitive` flag to hang this on:
   * reaching this line at all means the figures were returned.
   */
  await recordSensitiveRead(req, {
    action: 'payroll.payslip_read',
    module: 'Payroll',
    entityType: 'PayrollRecord',
    entityId: record.id,
    subjectName: `${record.employeeName} (${record.cycleKey})`,
    fields: ['baseSalary', 'allowances', 'deductions'],
    ownRecord: String(record.employeeId) === String(req.user.employeeId),
  });

  return sendSuccess(res, { message: 'Payslip retrieved.', data: record });
});

export const generateCycle = asyncHandler(async (req, res) => {
  /*
   * The `Idempotency-Key` header is what makes a timed-out request safe to
   * retry: the same key replays the first run's result instead of generating
   * the cycle a second time. Without one the concurrency claim still prevents
   * two runs OVERLAPPING, but a sequential retry with `force` would re-run —
   * so the header is worth sending, and its absence is not silently equivalent.
   */
  const result = await service.generateCycle({
    ...req.body,
    actorName: req.user.name,
    idempotencyKey: String(req.headers['idempotency-key'] ?? req.body.idempotencyKey ?? ''),
  });

  await audit.record(req, {
    action: 'payroll.generate',
    module: 'Payroll',
    description: result.replayed
      // A replay generated nothing. Recording it as a generation would put a
      // second "generated N payslips" row in the trail for work done once.
      ? `Replayed a previously completed payroll generation for ${result.cycleLabel}; nothing was recomputed.`
      : `Generated ${result.generatedCount} payslip(s) for ${result.cycleLabel}.`,
    severity: result.replayed ? 'info' : 'warning',
  });

  return sendCreated(
    res,
    result,
    result.replayed
      ? `This run had already completed. Returning its original result: ${result.generatedCount} payslip(s) for ${result.cycleLabel}.`
      : `${result.generatedCount} payslip(s) generated for ${result.cycleLabel}.`
        + (result.excluded?.length ? ` ${result.excluded.length} employee(s) were excluded — see the list for each reason.` : '')
  );
});

export const processCycle = asyncHandler(async (req, res) => {
  const result = await service.processCycle({
    ...req.body,
    actorName: req.user.name,
    idempotencyKey: String(req.headers['idempotency-key'] ?? req.body.idempotencyKey ?? ''),
  });

  await audit.record(req, {
    action: 'payroll.process',
    module: 'Payroll',
    description: `Processed ${result.processedCount} payslip(s) for ${result.cycleLabel} as "${result.status}".`,
    severity: 'critical',
  });

  return sendSuccess(res, {
    message: `${result.processedCount} payslip(s) for ${result.cycleLabel} marked as "${result.status}".`,
    data: result,
  });
});

/** Who the latest generate/process run for a cycle left unpaid, and why. */
export const cycleExclusions = asyncHandler(async (req, res) => {
  const data = await service.getCycleExclusions(req.params.cycle);
  return sendSuccess(res, { message: 'Payroll exclusions retrieved.', data });
});

export const updateStatus = asyncHandler(async (req, res) => {
  const before = await service.getById(req.params.id);
  const record = await service.updateStatus(req.params.id, { ...req.body, actorName: req.user.name });

  await audit.record(req, {
    action: 'payroll.status_change',
    module: 'Payroll',
    entityType: 'PayrollRecord',
    entityId: record.id,
    description: `Payslip for ${record.employeeName} moved from "${before?.status}" to "${req.body.status}".`,
    // 'Paid' locks the payslip (service sets isLocked), the point of no return in a cycle.
    severity: req.body.status === 'Paid' ? 'critical' : 'warning',
    changes: audit.diff(before, record, ['status', 'isLocked', 'lockedAt', 'lockedBy', 'notes']),
  });

  return sendSuccess(res, { message: `Payslip status updated to "${req.body.status}".`, data: record });
});

export const recalculate = asyncHandler(async (req, res) => {
  const before = await service.getById(req.params.id);
  const record = await service.recalculate(req.params.id, req.user.name);

  await audit.record(req, {
    action: 'payroll.recalculate',
    module: 'Payroll',
    entityType: 'PayrollRecord',
    entityId: record.id,
    description: `Recalculated the payslip for ${record.employeeName}.`,
    severity: 'warning',
    /*
     * The figures are named as fields and reduced to the withheld shape by
     * `record()`, so the row says the net pay moved without saying to what.
     *
     * That claim was FALSE when this was written. `isSensitiveKey` only knew
     * the employee vocabulary — where the field is `baseSalary` — so every
     * payroll name here fell through unredacted, and moving the figures out of
     * the description and into `changes` made the leak less visible rather than
     * removing it. `SENSITIVE_PAYROLL_FIELDS` is what makes the sentence above
     * true; see its header.
     */
    changes: audit.diff(before, record, [
      'grossSalary', 'netSalary', 'totalDeductions', 'incomeTax',
      'providentFund', 'employeeStateInsurance', 'professionalTax',
    ]),
  });

  return sendSuccess(res, { message: 'Payslip recalculated against the current rules.', data: record });
});

export const summary = asyncHandler(async (req, res) => {
  // Company-wide gross, net and tax totals. `payroll.view_own` is not enough —
  // it exists so an employee can read their own payslip, not the org's books.
  if (!(await userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW))) {
    throw ApiError.forbidden('You are not permitted to view organisation-wide payroll totals.');
  }

  const cycle = req.query.cycle || currentMonthKey();
  const data = await service.getCycleSummary(cycle);
  return sendSuccess(res, { message: 'Payroll cycle summary computed.', data });
});

export const analytics = asyncHandler(async (req, res) => {
  const cycle = /^\d{4}-\d{2}$/.test(String(req.query.cycle ?? '')) ? String(req.query.cycle) : undefined;
  const data = await service.getAnalytics({ cycle });
  return sendSuccess(res, { message: 'Payroll analytics computed.', data });
});

// -------- Salary structures

export const structurePolicy = asyncHandler(async (_req, res) => {
  const data = await service.getStructurePolicy();
  return sendSuccess(res, { message: 'Salary structure policy retrieved.', data });
});

export const listStructures = asyncHandler(async (req, res) => {
  const { data, meta } = await service.listStructures(req.query);
  return sendPaginated(res, { data, meta, message: 'Salary structures retrieved.' });
});

export const getStructure = asyncHandler(async (req, res) => {
  const canViewAll = await userHasPermission(req.user, PERMISSIONS.PAYROLL_VIEW);
  if (!canViewAll && String(req.params.employeeId) !== String(req.user.employeeId)) {
    throw ApiError.forbidden('You may only view your own salary structure.');
  }
  const data = await service.getStructureByEmployee(req.params.employeeId);

  // No structure means nothing sensitive was returned, so nothing is recorded —
  // the row would claim a read that did not happen.
  if (data) {
    await recordSensitiveRead(req, {
      action: 'payroll.structure_read',
      module: 'Payroll',
      entityType: 'SalaryStructure',
      entityId: data.id,
      subjectName: data.employeeName || `employee ${req.params.employeeId}`,
      fields: ['baseSalary', 'allowances'],
      ownRecord: String(req.params.employeeId) === String(req.user.employeeId),
    });
  }

  return sendSuccess(res, { message: data ? 'Salary structure retrieved.' : 'No salary structure has been defined for this employee.', data });
});

export const upsertStructure = asyncHandler(async (req, res) => {
  const before = await service.getStructureByEmployee(req.body.employeeId);
  const structure = await service.upsertStructure(req.body, req.user.name);

  /*
   * The description used to read "...with an annual CTC of ${structure.annualCTC}".
   *
   * That is a salary figure in plaintext in an audit row — the exact thing the
   * redaction in `record()` exists to prevent, leaking through the one field
   * redaction never touched. `changes` was protected and `description` was not,
   * and the description is the field a human actually reads. Free text cannot
   * be redacted automatically (the employee's NAME has to survive), so the rule
   * is that figures belong in `changes`, which is redacted, and never in the
   * sentence. `tests/verify-audit.mjs` now asserts no description interpolates a
   * sensitive-looking expression.
   */
  await audit.record(req, {
    action: 'payroll.salary_structure',
    module: 'Payroll',
    entityType: 'SalaryStructure',
    entityId: structure.id,
    description: before
      ? `Salary structure revised for ${structure.employeeName ?? 'an employee'}.`
      : `Salary structure created for ${structure.employeeName ?? 'an employee'}.`,
    severity: 'warning',
    changes: audit.diff(before ?? {}, structure, [
      'annualCTC', 'monthlyGross', 'basic', 'hra', 'specialAllowance', 'dearnessAllowance',
      'conveyance', 'medicalAllowance', 'otherAllowances', 'effectiveFrom',
    ]),
  });

  return sendSuccess(res, { message: 'Salary structure saved successfully.', data: structure });
});

export const salaryHistory = asyncHandler(async (req, res) => {
  const data = await service.listSalaryHistory(req.query);

  /*
   * A revision history is every salary this person has ever been on. Coalesced
   * per actor per subject, because the screen filters and re-requests — but
   * keyed on the subject too, so reading three people's histories is three
   * rows rather than one.
   */
  if (data.length) {
    await recordSensitiveRead(req, {
      action: 'payroll.salary_history_read',
      module: 'Payroll',
      entityType: 'SalaryHistory',
      entityId: req.query.employeeId ? String(req.query.employeeId) : '',
      fields: ['baseSalary'],
      description: req.query.employeeId
        ? `Read the salary revision history for employee ${req.query.employeeId} (${data.length} revision(s)).`
        : `Read the organisation-wide salary revision history (${data.length} revision(s)).`,
      ownRecord: String(req.query.employeeId ?? '') === String(req.user.employeeId ?? 'x'),
      coalesceKey: `salary-history:${req.user?.id ?? 'anonymous'}:${req.query.employeeId ?? 'all'}`,
    });
  }

  return sendSuccess(res, { message: 'Salary revision history retrieved.', data });
});

// -------- Adjustments

export const listAdjustments = asyncHandler(async (req, res) => {
  const data = await service.listAdjustments(req.query);
  return sendSuccess(res, { message: 'Bonuses and deductions retrieved.', data });
});

export const createAdjustment = asyncHandler(async (req, res) => {
  const adjustment = await service.createAdjustment(req.body, req.user.name, req.user.id);

  await audit.record(req, {
    action: 'payroll.adjustment',
    module: 'Payroll',
    entityType: 'BonusDeduction',
    entityId: adjustment.id,
    // The amount was interpolated here. Same defect as the CTC above: a figure
    // in the free-text field, which redaction cannot reach. `amount` is in
    // SENSITIVE_PAYROLL_FIELDS, so the change set below is withheld.
    description: `${adjustment.type} recorded for ${adjustment.employeeName} (${adjustment.category}).`,
    severity: 'warning',
    changes: { type: { from: null, to: adjustment.type }, amount: { from: null, to: adjustment.amount } },
  });

  return sendCreated(res, adjustment, `${adjustment.type} recorded successfully.`);
});

/** The audit row for an adjustment decision; the status change is the whole event. */
function adjustmentDecisionAudit(adjustment) {
  return {
    action: adjustment.status === 'Approved' ? 'payroll.adjustment_approve' : 'payroll.adjustment_reject',
    module: 'Payroll',
    entityType: 'BonusDeduction',
    entityId: adjustment.id,
    description: `${adjustment.status} a ${adjustment.type} adjustment for ${adjustment.employeeName} (${adjustment.category}).`,
    severity: 'warning',
    changes: { status: { from: 'Pending', to: adjustment.status } },
  };
}

/** Approve requires payroll.manage (route) and a different person from the creator (service). */
export const approveAdjustment = asyncHandler(async (req, res) => {
  const adjustment = await service.decideAdjustment(req.params.id, {
    decision: 'Approved', actorName: req.user.name, actorId: req.user.id, note: req.body?.note,
  });
  await audit.record(req, adjustmentDecisionAudit(adjustment));
  return sendSuccess(res, { message: 'Adjustment approved.', data: adjustment });
});

export const rejectAdjustment = asyncHandler(async (req, res) => {
  const adjustment = await service.decideAdjustment(req.params.id, {
    decision: 'Rejected', actorName: req.user.name, actorId: req.user.id, note: req.body?.note,
  });
  await audit.record(req, adjustmentDecisionAudit(adjustment));
  return sendSuccess(res, { message: 'Adjustment rejected.', data: adjustment });
});

export const deleteAdjustment = asyncHandler(async (req, res) => {
  const before = await service.getAdjustment(req.params.id);
  const result = await service.deleteAdjustment(req.params.id);
  await audit.record(req, {
    action: 'payroll.adjustment_delete',
    module: 'Payroll',
    entityType: 'BonusDeduction',
    entityId: req.params.id,
    // 'A payroll adjustment was removed.' named nobody. Removing a bonus is
    // money off someone's payslip, and after the delete the row is the only
    // record that it existed.
    description: `Removed a ${before?.type ?? 'payroll'} adjustment for `
      + `${before?.employeeName ?? 'an employee'}${before?.category ? ` (${before.category})` : ''}.`,
    severity: 'warning',
    changes: before ? { amount: { from: before.amount, to: null } } : null,
  });
  return sendSuccess(res, { message: 'Adjustment removed successfully.', data: result });
});

export default {
  list, getById, generateCycle, processCycle, updateStatus, recalculate, summary, analytics,
  listStructures, getStructure, upsertStructure, salaryHistory, structurePolicy,
  listAdjustments, createAdjustment, approveAdjustment, rejectAdjustment, deleteAdjustment,
};

/**
 * Aggregation vacuity guard.
 *
 * The in-memory store used by every harness returns `[]` for `.aggregate()`.
 * That is invisible in a result: an endpoint backed by a pipeline responds with
 * an empty array and the assertions about its SHAPE all pass, so dashboard and
 * analytics figures read as verified when only their structure has been checked.
 *
 * This is the same failure that let `audit-data.mjs` report 35 constraints clean
 * without checking any of them: an empty result from a non-empty collection is
 * UNVERIFIED, not CLEAN.
 *
 * Any harness depending on aggregation calls `assertAggregationVerified()` at
 * startup. Against the in-memory store it reports the pipelines as unverified
 * and names them; against real MongoDB it passes silently and the same
 * assertions become value-verifying rather than shape-verifying.
 */
import mongoose from 'mongoose';

/** Models whose reported figures come from an aggregation pipeline. */
const AGGREGATION_DEPENDENT = [
  { model: 'PayrollRecord', purpose: 'payroll analytics, cycle summary, department breakdown' },
  { model: 'Employee', purpose: 'headcount by department, tenure, employment-type distribution' },
  { model: 'AttendanceRecord', purpose: 'attendance status breakdown, daily trend' },
  { model: 'LeaveRequest', purpose: 'leave breakdown by type and status' },
  { model: 'PerformanceReview', purpose: 'rating trends, department averages, distribution' },
  { model: 'AuditLog', purpose: 'audit statistics by severity and module' },
];

/**
 * Reports which pipelines could not be value-verified.
 *
 * Returns `{ verified, unverified[] }` rather than throwing: a harness that
 * cannot verify aggregation should still run its other assertions, but must say
 * so rather than let a shape check pass as a value check.
 */
export async function assertAggregationVerified({ silent = false } = {}) {
  const unverified = [];
  const verified = [];

  for (const { model, purpose } of AGGREGATION_DEPENDENT) {
    const Model = mongoose.models[model];
    if (!Model) continue;

    const documentCount = await Model.countDocuments({});
    if (documentCount === 0) {
      // No data is not evidence either way; it is simply nothing to check.
      unverified.push({ model, purpose, reason: 'collection is empty — nothing to aggregate' });
      continue;
    }

    // The simplest possible pipeline: count the documents we already know exist.
    // If this returns nothing, aggregation is not functioning and every figure
    // derived from a pipeline in this run is unverified.
    const result = await Model.aggregate([{ $group: { _id: null, n: { $sum: 1 } } }]);

    if (!result?.length) {
      unverified.push({
        model,
        purpose,
        reason: `aggregate() returned empty against ${documentCount} document(s)`,
      });
    } else if (result[0].n !== documentCount) {
      unverified.push({
        model,
        purpose,
        reason: `aggregate() counted ${result[0].n} of ${documentCount} document(s)`,
      });
    } else {
      verified.push(model);
    }
  }

  if (!silent) {
    if (unverified.length === 0) {
      console.log(`\n  Aggregation VERIFIED for ${verified.length} model(s): figures are value-checked.\n`);
    } else {
      console.log('\n  ' + '!'.repeat(66));
      console.log('  AGGREGATION UNVERIFIED — figures below are SHAPE-checked only.');
      console.log('  An empty pipeline result against a non-empty collection is absence');
      console.log('  of verification, not evidence of correctness.\n');
      unverified.forEach((u) => console.log(`    ${u.model.padEnd(20)} ${u.reason}\n${' '.repeat(22)}affects: ${u.purpose}`));
      console.log('\n  Value-verification requires a real MongoDB.');
      console.log('  ' + '!'.repeat(66) + '\n');
    }
  }

  return { verified, unverified, allVerified: unverified.length === 0 };
}

export default assertAggregationVerified;

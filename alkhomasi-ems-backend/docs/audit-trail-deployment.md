# Audit trail — deployment and handover notes

**Read this before deploying the activity log / audit trail changes.** Two of
the four items below will not take effect by deploying code, and one of them
looks like it has.

---

## 0. Confirm what is actually running before reading anything on screen

The first thing to establish is whether the build in front of you is the patched
one, because several of these changes are invisible and several are only visible
if you know what to look for.

**The quickest tell is the browser tab title.** The patched frontend has no
user-facing "WorkPulse" string anywhere — the product is Al Khomasi EMS, and the
only remaining occurrence in the source is a comment recording the removal. So:

| tab reads | build |
|---|---|
| `Certificate Templates \| WorkPulse EMS` | **pre-patch** |
| `Certificate Templates \| Al Khomasi EMS` | patched |

This caught us during development: a screen was being read as current behaviour
when it predated the patch by several hours.

Backend equivalents, in order of how quickly they answer the question:

```bash
# 1. Does the audit trail have the new fields?
#    Pre-patch: no `failureReason`, `page`, `browser` on any row.
mongosh --eval 'db.auditlogs.findOne({}, {failureReason:1, page:1, browser:1})'

# 2. Is the trail append-only?  Pre-patch this SUCCEEDS.
#    Patched, it rejects with "Audit log entries are append-only…".
mongosh --eval 'db.auditlogs.updateOne({}, {$set:{action:"probe"}})'

# 3. Do the guard suites exist?
npm test -- verify-audit      # patched: 177 checks
```

Run §3's hook probe on a scratch database before trusting (2) on a real one.

---

## 1. New permissions do NOT reach existing roles on deployment

`audit.view` and `audit.export` are new. `DEFAULT_ROLE_PERMISSIONS` in
`src/config/permissions.js` grants both to **Super Admin** and **HR Admin**.

That default applies **only where no `Role` document exists yet**. The
resolution order is:

```js
// src/modules/roles/role.module.js
permissions: stored?.permissions ?? DEFAULT_ROLE_PERMISSIONS[name] ?? []
```

A database that has been seeded, or where an administrator has ever saved the
permission matrix, already has stored `Role` documents. **Those documents win.**
They do not contain `audit.view`, because the permission did not exist when they
were written, and nothing in the deployment adds it.

So on any live or previously-seeded database:

- **Super Admin keeps working** — it bypasses permission checks entirely
  (`rbac.middleware.js`, and `getPermissionsForRole` returns the built-in list
  for that role). Its access does not depend on the stored document.
- **HR Admin will get a 403 on `/audit-logs` despite the code granting it.**
  The default was never consulted.

**What a deployer must do:** after deploying, open
**Settings → Roles & Permissions**, select **HR Admin**, tick
*View Activity & Audit Trail* and *Export Audit Trail*, and save. The two
permissions appear in the matrix automatically because the RBAC screen is
driven by `PERMISSION_CATALOG`, not by what the stored document happens to
contain.

Do the same for any other role that should read the trail. Nothing needs to be
done for Super Admin.

> This is a general property of this codebase's RBAC, not specific to these two
> permissions: **any** permission added in code is inert on a database with
> stored roles until it is granted through the screen.

---

## 2. Storage-level immutability: the Mongo role

`src/models/auditImmutability.js` refuses every mongoose update and delete path
on `AuditLog`. That is application-level enforcement and it is the floor, not
the ceiling — the raw driver, a `bulkWrite`, or anyone holding the application's
database credentials is unaffected by it.

Making the collection genuinely append-only requires a database role that
grants only `insert` and `find` on `auditlogs`:

```js
db.createRole({
  role: 'auditLogAppendOnly',
  privileges: [
    {
      resource: { db: '<app-db>', collection: 'auditlogs' },
      actions: ['insert', 'find'],
    },
  ],
  roles: [],
});
```

Grant it to the application user **alongside** its normal read/write role on the
other collections, and exclude `auditlogs` from that normal role — otherwise the
broader grant simply wins and this role adds nothing.

Three operational consequences, in order of how likely they are to bite:

1. **Index creation.** `src/config/database.js` sets
   `autoIndex: !env.isProduction`, so in **production** mongoose does not build
   indexes and an `insert`+`find`-only role is safe. In **development and test**
   it does, and the restricted role would fail on startup. Either keep the
   restricted role for production only, or create the indexes once as an
   administrator and leave `autoIndex` off.
2. **The new indexes must be created by hand in production**, since autoIndex is
   off there. `auditLog.model.js` declares three:
   `{ createdAt: -1 }`, `{ actor: 1, createdAt: -1 }`,
   `{ module: 1, action: 1, createdAt: -1 }`. The first already exists; the
   other two are new. Build them in the background on a large collection.
3. **`seed.js` resets with `connection.dropDatabase()`**, which needs
   `dropDatabase` privilege and is not affected by the model hooks. Do not point
   a seeded environment at the restricted role.

---

## 3. Verify the hooks actually fire

The write-once hooks are verified against a stubbed mongoose
(`verify-audit-record.mjs`), not against mongoose itself. `pre(op, { document:
true, query: true }, fn)` is documented mongoose-8 API, but the immutability
claim is load-bearing and should be confirmed against the real driver once, in a
console against a scratch database:

```js
const { AuditLog } = await import('./src/models/auditLog.model.js');

const row = await AuditLog.create({ action: 'test.probe', module: 'Test' });

await AuditLog.updateOne({ _id: row._id }, { $set: { action: 'tampered' } });  // expect: reject
await AuditLog.deleteOne({ _id: row._id });                                   // expect: reject
await AuditLog.findOneAndUpdate({ _id: row._id }, { $set: { action: 'x' } });  // expect: reject
await AuditLog.deleteMany({});                                                // expect: reject

const doc = await AuditLog.findById(row._id);
await doc.updateOne({ $set: { action: 'tampered' } });                         // expect: reject (document middleware)
await doc.deleteOne();                                                        // expect: reject (document middleware)

doc.action = 'tampered';
await doc.save();                                                             // expect: reject (isNew === false)

await AuditLog.create({ action: 'test.probe2', module: 'Test' });              // expect: SUCCEED
```

Each rejection should carry *"Audit log entries are append-only and cannot be
modified or deleted."*

The two `doc.*` lines are the ones worth watching: a query-only hook
registration would let those through silently, which is why they are registered
with `{ document: true, query: true }`.

**Known gap, confirmed by design:** `AuditLog.bulkWrite([...])` does **not** run
query middleware in mongoose and is therefore not blocked by these hooks. The
guard suite asserts no `bulkWrite` against this model exists in the codebase;
the Mongo role in §2 is what closes it for good.

---

## 4. Retention: nothing is deleted

There is no retention job, no TTL index, and no purge endpoint. The collection
grows without bound, and that is the current decision on record — the retention
policy is documented, not enforced.

Two things feed the growth rate, both bounded but neither small:

- **Authorisation denials** write one row per denied request, with no
  suppression window (a trail that silently drops repeated denials hides the
  pattern worth seeing). The ceiling is the global rate limiter,
  `RATE_LIMIT_MAX_REQUESTS` — default 1000 per 15-minute window per address.
- **Failed sign-ins** write one row per attempt, and two when an attempt
  triggers a lockout. Bounded by `AUTH_RATE_LIMIT_MAX_REQUESTS` on
  `/auth/login`.

When a retention purge is eventually built, it must add an explicit,
narrowly-scoped exception in `src/models/auditImmutability.js` **and write its
own audit entry recording the purge** — not bypass the hooks. If the Mongo role
from §2 is in place, it will also need a separate, auditable credential; the
application user will not be able to delete.

---

## 5. The trail redacts figures the payroll API returns in full

This is deliberate and should not be "reconciled" by a later change.

- The **payroll screen** shows gross, net, every deduction and the annual CTC to
  anyone holding `payroll.view`. That is the point of the screen.
- An **audit row** about the same payslip records that those fields changed and
  withholds the values: `{ changed: true, withheld: 'sensitive' }`.

The rule is stricter in the trail because the readership is wider. `audit.view`
is held by roles that do not hold `payroll.view`, the collection is exported to
CSV, and it is copied into every backup. A row that named the figure would make
the audit log the least-protected copy of the most sensitive number in the
system — which is exactly what it was before
`SENSITIVE_PAYROLL_FIELDS` existed.

Two surfaces, two rules, on purpose. If someone later reports it as an
inconsistency, this is the answer.

## 6. `/health` now fails when the audit trail is not recording

`GET /health` returns **503** and names the audit trail if the boot self-check
failed. Whatever watches that endpoint — a load balancer, an uptime monitor —
will treat the instance as unhealthy.

```json
{
  "success": false,
  "message": "Audit trail is not recording: ...",
  "data": {
    "status": "degraded",
    "database": "connected",
    "auditTrail": { "status": "failed", "checkedAt": "...", "detail": "..." }
  }
}
```

**This is deliberate and it is a change in behaviour.** Before, a broken audit
trail was invisible: `audit.record` swallows its own failures so nothing
reported it, which is how a trail can be empty for a quarter before anyone
looks. Now the instance declares itself degraded.

Two operational consequences to decide before deploying:

1. **If the load balancer drains unhealthy instances, a trail problem takes the
   instance out of rotation.** That is stricter than "log it and carry on". The
   process itself does NOT exit — the deliberate choice is that an audit-write
   problem should be loudly visible without taking payroll and attendance
   offline with it — but a health-gated LB will act on the 503 regardless. If
   that is not what you want, point the LB at a separate liveness path and keep
   `/health` for monitoring.
2. **The self-check writes one `audit.self_check` row per process start.** A
   crash loop therefore produces one row per restart; that is intentional (the
   rows are the evidence, and they are identifiable by `action`), but it is
   worth knowing before wondering where a few hundred rows came from.

The self-check runs after the database connects and before the listener opens,
so an instance never serves a request before its trail has been proven.

## 7. No data migration is required

Existing audit rows simply do not carry the six new fields
(`actorEmployeeId`, `page`, `failureReason`, `browser`, `operatingSystem`,
`deviceType`). Nothing backfills them and nothing needs to: the presenter
(`src/utils/auditPresenter.ts` on the frontend) maps an absent value to an empty
string, and the table renders an em dash for the columns where a blank would be
ambiguous. `status` and `severity` were already on the schema with defaults, so
old rows keep their correct outcome and severity. The only deployment step for
the model is the two new indexes in §2.

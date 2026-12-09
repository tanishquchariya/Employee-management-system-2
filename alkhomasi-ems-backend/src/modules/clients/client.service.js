import { Client } from '../../models/client.model.js';
import { Project } from '../../models/project.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { PIN_CODE_PATTERN } from '../../utils/indianIdentifiers.js';
import { INDIAN_STATE_NAMES, gstCodeOfState, gstinProblems } from '../../config/billing.reference.js';

const OPEN_PROJECT_STATUSES = ['Draft', 'Active', 'OnHold'];
const EXPORT_POSTAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/;

/** Registered (GSTIN on file), Unregistered (domestic without one) or NotApplicable (export). */
export function gstStatusOf(client) {
  if (client.type === 'Export') return 'NotApplicable';
  return client.gstin ? 'Registered' : 'Unregistered';
}

export function present(doc, extra = {}) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const out = { ...record, id: String(record._id ?? record.id), gstStatus: gstStatusOf(record), ...extra };
  delete out._id;
  delete out.__v;
  delete out.nameKey;
  delete out.remindersMigrationBackup;
  return out;
}

/** Every rule the client breaks, as `{ field, message }`; the payload is normalised in place. */
export function clientProblems(payload) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const address = payload.billingAddress ?? {};

  if (payload.type === 'Domestic') {
    if (payload.country !== 'IN') add('country', 'A domestic client must be in India (IN). Use Export for a client abroad.');
    if (payload.currency !== 'INR') add('currency', 'A domestic client is billed in INR.');
    if (!address.state) add('billingAddress.state', 'Choose the billing state (it decides the GST state code).');
    else if (!INDIAN_STATE_NAMES.includes(address.state)) add('billingAddress.state', `"${address.state}" is not an Indian state or union territory.`);
    if (!PIN_CODE_PATTERN.test(address.postalCode ?? '')) add('billingAddress.postalCode', 'PIN code must be 6 digits.');
    if (payload.gstin) {
      for (const message of gstinProblems(payload.gstin, INDIAN_STATE_NAMES.includes(address.state) ? address.state : null)) add('gstin', message);
      if (payload.pan && payload.gstin.length === 15 && payload.gstin.slice(2, 12) !== payload.pan) {
        add('pan', `PAN ${payload.pan} does not match the PAN inside the GSTIN (${payload.gstin.slice(2, 12)}).`);
      }
    }
    address.stateCode = INDIAN_STATE_NAMES.includes(address.state) ? gstCodeOfState(address.state) : null;
  } else if (payload.type === 'Export') {
    if (payload.country === 'IN') add('country', 'An export client is outside India. Use Domestic for a client in India.');
    if (payload.currency === 'INR') add('currency', 'Choose the foreign currency the export client is billed in.');
    if (payload.gstin) add('gstin', 'An export client has no GSTIN.');
    if (!EXPORT_POSTAL_PATTERN.test(address.postalCode ?? '')) add('billingAddress.postalCode', 'Enter the postal code (3–12 letters or digits).');
    address.stateCode = null;
  }
  return problems;
}

/** Opting out needs a reason; the choice is stamped with who made it and when. */
function applyReminderChoice(target, payload, before, actor) {
  if (payload.remindersEnabled === undefined) {
    delete payload.remindersReason;
    return null;
  }
  const reason = String(payload.remindersReason ?? '').trim();
  const changed = before?.remindersEnabled !== payload.remindersEnabled;
  if (payload.remindersEnabled === false && changed && reason.length < 3) {
    throw ApiError.unprocessable('Give a reason for turning payment reminders off for this client.', [{ field: 'remindersReason', message: 'A reason is required.' }]);
  }
  if (!changed) {
    delete payload.remindersEnabled;
    delete payload.remindersReason;
    return null;
  }
  Object.assign(target, { remindersEnabled: payload.remindersEnabled, remindersReason: reason, remindersChangedBy: actor.name, remindersChangedAt: new Date() });
  delete payload.remindersEnabled;
  delete payload.remindersReason;
  return { from: before?.remindersEnabled ?? null, to: target.remindersEnabled, reason };
}

function assertValid(payload) {
  const problems = clientProblems(payload);
  if (problems.length) {
    throw ApiError.unprocessable(`The client cannot be saved: ${problems.map((p) => p.message).join(' ')}`, problems);
  }
}

async function assertNameFree(name, exceptId = null) {
  const clash = await Client.findOne({ nameKey: name.trim().toLowerCase() }).lean();
  if (clash && String(clash._id) !== String(exceptId)) throw ApiError.conflict(`A client named "${clash.name}" already exists.`);
}

async function loadDoc(id) {
  const doc = await Client.findById(id);
  if (!doc) throw ApiError.notFound('That client could not be found.');
  return doc;
}

async function projectCounts(clientIds) {
  const projects = await Project.find({ client: { $in: clientIds } }).select('client status').lean();
  const counts = new Map();
  for (const p of projects) {
    const key = String(p.client);
    const c = counts.get(key) ?? { projectCount: 0, openProjectCount: 0 };
    c.projectCount += 1;
    if (OPEN_PROJECT_STATUSES.includes(p.status)) c.openProjectCount += 1;
    counts.set(key, c);
  }
  return counts;
}

export async function list(query = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.type) filter.type = query.type;
  const search = buildSearchFilter(query.search, ['name', 'legalName', 'gstin', 'contactName']);
  const finalFilter = search ? { $and: [filter, search] } : filter;
  const [docs, totalItems] = await Promise.all([
    Client.find(finalFilter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    Client.countDocuments(finalFilter),
  ]);
  const counts = await projectCounts(docs.map((d) => d._id));
  return {
    data: docs.map((d) => present(d, counts.get(String(d._id)) ?? { projectCount: 0, openProjectCount: 0 })),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

/** Active clients for the project form's picker. */
export async function options() {
  const docs = await Client.find({ status: 'Active' }).select('name type currency country gstin status').sort({ name: 1 }).lean();
  return docs.map((d) => ({ id: String(d._id), name: d.name, type: d.type, currency: d.currency, country: d.country, gstStatus: gstStatusOf(d) }));
}

export async function getById(id) {
  const doc = await Client.findById(id).lean();
  if (!doc) throw ApiError.notFound('That client could not be found.');
  const counts = await projectCounts([doc._id]);
  return present(doc, counts.get(String(doc._id)) ?? { projectCount: 0, openProjectCount: 0 });
}

export async function create(payload, actor) {
  assertValid(payload);
  await assertNameFree(payload.name);
  const reminders = {};
  const reminderChange = applyReminderChoice(reminders, payload, null, actor);
  const doc = await Client.create({
    ...payload, ...reminders, nameKey: payload.name.trim().toLowerCase(), status: 'Active', createdBy: actor.name,
  });
  return { client: await getById(doc._id), reminderChange };
}

const TRACKED = ['name', 'legalName', 'type', 'gstin', 'pan', 'country', 'currency', 'contactName', 'contactEmail', 'contactPhone', 'paymentTermsDays'];

export async function update(id, payload, actor) {
  const doc = await loadDoc(id);
  assertValid(payload);
  await assertNameFree(payload.name, id);
  if (payload.type !== doc.type || payload.currency !== doc.currency) {
    const projects = await Project.find({ client: doc._id }).select('code').lean();
    if (projects.length) {
      throw ApiError.conflict(`The client's type and currency cannot change while it has projects (${projects.map((p) => p.code).join(', ')}); `
        + 'their amounts are in the current currency.');
    }
  }
  const before = doc.toObject();
  const reminderChange = applyReminderChoice(doc, payload, before, actor);
  Object.assign(doc, payload, { nameKey: payload.name.trim().toLowerCase(), updatedBy: actor.name });
  try {
    await doc.save();
  } catch (error) {
    if (error?.name === 'VersionError') throw ApiError.conflict('This client was changed by someone else. Reload it and try again.');
    throw error;
  }
  const changes = {};
  for (const field of TRACKED) {
    if (String(before[field] ?? '') !== String(payload[field] ?? '')) changes[field] = { from: before[field] ?? null, to: payload[field] ?? null };
  }
  if (JSON.stringify(before.billingAddress) !== JSON.stringify(doc.toObject().billingAddress)) {
    changes.billingAddress = { from: before.billingAddress, to: doc.toObject().billingAddress };
  }
  return { client: await getById(id), changes, reminderChange };
}

export async function setStatus(id, status, actor) {
  const doc = await loadDoc(id);
  const from = doc.status;
  if (from === status) return { client: await getById(id), from };
  if (status === 'Inactive') {
    const open = await Project.find({ client: doc._id, status: { $in: OPEN_PROJECT_STATUSES } }).select('code status').lean();
    if (open.length) {
      throw ApiError.conflict(`The client still has open projects: ${open.map((p) => `${p.code} (${p.status})`).join(', ')}. `
        + 'Complete or cancel them before marking the client inactive.');
    }
  }
  doc.status = status;
  doc.updatedBy = actor.name;
  await doc.save();
  return { client: await getById(id), from };
}

export default { list, options, getById, create, update, setStatus, present, clientProblems, gstStatusOf };

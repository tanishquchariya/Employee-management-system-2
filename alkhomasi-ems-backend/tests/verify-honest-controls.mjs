/**
 * Every success announcement in the frontend must have a mechanism behind it.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * Eight controls in this application have told a user that something happened
 * when nothing did:
 *
 *   - "Verify Signatures"            — no cryptographic verification exists
 *   - "Photo Uploaded (Placeholder)" — the file was read and discarded
 *   - "Document Uploaded (Placeholder)" — employment contracts and tax forms
 *   - AvatarUploadModal option 1     — saved a `blob:` handle, sent no bytes
 *   - AvatarUploadModal option 2     — saved a URL every viewer then fetched
 *   - "Downloaded … .pdf"            — twice, on two different pages
 *   - "Email Sent"                   — there is no mail transport in this app
 *
 * Each was found individually, by a guard written about that one control, and
 * two of them were found only because a guard written about a DIFFERENT control
 * matched the wrong string. That is not a method. This is the method.
 *
 * WHAT IT ASKS. Two questions, and the first is the strong one:
 *
 *   A. Does this handler DO anything at all? A success toast in a function
 *      whose entire body is that toast is a control with no mechanism. This
 *      needs no vocabulary and no judgement — it is structural.
 *
 *   B. Does the claim outrun the mechanism? A toast saying "Uploaded" in a
 *      handler that only sets local state is the AvatarUploadModal defect: the
 *      handler is not empty, but nothing left the browser. This one needs a
 *      list of action words, and that list is a judgement call — stated as one
 *      below rather than dressed up as derived.
 *
 * WHAT IT CANNOT DO. It cannot tell a real upload from a call to an endpoint
 * that discards the body. It reads for the PRESENCE of a mechanism, not its
 * correctness. A new action verb outside the vocabulary below is a miss. Both
 * are limitations to know, not claims to make.
 *
 *     npm test -- verify-honest-controls
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

const FE_ROOT = FRONTEND_SRC;

/**
 * Comments stripped, string literals preserved.
 *
 * Rule 6 and rule 10 both apply here and they pull in opposite directions: the
 * MECHANISM search must not match a mechanism named in a comment explaining why
 * one is absent, and the CLAIM search must read the toast's actual text, which
 * is a string literal. So comments go and strings stay, and the two searches
 * run over the same stripped source.
 */
function strip(text) {
  let out = '';
  let i = 0;
  let inString = null;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') { out += next ?? ''; i += 2; continue; }
      if (c === inString) inString = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inString = c; out += c; i += 1; continue; }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const skipped = text.slice(i, end === -1 ? text.length : end + 2);
      /* Newlines kept so reported line numbers stay true. */
      out += skipped.replace(/[^\n]/g, ' ');
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full, out); continue; }
    if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** The index of the `(` that matches the `)` ending at `end`. */
function matchBackParen(src, end) {
  let depth = 0;
  for (let i = end; i >= 0; i -= 1) {
    if (src[i] === ')') depth += 1;
    else if (src[i] === '(') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

const NOT_A_FUNCTION = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'do']);

/**
 * Every function body in a file, innermost last, as {start, end, header}.
 *
 * A single forward pass keeping a stack of open braces, each tagged with
 * whether it opens a function body. `) {` is a function only when the word
 * before its `(` is not a control keyword — otherwise `if (x) { toast.success }`
 * reads as a handler that does nothing, which is how a check like this
 * generates its first false positive.
 */
function functionFrames(src) {
  const frames = [];
  const stack = [];

  /*
   * ─────────────────────────────────────────────────────────────────────
   * ARROWS WITH AN EXPRESSION BODY ARE FRAMES TOO, AND MISSING THEM MADE THE
   * WHOLE SUITE READ THE WRONG THING.
   *
   * `onClick={() => toast.success('Report Emailed')}` has no brace, so the
   * frame walk found no function and fell through to the ENCLOSING COMPONENT —
   * whose body is several hundred lines containing every mechanism in the file.
   * Every inline handler therefore passed, and an inline handler is the single
   * most likely shape for a control that does nothing. Two reverse-test
   * mutations went uncaught and that is how it was found.
   *
   * So: each `=>` not followed by `{` opens a frame that runs to the end of its
   * expression — the first `,` `;` `)` `}` at the depth it started from.
   * ─────────────────────────────────────────────────────────────────────
   */
  for (const m of src.matchAll(/=>\s*(?!\{)/g)) {
    const start = m.index + m[0].length;
    let depth = 0;
    let end = start;
    for (let i = start; i < src.length; i += 1) {
      const c = src[i];
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) { end = i - 1; break; }
        depth -= 1;
      } else if ((c === ',' || c === ';') && depth === 0) { end = i - 1; break; }
      end = i;
    }
    const before = src.slice(0, m.index).replace(/\s+$/, '');
    frames.push({ start, end, header: `${before.slice(Math.max(0, before.length - 160))}=>`, expression: true });
  }

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '{') {
      const before = src.slice(0, i).replace(/\s+$/, '');
      let isFn = false;
      let header = '';
      if (before.endsWith('=>')) {
        isFn = true;
        header = before.slice(Math.max(0, before.length - 160));
      } else if (before.endsWith(')')) {
        const open = matchBackParen(before, before.length - 1);
        if (open !== -1) {
          const word = before.slice(0, open).replace(/\s+$/, '').match(/([A-Za-z_$][\w$]*)$/)?.[1] ?? '';
          if (!NOT_A_FUNCTION.has(word)) {
            isFn = true;
            header = before.slice(Math.max(0, open - 160), open);
          }
        }
      }
      stack.push({ start: i, isFn, header });
    } else if (c === '}') {
      const frame = stack.pop();
      if (frame?.isFn) frames.push({ ...frame, end: i });
    }
  }
  return frames;
}

/** The innermost function body containing `index`. */
function enclosing(frames, index) {
  let best = null;
  for (const f of frames) {
    if (f.start <= index && index <= f.end) {
      if (!best || f.start > best.start) best = f;
    }
  }
  return best;
}

const lineOf = (src, index) => src.slice(0, index).split('\n').length;

/* ================================================================== *
 * The vocabulary. A judgement call, and labelled as one.
 * ================================================================== */

/**
 * Words that assert something LEFT THE BROWSER.
 *
 * There is nothing to derive this from — no schema, no enum, no second source.
 * It is a list of English words chosen by hand, and that is the weak point of
 * check B: a claim phrased with a verb outside it passes. Adding to it is the
 * maintenance this suite asks for, and a miss here is a miss, not a pass.
 */
const REMOTE_CLAIMS = [
  'uploaded', 'sent', 'emailed', 'saved', 'submitted', 'published', 'synced',
  'imported', 'issued', 'revoked', 'deleted', 'removed', 'created', 'updated',
  'assigned', 'approved', 'rejected', 'scheduled', 'generated', 'invited',
  'archived', 'restored', 'notified', 'shared',
];

/** Words that assert a LOCAL artefact — a file on disk, a print, the clipboard. */
const LOCAL_ARTEFACT_CLAIMS = ['downloaded', 'exported', 'printed', 'copied'];

/*
 * Words that assert an action IN FLIGHT rather than finished.
 *
 * "Downloading {name}…" is not a completed claim and would pass a past-tense
 * vocabulary, but a user reads it as "this is happening" — and in the two places
 * it appears, nothing is happening at all. A promise about the present is still
 * a claim about the world.
 */
const PROGRESSIVE_CLAIMS = [
  'downloading', 'uploading', 'sending', 'dispatching', 'generating',
  'exporting', 'importing', 'processing', 'saving',
];

/*
 * Words that assert an action WITHOUT a direct object — the verbs the ten
 * newly-found controls actually used.
 *
 * `opened` and `launched` are here because "Announcement editor opened" and
 * "Notes editor launched for {name}" are statements about what the click did,
 * and in both cases it did nothing. They are deliberately NOT in REMOTE_CLAIMS:
 * opening an editor is a local act, so a handler that sets state satisfies them.
 */
const ACTION_CLAIMS = [
  'opened', 'launched', 'initiated', 'dispatched', 'triggered',
  'provisioned', 'enrolled', 'converted', 'locked', 'unlocked',
];

/**
 * Does this title assert that something happened, or is happening?
 *
 * This — not the notification level — is what puts an announcement in scope.
 */
function assertsAnAction(title) {
  const lower = String(title ?? '').toLowerCase();
  const words = [...REMOTE_CLAIMS, ...LOCAL_ARTEFACT_CLAIMS, ...PROGRESSIVE_CLAIMS, ...ACTION_CLAIMS];
  return words.some((w) => new RegExp(`\\b${w}\\b`).test(lower));
}

/**
 * Words that say the control is not real, in the control's own voice.
 *
 * These fail whatever the handler does. A control that calls itself a
 * placeholder in the text a user reads is not a mechanism question.
 */
/*
 * Bare "mock" is NOT here, and that is a correction. It matched
 * `toast.success('Reset notifications to default mock state')` — a real call to
 * a real endpoint, describing the DATA it resets to — and `'Mock Call
 * Succeeded'` on the API playground page, which is a developer tool whose whole
 * purpose is exercising endpoints. Both are honest uses of the word. What
 * belongs here is a control describing ITSELF as not real.
 */
const SELF_DECLARED_FAKE = ['placeholder', 'simulated', 'demo only', 'not implemented', 'coming soon'];

/** Anything that reaches the server, by shape. */
const REMOTE_MECHANISM = [
  /\bawait\s/, /\.mutate(Async)?\s*\(/, /\w+Service\./, /apiClient\./, /\bfetch\s*\(/,
  /\baxios\b/, /refetch\s*\(/, /\.then\s*\(/,
];

/*
 * `invalidateQueries` USED TO BE IN THE LIST ABOVE, AND IT IS NOT A MECHANISM.
 *
 * It marks cached data stale so the next render refetches. It changes nothing
 * on the server and nothing on disk. Counting it hid a live defect: the trainee
 * batches bulk delete was `invalidateQueries(...)` followed by
 * `toast.info('Batches Removed', 'Deleted {n} cohorts.')` — so the rows the
 * toast announced as deleted visibly came BACK, because the invalidate refetched
 * them from a server that had never been asked to delete anything.
 *
 * A legitimate `onSuccess: () => { invalidateQueries(); toast(...) }` is still
 * fine: its mechanism is the mutation above it, which `isDownstreamOfACall`
 * plus `producingConstruct` already resolve. Nothing that was honest needs this
 * pattern to be counted.
 */
const NOT_A_MECHANISM = [/invalidateQueries\s*\(/];

/**
 * Modules whose exports reach the server, per THIS FILE'S OWN IMPORTS.
 *
 * A name-shaped rule (`/\w+Service\./`) misses a bare imported function —
 * `saveRolePermissionsMatrix(matrix)` reads like persistence and is not.
 * Resolving the import says where the function actually comes from, which is
 * the difference between guessing from a name and reading the file.
 *
 * `config/` is deliberately absent: a module under config that "saves"
 * something is saving it in the browser.
 */
const REMOTE_MODULE = /(services?|repositor(y|ies)|\bapi\b)\//i;

function remoteImports(src) {
  const names = new Set();
  for (const m of src.matchAll(/import\s+(?:\*\s+as\s+(\w+)|\{([^}]*)\}|(\w+))\s+from\s+'([^']+)'/g)) {
    const [, ns, named, def, from] = m;
    if (!REMOTE_MODULE.test(from)) continue;
    if (ns) names.add(ns);
    if (def) names.add(def);
    if (named) {
      for (const n of named.split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)) names.add(n);
    }
  }
  return names;
}

function callsRemoteImport(body, names) {
  if (!names.size) return false;
  for (const m of body.matchAll(/\b(\w+)\s*[.(]/g)) {
    if (names.has(m[1])) return true;
  }
  return false;
}

/** Anything that produces a local artefact. */
const LOCAL_MECHANISM = [
  /window\.open\s*\(/, /\.print\s*\(/, /document\.createElement\s*\(\s*['"]a['"]/,
  /URL\.createObjectURL\s*\(/, /navigator\.clipboard/, /new Blob\s*\(/, /\.click\s*\(/,
  /saveAs\s*\(/, /downloadFile\s*\(/,
  /*
   * A call to a function NAMED for producing a file. Added because the widened
   * detector read `exportEmployeesToCSV(paginatedEmployees.data)` as no
   * mechanism and reported an honest control: the helper lives under `utils/`,
   * which `remoteImports` deliberately does not resolve, and nothing else in the
   * handler looked like work.
   *
   * It reads the NAME, so a function called `exportFoo` that exports nothing
   * would satisfy it. That is the same presence-not-correctness limit the header
   * states for every entry in these lists.
   */
  /\bexport[A-Z]\w*\s*\(/,
];

/** Anything at all — used by check A, which asks only whether the handler acts. */
const ANY_MECHANISM = [
  ...REMOTE_MECHANISM, ...LOCAL_MECHANISM,
  /\bnavigate\s*\(/, /\bset[A-Z]\w*\s*\(/, /localStorage\./, /sessionStorage\./,
  /\bdispatch\s*\(/, /window\.location/, /\.reset\s*\(/, /\.focus\s*\(/,
  /\bon[A-Z]\w*\s*[?]?\.?\s*\(/,
];

const matchesAny = (patterns, text) => patterns.some((re) => re.test(text));

/** Does this text reach the server, by shape or by resolved import? */
function hasMechanism(announcement, text) {
  return matchesAny(REMOTE_MECHANISM, text) || callsRemoteImport(text, announcement.imported);
}

/**
 * A handler reached only through something that already made the call.
 *
 * `onSuccess:` on a mutation, or a `.then()` body, is by construction downstream
 * of a request. A toast there is announcing that request's result, and holding
 * it to "does this body contain a fetch" would fail every correctly written
 * mutation in the application.
 */
/**
 * For a callback that runs after something else, the construct that ran it.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS: `onSuccess` LAUNDERED A FAKE.
 *
 * Exempting `onSuccess:` bodies is necessary — a toast there is announcing a
 * request's result and holding it to "does this body fetch" would fail every
 * correctly written mutation. But the exemption was unconditional, so wrapping
 * a handler that does nothing in `useMutation({ mutationFn: () =>
 * Promise.resolve(x), onSuccess: () => toast.success('Saved') })` passed. A
 * reverse-test mutation that unwired the permissions save exactly that way went
 * uncaught.
 *
 * So the exemption is no longer "you are in an onSuccess". It is "the construct
 * that called you has a mechanism" — the `useMutation({...})` object, or the
 * statement the `.then()` hangs off. Same question as everywhere else, asked
 * one level out.
 * ─────────────────────────────────────────────────────────────────────────
 */
function producingConstruct(src, index) {
  const before = src.slice(0, index);
  const at = Math.max(
    before.lastIndexOf('useMutation('),
    before.lastIndexOf('useQuery('),
    before.lastIndexOf('mutateAsync('),
  );
  if (at !== -1) {
    /* The whole call, so `mutationFn` is inside it. */
    let depth = 0;
    for (let i = src.indexOf('(', at); i < src.length; i += 1) {
      if (src[i] === '(') depth += 1;
      else if (src[i] === ')') { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
    }
  }
  /*
   * A `.then(` chain: the statement the chain hangs off, taken from BEFORE the
   * `.then(` rather than from the nearest brace.
   *
   * The first version sliced from `before.lastIndexOf('{')`, and for
   * `navigator.clipboard.writeText(text).then(() => {` that brace is the
   * callback's own — so the slice began AFTER the mechanism and the
   * copy-to-clipboard success was reported as having none. The mechanism is
   * always to the left of the `.then(`; start there.
   */
  const chainAt = Math.max(
    before.lastIndexOf('.then('),
    before.lastIndexOf('.catch('),
    before.lastIndexOf('.finally('),
  );
  const from = chainAt === -1 ? index : chainAt;
  const head = src.slice(0, from);
  const stmt = Math.max(head.lastIndexOf(';'), head.lastIndexOf('{'), head.lastIndexOf('}'));
  return src.slice(stmt + 1, index + 200);
}

function isDownstreamOfACall(header) {
  /*
   * The header ends with the arrow, not with the thing that opened the
   * callback: `navigator.clipboard.writeText(x).then(() =>` ends in `=>`. The
   * first version tested for a trailing `.then(` and so reported the
   * copy-to-clipboard success in ErrorFallback as a control with no mechanism —
   * the mechanism was one frame out. Strip the arrow and its parameter list
   * first, then ask what opened the callback.
   */
  const trimmed = header
    .replace(/\s+$/, '')
    .replace(/(async\s*)?\(?[\w\s,{}:]*\)?\s*=>$/, '')
    .replace(/\s+$/, '');
  return /(\.then|\.catch|\.finally)\s*\($/.test(trimmed)
    || /(onSuccess|onSettled|onCompleted|onError)\s*:$/.test(trimmed);
}

/**
 * Announcements that legitimately have no mechanism, with why.
 *
 * Same shape as `AUDIT_EXEMPT_ROUTES` in `tests/verify-audit.mjs`, for the same
 * reason: a guard with no way to say "this one is fine" gets switched off.
 */
const EXEMPT = Object.freeze({
  'features/design-system/DesignSystemPage.tsx:142':
    'a component gallery — the demo form exists to show the Form and toast components working, and has no data behind it by design. Not a control over anything.',
  'features/design-system/DesignSystemPage.tsx:1223':
    'the same gallery: the addToast variant of the demonstration below it.',
  'features/design-system/DesignSystemPage.tsx:1185':
    'the same gallery, demonstrating the toast component itself — a button whose stated purpose is "Trigger Success Toast". A toast that raised a real request would not be a demonstration of a toast.',
  'features/design-system/DesignSystemPage.tsx:1211':
    'the same gallery again, reached only once the detector stopped filtering on type:\'success\' — this one is the info variant of the demonstration. The whole page is behind envConfig.showDemoCredentials, which is forced false on production builds.',
});

/**
 * Known-dishonest controls, each with what it would take to fix it.
 *
 * Same discipline as `AUDIT_COVERAGE_DEBT`: a reason is mandatory, an entry
 * that now has a mechanism must be removed, and an entry whose line no longer
 * holds an announcement must be removed too — a line-numbered exception that
 * has drifted excuses whatever is at that line now.
 *
 * This list is the honest state of the application, not a way of passing. It
 * shrinks; it must never grow. Anything added here is reported before it is
 * added.
 */
const DEBT = Object.freeze({
  /*
   * EMPTY, for the first time.
   *
   * The single entry here was UsersPage's lock/unlock control, which announced
   * "User Status Updated" and performed nothing. It is no longer excused
   * because it no longer announces anything: all four of that page's actions
   * are disabled and say so, pending the interaction decision they were always
   * blocked on. The endpoints are unchanged and still exist.
   *
   * The guard below is what forced this edit — a line-numbered exemption whose
   * line no longer holds an announcement excuses whatever moved into it, so a
   * fix that leaves its own exemption behind fails.
   */
});

/** Both lists excuse a site; only one of them is a defect. */
const ALLOWED = Object.freeze({ ...EXEMPT, ...DEBT });

/* ================================================================== *
 * Collect every success announcement
 * ================================================================== */

const files = (() => {
  try { return walk(FE_ROOT); } catch { return null; }
})();

if (files === null) {
  console.log(`\n  SKIP  the frontend is not present at ${FE_ROOT}.`);
  console.log('        Set FRONTEND_SRC_PATH, or run this where both checkouts sit side by side.');
  process.exit(0);
}

/**
 * Every success announcement, with the handler that raises it.
 *
 * Two call shapes, because this codebase has two: `toast.success(...)` and
 * `addToast({ ..., type: 'success' })`. Looking for only the first would have
 * missed 110 of the 142 toasts in the application — including the photograph
 * placeholder, which used the second.
 */
function announcements() {
  const found = [];
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const src = strip(raw);
    const frames = functionFrames(src);
    const rel = path.relative(FE_ROOT, file);

    /*
     * ─────────────────────────────────────────────────────────────────────
     * THE LEVEL IS NOT THE CLAIM.
     *
     * This collected `toast.success` and `addToast({ type: 'success' })` and
     * nothing else — so it judged the SEVERITY a developer picked for the
     * notification rather than the STATEMENT a user reads. Ten dishonest
     * controls sat outside the walk for exactly that reason, and they were not
     * borderline: "Password reset instructions sent to {email}" with an empty
     * handler is `type: 'info'`, and "Deleted {n} cohorts." is `toast.info`.
     *
     * The same control could move in or out of this suite by one word that
     * changes only the colour of a banner. That is rule 7a applied to the
     * guard itself: matching a string is not asserting a behaviour.
     *
     * So every notification is collected except `error` and `warning`, which
     * report a FAILURE and cannot be claiming a success. What narrows the set
     * afterwards is `inScope()` — whether the text asserts an action — not the
     * level.
     * ─────────────────────────────────────────────────────────────────────
     */
    const sites = [];
    for (const m of src.matchAll(/toast\.(\w+)\s*\(/g)) {
      if (m[1] === 'error' || m[1] === 'warning') continue;
      sites.push({ index: m.index, callEnd: m.index + m[0].length, level: m[1] });
    }
    for (const m of src.matchAll(/addToast\s*\(\s*\{/g)) {
      let depth = 0;
      let end = m.index;
      for (let i = m.index + m[0].length - 1; i < src.length; i += 1) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') { depth -= 1; if (depth === 0) { end = i; break; } }
      }
      const obj = src.slice(m.index, end + 1);
      const declared = obj.match(/type\s*:\s*['"](\w+)['"]/)?.[1] ?? 'none';
      if (declared === 'error' || declared === 'warning') continue;
      sites.push({ index: m.index, callEnd: end + 1, level: declared });
    }

    const imported = remoteImports(src);
    const wrapper = isAnnouncementOnlyModule(src);

    for (const site of sites) {
      const frame = enclosing(frames, site.index);
      /* The call arguments, for the claim; the frame body, for the mechanism. */
      let argsEnd = site.callEnd;
      let depth = 1;
      for (let i = site.callEnd; i < src.length && depth > 0; i += 1) {
        if (src[i] === '(') depth += 1;
        else if (src[i] === ')') depth -= 1;
        argsEnd = i;
      }
      const call = src.slice(site.index, Math.min(argsEnd + 1, site.index + 600));
      found.push({
        file: rel,
        line: lineOf(src, site.index),
        level: site.level,
        text: call,
        title: titleOf(call),
        message: messageOf(call),
        body: frame ? src.slice(frame.start, frame.end + 1) : '',
        header: frame?.header ?? '',
        hasFrame: Boolean(frame),
        producer: producingConstruct(src, site.index),
        imported,
        wrapper,
      });
    }
  }
  return found;
}

/**
 * The TITLE, which is where a control makes its claim.
 *
 * `toast.success('Email Sent', 'Certificate sent to …')` and
 * `addToast({ title: 'Leave Approved', message: … })`. The message is prose and
 * matching it produced a false reading immediately: "Loaded saved template" on
 * a handler that applies a filter preset tripped the word "saved", which is an
 * adjective there, not a claim. Titles assert; messages describe.
 */
/*
 * The MESSAGE, used only to decide whether an announcement is worth judging.
 *
 * `claimIn` (check B) still reads the title alone, and the reason is unchanged:
 * messages are prose, and "Loaded saved template" tripped the word "saved" as an
 * adjective. But check A does not reason about WHICH verb — it asks only whether
 * the handler acts — so for scope it is the wrong trade to ignore the message.
 *
 * Concretely: the Post Announcement control's title is a button label, and its
 * claim lives entirely in the message — "Announcement editor opened. Broadcast
 * notice to all company feeds." Title-only scope walked straight past a control
 * that does nothing at all.
 */
function messageOf(call) {
  const named = call.match(/message\s*:\s*[`'"]([^`'"]*)[`'"]/);
  if (named) return named[1];
  const positional = call.match(/toast\.\w+\s*\(\s*[`'"][^`'"]*[`'"]\s*,\s*[`'"]([^`'"]*)[`'"]/);
  return positional ? positional[1] : '';
}

function titleOf(call) {
  const named = call.match(/title\s*:\s*[`'"]([^`'"]*)[`'"]/);
  if (named) return named[1];
  const positional = call.match(/toast\.\w+\s*\(\s*[`'"]([^`'"]*)[`'"]/);
  return positional ? positional[1] : '';
}

/**
 * A module that exists to raise notifications on a caller's behalf.
 *
 * `lib/notify.ts` is one: `notify.created(entityName)` raises a toast saying
 * "X Created" and performs nothing, correctly, because the caller is what did
 * the creating. Holding it to "does this body contain a fetch" would demand a
 * mechanism from the one kind of function that must not have one — and the
 * callers are all in this same walk, so nothing goes unchecked by skipping it.
 *
 * Detected by what it imports, not by its path: a module that pulls in the
 * toast API and nothing that acts. The classification is printed, so it is
 * visible rather than a silent exclusion.
 */
function isAnnouncementOnlyModule(src) {
  const froms = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  if (!froms.some((f) => /ToastContext|toast/i.test(f))) return false;
  return !froms.some((f) => REMOTE_MODULE.test(f) || /^react$|react-router|store|hooks/.test(f));
}

const ALL_NOTIFICATIONS = announcements();

/*
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT IS IN SCOPE, AND WHY IT IS NOT THE LEVEL.
 *
 * An announcement is judged when it CLAIMS something — the text asserts an
 * action completed or in flight — or when it is flagged `success`, which is a
 * claim in itself even when the wording is bare ("Done!").
 *
 * Everything else is a notification, not a claim: "Select an employee first",
 * "Showing 10 of 45". Judging those would drown the signal in advice.
 *
 * The consequence to keep in mind: a claim phrased with a verb outside the four
 * vocabularies above is a MISS, and misses here are the failure mode this suite
 * has already had once. The list is maintenance, not decoration.
 * ─────────────────────────────────────────────────────────────────────────
 */
const inScope = (a) => a.level === 'success' || assertsAnAction(a.title) || assertsAnAction(a.message);
const ANNOUNCEMENTS = ALL_NOTIFICATIONS.filter(inScope);
const WRAPPER_MODULES = [...new Set(ANNOUNCEMENTS.filter((a) => a.wrapper).map((a) => a.file))];

console.log('\nCoverage');

check('the walk finds the success announcements this codebase has', () => {
  /*
   * A non-vacuity guard, and it is not optional here. Every check below reports
   * "no offenders", and "no offenders" is also what a walk that found nothing
   * reports. The floor is derived from a plain grep over the same tree rather
   * than from a number typed here, so deleting half the frontend does not make
   * this pass.
   */
  const grepped = files.reduce((n, f) => {
    const src = strip(fs.readFileSync(f, 'utf8'));
    return n + (src.match(/toast\.success\s*\(/g)?.length ?? 0);
  }, 0);
  if (grepped === 0) return 'there are no toast.success calls at all — the walk has nothing to check';
  const viaToastSuccess = ANNOUNCEMENTS.filter((a) => a.text.startsWith('toast.success')).length;
  if (viaToastSuccess < grepped) return `found ${viaToastSuccess} of ${grepped} toast.success calls`;
  return ANNOUNCEMENTS.length > grepped
    || `found no addToast success announcements, and this codebase uses that shape more than the other`;
});

check('a cache invalidation does not count as a mechanism', () => {
  /*
   * A guard on the guard. `invalidateQueries` reads like work and performs
   * none; while it counted, a bulk delete that deleted nothing passed. If it
   * reappears in any mechanism list — including through the ANY_MECHANISM
   * spread — this fails rather than quietly widening again.
   */
  const probe = 'queryClient.invalidateQueries({ queryKey: k });';
  if (matchesAny(REMOTE_MECHANISM, probe)) return 'invalidateQueries is back in REMOTE_MECHANISM';
  if (matchesAny(ANY_MECHANISM, probe)) return 'invalidateQueries is reachable through ANY_MECHANISM';
  return NOT_A_MECHANISM.some((re) => re.test(probe))
    || 'NOT_A_MECHANISM no longer describes what it is named for';
});

check('the scope is decided by the claim, not by the level', () => {
  /*
   * Non-vacuity for the widening. If every judged announcement were still a
   * `success` one, the detector change would have achieved nothing and every
   * check below would be reporting on the old set.
   */
  const judged = ANNOUNCEMENTS.length;
  const byClaimOnly = ANNOUNCEMENTS.filter((a) => a.level !== 'success').length;
  if (!judged) return 'nothing is in scope at all';
  return byClaimOnly > 0
    || `all ${judged} judged announcements are type:'success' — the widened detector found no claim at another level, which it should have`;
});

check('every announcement resolves to an enclosing handler', () => {
  const orphans = ANNOUNCEMENTS.filter((a) => !a.hasFrame && !a.wrapper);
  return orphans.length === 0
    || `${orphans.map((a) => `${a.file}:${a.line}`).join(', ')} — the frame walk cannot see the handler, so it cannot judge it`;
});

/* ================================================================== *
 * Check A — a handler that does nothing
 * ================================================================== */
console.log('\nA. Announcements with no mechanism at all');

check('no success announcement sits in a handler that does nothing', () => {
  const offenders = ANNOUNCEMENTS.filter((a) => {
    if (!a.hasFrame || a.wrapper) return false;
    if (isDownstreamOfACall(a.header) && hasMechanism(a, a.producer)) return false;
    /* The announcement itself is not a mechanism. */
    const withoutToast = a.body.split(/toast\.\w+\s*\(|addToast\s*\(/).join(' ');
    return !matchesAny(ANY_MECHANISM, withoutToast) && !callsRemoteImport(withoutToast, a.imported);
  }).map((a) => `${a.file}:${a.line}`);
  const unexplained = offenders.filter((o) => !ALLOWED[o]);
  return unexplained.length === 0
    || `${unexplained.join(', ')} — the handler announces a success and performs no action of any kind`;
});

/* ================================================================== *
 * Check B — a claim the handler cannot support
 * ================================================================== */
console.log('\nB. Claims the handler cannot support');

function claimIn(announcement) {
  const lower = String(announcement.title ?? '').toLowerCase();
  for (const word of SELF_DECLARED_FAKE) if (lower.includes(word)) return { word, kind: 'self-declared' };
  for (const word of REMOTE_CLAIMS) if (new RegExp(`\\b${word}\\b`).test(lower)) return { word, kind: 'remote' };
  for (const word of LOCAL_ARTEFACT_CLAIMS) if (new RegExp(`\\b${word}\\b`).test(lower)) return { word, kind: 'local' };
  return null;
}

check('no control describes itself as a placeholder in the text a user reads', () => {
  const offenders = ANNOUNCEMENTS
    .filter((a) => !a.wrapper && claimIn(a)?.kind === 'self-declared')
    .map((a) => `${a.file}:${a.line} "${claimIn(a).word.trim()}"`);
  const unexplained = offenders.filter((o) => !ALLOWED[o.split(' "')[0]]);
  return unexplained.length === 0 || unexplained.join(' | ');
});

check('a success announcing a server-side action has a server call behind it', () => {
  const offenders = ANNOUNCEMENTS.filter((a) => {
    if (!a.hasFrame || a.wrapper) return false;
    if (isDownstreamOfACall(a.header) && hasMechanism(a, a.producer)) return false;
    const claim = claimIn(a);
    if (!claim || claim.kind !== 'remote') return false;
    return !matchesAny(REMOTE_MECHANISM, a.body) && !callsRemoteImport(a.body, a.imported);
  }).map((a) => `${a.file}:${a.line} claims "${claimIn(a).word}"`);
  const unexplained = offenders.filter((o) => !ALLOWED[o.split(' claims')[0]]);
  return unexplained.length === 0
    || `${unexplained.join(' | ')} — nothing in the handler reaches the server`;
});

check('a success announcing a file or a print produces one', () => {
  const offenders = ANNOUNCEMENTS.filter((a) => {
    if (!a.hasFrame || a.wrapper) return false;
    if (isDownstreamOfACall(a.header) && hasMechanism(a, a.producer)) return false;
    const claim = claimIn(a);
    if (!claim || claim.kind !== 'local') return false;
    /* Either mechanism counts: a download can be a server round trip or a Blob
     * built in the page, and both are real. */
    return !matchesAny([...LOCAL_MECHANISM, ...REMOTE_MECHANISM], a.body)
      && !callsRemoteImport(a.body, a.imported);
  }).map((a) => `${a.file}:${a.line} claims "${claimIn(a).word}"`);
  const unexplained = offenders.filter((o) => !ALLOWED[o.split(' claims')[0]]);
  return unexplained.length === 0
    || `${unexplained.join(' | ')} — no file is produced and nothing is fetched`;
});

/* ================================================================== *
 * The allowlist keeps itself honest
 * ================================================================== */
console.log('\nThe allowlist');

check('every exception carries a reason', () => {
  const blank = Object.entries(ALLOWED).filter(([, reason]) => !reason || reason.length < 20);
  return blank.length === 0
    || `${blank.map(([k]) => k).join(', ')} — an exception without a reason is an omission`;
});

check('nothing is excused that now has a mechanism', () => {
  /* Self-clearing. An entry that survives being fixed is an entry nobody
   * re-reads, and the next real offender hides behind it. */
  const stale = Object.keys(ALLOWED).filter((key) => {
    const a = ANNOUNCEMENTS.find((x) => `${x.file}:${x.line}` === key);
    return a && matchesAny(ANY_MECHANISM, a.body);
  });
  return stale.length === 0 || `${stale.join(', ')} — remove from the allowlist`;
});

check('nothing is excused that no longer exists', () => {
  const dangling = Object.keys(ALLOWED)
    .filter((key) => !ANNOUNCEMENTS.some((a) => `${a.file}:${a.line}` === key));
  return dangling.length === 0
    || `${dangling.join(', ')} — a line-numbered exception that has moved excuses whatever is at that line now`;
});

console.log(`\n  ---- ${ANNOUNCEMENTS.length} success announcements across ${files.length} files`);
if (WRAPPER_MODULES.length) {
  console.log(`  ---- notification helpers, judged by their callers instead: ${WRAPPER_MODULES.join(', ')}`);
}
console.log(`  ---- ${Object.keys(EXEMPT).length} exempt, ${Object.keys(DEBT).length} known-dishonest control(s) outstanding`);

/* ================================================================== *
 * Summary
 * ================================================================== */
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}

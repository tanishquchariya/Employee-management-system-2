import React, { useEffect, useState } from 'react';
import { formatAppDateTime } from '../shared/formatters';
import { useParams } from 'react-router-dom';
import { ShieldCheck, ShieldX, ShieldAlert, Clock, Search } from 'lucide-react';
import { verifyCertificate, VerificationResult, EffectiveStatus } from '../../services/certificate.service';

/**
 * The public credential verification page — the thing a QR code points at.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * DELIBERATELY OUTSIDE THE APPLICATION SHELL.
 *
 * Whoever opens this has no account and never will: a prospective employer
 * checking an internship certificate, a university confirming a placement. So
 * it renders standalone — no sidebar, no header, no navigation into the
 * application, nothing that suggests there is a system here to sign in to.
 *
 * It shows the four things the backend publishes and no more. Every other field
 * on the record stays behind authentication, and the values shown were frozen
 * onto the certificate at issue time, so editing a trainee's record a year
 * later does not rewrite what an already-issued credential verifies as.
 *
 * A revoked or expired credential is REPORTED, not hidden. Someone holding a
 * withdrawn document has to be told it was withdrawn — that is the entire
 * purpose of the page, and a "not found" in its place would leave them
 * believing the code was mistyped.
 * ─────────────────────────────────────────────────────────────────────────
 */

const PRESENTATION: Record<EffectiveStatus, { icon: React.ReactNode; tone: string; headline: string; note: string }> = {
  Valid: {
    icon: <ShieldCheck className="h-10 w-10" />,
    tone: 'text-emerald-600 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/40 dark:border-emerald-900',
    headline: 'This credential is valid',
    note: 'It was issued by the organisation named below and has not been withdrawn.',
  },
  Invalid: {
    icon: <ShieldAlert className="h-10 w-10" />,
    tone: 'text-red-600 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/40 dark:border-red-900',
    headline: 'This credential is not valid',
    note: 'The issuing organisation has marked it invalid. Do not rely on it.',
  },
  Revoked: {
    icon: <ShieldX className="h-10 w-10" />,
    tone: 'text-red-600 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/40 dark:border-red-900',
    headline: 'This credential has been revoked',
    note: 'It was issued and later withdrawn by the issuing organisation.',
  },
  Expired: {
    icon: <Clock className="h-10 w-10" />,
    tone: 'text-amber-600 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/40 dark:border-amber-900',
    headline: 'This credential has expired',
    note: 'It was valid when issued. Its validity period has since ended.',
  },
};

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) =>
  value ? (
    <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 py-2 border-b border-border/60 last:border-0">
      <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground sm:w-40 shrink-0">{label}</dt>
      <dd className="text-sm text-foreground">{value}</dd>
    </div>
  ) : null;

export const VerifyCredentialPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  // The answer is remembered with the token it belongs to; state is derived from it.
  const [lookup, setLookup] = useState<{ token: string; result: VerificationResult | null } | null>(null);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!token) return undefined;
    let live = true;
    verifyCertificate(token).then((found) => {
      if (live) setLookup({ token, result: found });
    });
    return () => {
      live = false;
    };
  }, [token]);

  const result = token && lookup?.token === token ? lookup.result : null;
  const state: 'loading' | 'found' | 'missing' = !token
    ? 'missing'
    : lookup?.token !== token
      ? 'loading'
      : result ? 'found' : 'missing';

  const presentation = result ? PRESENTATION[result.status] ?? PRESENTATION.Invalid : null;

  return (
    <div className="min-h-screen bg-background flex items-start justify-center px-4 py-12">
      <div className="w-full max-w-2xl space-y-6">
        <div className="text-center space-y-1">
          <h1 className="text-xl font-black text-foreground">Credential verification</h1>
          <p className="text-xs text-muted-foreground">
            Check a certificate or offer letter against the issuing organisation's record.
          </p>
        </div>

        {state === 'loading' && (
          <div className="rounded-3xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            Checking…
          </div>
        )}

        {state === 'missing' && (
          <div className="rounded-3xl border border-border bg-card p-8 space-y-4">
            <div className="text-center space-y-2">
              <Search className="h-8 w-8 text-muted-foreground mx-auto" />
              <p className="text-sm font-bold text-foreground">No certificate matches that verification code.</p>
              <p className="text-xs text-muted-foreground">
                Check the code printed on the document, or scan its QR code again.
              </p>
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim()) window.location.assign(`/verify/${encodeURIComponent(typed.trim())}`);
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Verification code"
                className="flex-1 bg-background border border-input rounded-2xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-2xl bg-primary text-primary-foreground text-sm font-bold disabled:opacity-50"
                disabled={!typed.trim()}
              >
                Check
              </button>
            </form>
          </div>
        )}

        {state === 'found' && result && presentation && (
          <div className="rounded-3xl border border-border bg-card overflow-hidden">
            <div className={`flex items-center gap-4 p-6 border-b ${presentation.tone}`}>
              {presentation.icon}
              <div>
                <p className="font-black text-base">{presentation.headline}</p>
                <p className="text-xs opacity-90">{presentation.note}</p>
              </div>
            </div>

            <dl className="p-6">
              <Row label="Name" value={result.name} />
              <Row label="Programme" value={result.programme} />
              <Row label="Duration" value={result.duration} />
              <Row label="Organisation" value={result.organisation} />
              <Row label="Document" value={result.type} />
              <Row label="Certificate ID" value={result.certificateId} />
              <Row label="Issued" value={result.issueDate} />
              <Row label="Valid until" value={result.validUntil} />
              <Row label="Reason for revocation" value={result.revokedReason} />
            </dl>

            <p className="px-6 pb-6 text-[10px] text-muted-foreground">
              Checked {formatAppDateTime(result.verifiedAt)}. This page reflects the issuing
              organisation's record at the moment it was loaded. A printed or forwarded copy of a
              document is not itself evidence of anything — this page is.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default VerifyCredentialPage;

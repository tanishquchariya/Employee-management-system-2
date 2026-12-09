import { apiClient } from './api/client';

/**
 * Certificate types, as the BACKEND defines them.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE FOUR "CATEGORY" LABELS THAT USED TO BE HERE ARE GONE.
 *
 * This file carried a `CATEGORY_FOR_TYPE` map onto Achievement / Training
 * Completion / Excellence / Onboarding, and a `TYPE_FOR_CATEGORY` map back.
 * The inverse was lossy — three of the seven backend types had no way home —
 * so a template created as "Achievement" was always stored as `Experience`,
 * whatever it actually was, and 'Internship Offer' would have been silently
 * unreachable the moment it was added.
 *
 * Same conclusion the audit work reached about outcome and severity: one
 * definition, rendered in as many places as needed, never translated into a
 * second vocabulary on the way through.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const CERTIFICATE_TYPES = [
  'Experience',
  'Relieving',
  'Internship',
  'Internship Offer',
  'Appreciation',
  'Training',
  'Salary',
  'Employment',
] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

/**
 * Statuses, as the backend defines them.
 *
 * `Expired` is derived from `validUntil` server-side and arrives as
 * `effectiveStatus`; it is never stored and must never be sent back.
 *
 * The previous shape here was `'Verified' | 'Revoked'`, mapped with
 * `raw.status === 'Revoked' ? 'Revoked' : 'Verified'` — so a certificate stored
 * as **Invalid**, and one that had **expired**, both displayed as "Verified".
 * A verification screen telling a reader that an invalid credential is verified
 * is the worst version of this defect in the application.
 */
export const CERTIFICATE_STATUSES = ['Valid', 'Invalid', 'Revoked'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];
export type EffectiveStatus = CertificateStatus | 'Expired';

export interface CertificateTemplate {
  id: string;
  name: string;
  type: CertificateType;
  description: string;
  body: string;
  issuedCount: number;
  isActive: boolean;
  createdByName: string;
}

export interface CertificateLog {
  id: string;
  certificateNumber: string;
  subjectType: 'Employee' | 'Trainee';
  subjectId: string;
  subjectName: string;
  employeeCode: string;
  templateName: string;
  type: CertificateType;
  issuedDate: string;
  issuedByName: string;
  status: CertificateStatus;
  /** Server-derived: `status`, or 'Expired' when validUntil has passed. */
  effectiveStatus: EffectiveStatus;
  validUntil: string;
  revokedReason: string;
  hasDocument: boolean;
  renderedBody: string;
}

/** What the public verification page shows. Deliberately this and no more. */
export interface VerificationResult {
  certificateId: string;
  type: string;
  issueDate: string;
  status: EffectiveStatus;
  name: string;
  programme: string;
  duration: string;
  organisation: string;
  revokedReason: string;
  validUntil: string;
  verifiedAt: string;
}

/** A template as the API sends it; any field but `id` may be missing on older rows. */
type RawTemplate = Partial<CertificateTemplate> & { id: string };

/** A certificate as the API sends it. `documentKey` is mapped to `hasDocument`. */
type RawLog = Partial<Omit<CertificateLog, 'subjectId' | 'hasDocument'>> & {
  id: string;
  subjectId?: string | number | null;
  documentKey?: string | null;
};

function toTemplate(raw: RawTemplate): CertificateTemplate {
  return {
    id: raw.id,
    name: raw.name ?? '',
    type: raw.type ?? 'Experience',
    description: raw.description ?? '',
    body: raw.body ?? '',
    issuedCount: raw.issuedCount ?? 0,
    isActive: raw.isActive !== false,
    createdByName: raw.createdByName ?? '',
  };
}

function toLog(raw: RawLog): CertificateLog {
  return {
    id: raw.id,
    certificateNumber: raw.certificateNumber ?? '',
    subjectType: raw.subjectType ?? 'Employee',
    subjectId: raw.subjectId ? String(raw.subjectId) : '',
    subjectName: raw.subjectName ?? '',
    employeeCode: raw.employeeCode ?? '',
    templateName: raw.templateName ?? '',
    type: raw.type ?? 'Experience',
    issuedDate: raw.issuedDate ?? '',
    issuedByName: raw.issuedByName ?? '',
    status: raw.status ?? 'Valid',
    /* Falls back to the stored status rather than to 'Valid': an older server
     * that does not send `effectiveStatus` must not turn a revoked row green. */
    effectiveStatus: raw.effectiveStatus ?? raw.status ?? 'Valid',
    validUntil: raw.validUntil ?? '',
    revokedReason: raw.revokedReason ?? '',
    hasDocument: Boolean(raw.documentKey),
    renderedBody: raw.renderedBody ?? '',
  };
}

export const certificateService = {
  async getTemplates(): Promise<CertificateTemplate[]> {
    const res = await apiClient.get<RawTemplate[]>('/certificates/templates');
    return (res.data || []).map(toTemplate);
  },

  async createTemplate(data: {
    name: string;
    type: CertificateType;
    body?: string;
    description?: string;
    isActive?: boolean;
  }): Promise<CertificateTemplate> {
    const res = await apiClient.post<RawTemplate>('/certificates/templates', {
      name: data.name,
      type: data.type,
      description: data.description ?? '',
      body:
        data.body ||
        'This is to certify that {{fullName}} has served {{companyName}} since {{joinDate}}.\n\nIssued on {{issueDate}}.',
      isActive: data.isActive !== false,
    });
    return toTemplate(res.data);
  },

  async updateTemplate(id: string, data: Partial<CertificateTemplate>): Promise<CertificateTemplate> {
    const res = await apiClient.patch<RawTemplate>(`/certificates/templates/${id}`, {
      name: data.name,
      type: data.type,
      isActive: data.isActive,
    });
    return toTemplate(res.data);
  },

  async deleteTemplate(id: string): Promise<boolean> {
    await apiClient.delete(`/certificates/templates/${id}`);
    return true;
  },

  async getLogs(params: { search?: string; status?: EffectiveStatus; type?: CertificateType } = {}): Promise<CertificateLog[]> {
    const res = await apiClient.get<RawLog[]>('/certificates', {
      params: { limit: 200, ...params },
    });
    return (res.data || []).map(toLog);
  },

  async getById(id: string): Promise<CertificateLog> {
    const res = await apiClient.get<RawLog>(`/certificates/${id}`);
    return toLog(res.data);
  },

  /** Renders without issuing, so a draft can be checked before it is handed out. */
  async preview(
    templateId: string,
    subjectType: 'Employee' | 'Trainee',
    subjectId: string,
    overrides: Record<string, string> = {}
  ) {
    const res = await apiClient.post<{ rendered: string; unresolved: string[]; availableVariables: string[] }>(
      '/certificates/preview',
      { templateId, subjectType, subjectId, overrides }
    );
    return res.data;
  },

  async issue(args: {
    templateId: string;
    subjectType: 'Employee' | 'Trainee';
    subjectId: string;
    validUntil?: string;
    overrides?: Record<string, string>;
  }): Promise<CertificateLog> {
    const res = await apiClient.post<RawLog>('/certificates/issue', {
      templateId: args.templateId,
      subjectType: args.subjectType,
      subjectId: args.subjectId,
      ...(args.validUntil ? { validUntil: args.validUntil } : {}),
      overrides: args.overrides ?? {},
    });
    return toLog(res.data);
  },

  /**
   * Marks a certificate valid, invalid or revoked.
   *
   * One call for all three. A reason is required for every transition,
   * reinstatement included — "who un-revoked this and why" is exactly the
   * question somebody asks later.
   */
  async setStatus(id: string, status: CertificateStatus, reason: string): Promise<CertificateLog> {
    const res = await apiClient.post<RawLog>(`/certificates/${id}/status`, { status, reason });
    return toLog(res.data);
  },

  /** Attaches the signed counterpart. Raw PDF bytes; see the backend note. */
  async attachDocument(id: string, file: File): Promise<void> {
    await apiClient.post(`/certificates/${id}/document`, undefined, {
      rawBody: file,
      headers: { 'Content-Type': file.type },
    });
  },

  /** A short-lived presigned URL for the attached signed copy. */
  async getDocumentUrl(id: string): Promise<string> {
    const res = await apiClient.get<{ url: string }>(`/certificates/${id}/document-url`);
    return res.data.url;
  },
};

/**
 * Looks up a credential by its verification token — the unauthenticated route.
 *
 * Separate from `certificateService` on purpose: this is the only call in the
 * application that must work with no session, and grouping it with the
 * authenticated calls invites someone to add a token to it.
 */
export async function verifyCertificate(token: string): Promise<VerificationResult | null> {
  try {
    const res = await apiClient.get<VerificationResult>(`/verify/${encodeURIComponent(token)}`, {
      skipToast: true,
    });
    return (res.data as VerificationResult) ?? null;
  } catch {
    /* An unknown code is a normal answer on a verification page, not an error
     * to raise: "no certificate matches that code" IS the result. */
    return null;
  }
}

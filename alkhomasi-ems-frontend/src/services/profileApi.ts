/**
 * Profile API.
 *
 * Previously a localStorage mock, which meant profile edits and password
 * changes never left the browser. Every operation now goes to the server:
 * profile reads and writes through `/profile`, password changes through
 * `/auth/change-password`.
 */
import {
  UserProfileData,
  PersonalInfo,
  ProfessionalInfo,
  EmergencyContact,
  ProfileSettings,
  PasswordChangePayload,
} from '../types/profile';
import { apiClient } from './api/client';
import { formatCurrency } from '../lib/utils';
import { APP_TIME_ZONE } from '../config/locale';
import { authService } from './auth.service';
import { toEmployeeDocuments, ownDocumentsApi, type DocumentUploadMeta, type DocumentDownload } from './employeeDocuments';

/**
 * Maps the server's employee record onto the profile view model.
 *
 * The view model nests address and manager, and carries a few presentation
 * fields (fullName, masked tax id) that the record does not store directly, so
 * they are derived rather than invented.
 */
/** The owner's employee record as `/profile` returns it; only the fields read here. */
interface RawProfile {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  gender?: PersonalInfo['gender'];
  maritalStatus?: PersonalInfo['maritalStatus'];
  nationality?: string;
  address?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  country?: string;
  taxIdMasked?: string;
  employeeCode?: string;
  designation?: string;
  designationLevel?: string;
  departmentName?: string;
  managerId?: string;
  managerName?: string;
  joinDate?: string;
  employmentType?: string;
  location?: string;
  workShift?: string;
  shiftSchedule?: string;
  status?: string;
  payFrequency?: string;
  baseSalary?: number | null;
  emergencyContact?: {
    name?: string;
    relationship?: string;
    phone?: string;
    alternatePhone?: string;
    address?: string;
  } | null;
  documents?: unknown;
  settings?: Partial<ProfileSettings>;
  hasPhoto?: boolean;
}

function toProfile(raw: RawProfile): UserProfileData {
  const contact = raw.emergencyContact ?? {};
  const contacts: EmergencyContact[] = contact?.name
    ? ([{
        id: 'ec-primary',
        name: contact.name ?? '',
        relationship: contact.relationship ?? '',
        phone: contact.phone ?? '',
        alternatePhone: contact.alternatePhone ?? '',
        address: contact.address ?? '',
        isPrimary: true,
      }] as unknown as EmergencyContact[])
    : [];

  const personal = {
    fullName: `${raw.firstName ?? ''} ${raw.lastName ?? ''}`.trim(),
    email: raw.email ?? '',
    phone: raw.phone ?? '',
    dateOfBirth: raw.dateOfBirth ?? '',
    gender: raw.gender ?? 'Prefer not to say',
    maritalStatus: raw.maritalStatus ?? 'Single',
    nationality: raw.nationality ?? '',
    address: {
      street: raw.address ?? '',
      city: raw.city ?? '',
      state: raw.state ?? '',
      pinCode: raw.pinCode ?? '',
      country: raw.country ?? '',
    },
    // Tax identifiers are not returned by the profile endpoint; showing a
    // fabricated mask would imply data the server never sent.
    taxIdMasked: raw.taxIdMasked ?? '',
  } as unknown as PersonalInfo;

  const professional = {
    employeeId: raw.employeeCode ?? '',
    title: raw.designation ?? '',
    department: raw.departmentName ?? '',
    role: raw.designation ?? '',
    manager: {
      id: raw.managerId ?? '',
      name: raw.managerName ?? '',
      title: '',
      hasPhoto: false,
    },
    dateOfJoining: raw.joinDate ?? '',
    employmentType: raw.employmentType ?? '',
    workLocation: raw.location ?? '',
    // The employee record stores the shift as `workShift`.
    shiftSchedule: raw.workShift ?? raw.shiftSchedule ?? '',
    status: raw.status ?? '',
    payFrequency: raw.payFrequency ?? '',
    /*
     * The Compensation Band panel read `annualSalary` and `gradeLevel`, neither
     * of which was ever mapped, so both rendered blank. `/profile` returns the
     * owner's own record with compensation included, so the salary is derived
     * from it here; the employee record carries no separate grade, so the
     * designation level is the honest stand-in rather than a made-up "L3".
     */
    annualSalary: raw.baseSalary == null ? '' : `${formatCurrency(raw.baseSalary)} / yr`,
    gradeLevel: raw.designationLevel ?? '',
  } as unknown as ProfessionalInfo;

  return {
    personal,
    professional,
    emergencyContacts: contacts,
    documents: toEmployeeDocuments(raw.documents),
    settings: { ...DEFAULT_PROFILE_SETTINGS, ...((raw.settings ?? {}) as Partial<ProfileSettings>) },
    hasPhoto: Boolean(raw.hasPhoto),
  } as unknown as UserProfileData;
}

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE SETTINGS TAB CRASHED ON OPEN, FOR EVERY USER.
 *
 * `settings: (raw.settings ?? {}) as ProfileSettings` — a cast, not a
 * conversion. `GET /profile` returns the employee record, and the Employee
 * schema has no `settings` path at all, so this was `{}` on every response
 * and the cast made TypeScript believe otherwise. The (now removed)
 * `SettingsTab` then read
 * `formSettings.emailNotifications.announcements` during its first render
 * and threw "Cannot read properties of undefined".
 *
 * A complete default is supplied here and the server's value (when there
 * is one) is merged over it, so the shape the type promises is the shape
 * the UI receives.
 *
 * Note what this does NOT do: it does not make preferences persist. There
 * is nowhere to persist them, and the tab that showed them has been removed
 * — see the note on `updateSettings()` below. The default stays because
 * `ProfileSettings` is still on `UserProfileData`: the shape the type
 * promises must be the shape the UI receives, whether or not anything
 * renders it today.
 * ─────────────────────────────────────────────────────────────────────────
 */
export const DEFAULT_PROFILE_SETTINGS: ProfileSettings = {
  emailNotifications: {
    announcements: true,
    payrollPayslips: true,
    leaveApprovals: true,
    attendanceAlerts: true,
    performanceReviews: true,
  },
  pushNotifications: {
    announcements: false,
    payrollPayslips: false,
    leaveApprovals: false,
    attendanceAlerts: false,
  },
  theme: 'system',
  language: 'en',
  timezone: APP_TIME_ZONE,
  twoFactorEnabled: false,
};

async function fetchProfile(): Promise<UserProfileData> {
  const res = await apiClient.get<RawProfile>('/profile');
  return toProfile(res.data);
}

async function patchProfile(body: Record<string, unknown>): Promise<UserProfileData> {
  const res = await apiClient.patch<RawProfile>('/profile', body);
  return toProfile(res.data);
}

export const profileApi = {
  async getProfile(): Promise<UserProfileData> {
    return fetchProfile();
  },

  async updatePersonal(personal: PersonalInfo): Promise<UserProfileData> {
    /*
     * `gender` and `dateOfBirth` are OMITTED when empty rather than sent as ''.
     *
     * The server validates gender as the enum Male|Female|Other and
     * dateOfBirth as ^\d{4}-\d{2}-\d{2}$, neither of which accepts an empty
     * string, so choosing "Not specified" — or saving a profile that never had
     * a date of birth — failed the whole PATCH with a 422 that named no field.
     */
    const payload: Record<string, unknown> = {
      phone: personal.phone,
      address: personal.address?.street ?? '',
      maritalStatus: personal.maritalStatus,
      nationality: personal.nationality,
    };
    if (personal.gender) payload.gender = personal.gender;
    if (personal.dateOfBirth) payload.dateOfBirth = personal.dateOfBirth;
    return patchProfile(payload);
  },

  /**
   * Designation, department, manager and joining date are HR-controlled and
   * deliberately not writable here; the server rejects them on this route. Only
   * the employee's own skills and work location are editable.
   */
  async updateProfessional(professional: ProfessionalInfo): Promise<UserProfileData> {
    return patchProfile({ location: professional.workLocation });
  },

  /**
   * Uploads the photograph ITSELF, not a URL pointing at one.
   *
   * The previous signature took a string, and the three kinds of string that
   * reached it were a `blob:` handle whose bytes were never sent anywhere, an
   * arbitrary remote URL that every viewer of the directory would then fetch,
   * and a generated SVG initials tile the client already derives from the name
   * for free. The server now takes raw image bytes, identifies them by their
   * magic numbers, and stores them in object storage under a random key.
   */
  async updateAvatar(file: File): Promise<UserProfileData> {
    await apiClient.put('/profile/avatar', undefined, {
      rawBody: file,
      headers: { 'Content-Type': file.type },
    });
    return fetchProfile();
  },

  async changePassword(payload: PasswordChangePayload): Promise<{ success: boolean; message: string }> {
    const result = await authService.changePassword(payload.currentPassword, payload.newPassword);
    return { success: result.success, message: result.message };
  },

  async addEmergencyContact(contact: Omit<EmergencyContact, 'id'>): Promise<UserProfileData> {
    return patchProfile({
      emergencyContact: {
        name: contact.name,
        relationship: contact.relationship,
        phone: contact.phone,
        alternatePhone: (contact as { alternatePhone?: string }).alternatePhone ?? '',
        address: (contact as { address?: string }).address ?? '',
      },
    });
  },

  async updateEmergencyContact(_id: string, updated: Partial<EmergencyContact>): Promise<UserProfileData> {
    const current = await fetchProfile();
    const existing = (current.emergencyContacts?.[0] ?? {}) as unknown as Record<string, string>;
    return patchProfile({
      emergencyContact: {
        name: updated.name ?? existing.name ?? '',
        relationship: updated.relationship ?? existing.relationship ?? '',
        phone: updated.phone ?? existing.phone ?? '',
        address: (updated as { address?: string }).address ?? existing.address ?? '',
      },
    });
  },

  async deleteEmergencyContact(_id?: string): Promise<UserProfileData> {
    return patchProfile({ emergencyContact: { name: '', relationship: '', phone: '', address: '' } });
  },

  /** Uploads the file itself; the server identifies it by its bytes. */
  async uploadDocument(file: File, meta: DocumentUploadMeta): Promise<UserProfileData> {
    await ownDocumentsApi.upload(file, meta);
    return fetchProfile();
  },

  /** A short-lived link to one of the caller's own documents. */
  async downloadDocument(id: string): Promise<DocumentDownload> {
    return ownDocumentsApi.download(id);
  },

  async deleteDocument(id: string): Promise<UserProfileData> {
    await ownDocumentsApi.remove(id);
    return fetchProfile();
  },

  /*
   * `updateSettings()` is gone, with the Profile > Preferences tab it served.
   *
   * It posted `{ settings }` to `PATCH /profile`, whose validator declares
   * twelve contact and personal fields and no `settings`; the validate
   * middleware strips unknown keys, so the body arrived empty and the
   * route's own "supply at least one field" refinement answered 422. The
   * Employee schema has no `settings` path it could have been written to
   * either. See the note on the tab's removal in ProfilePage.tsx.
   */

};

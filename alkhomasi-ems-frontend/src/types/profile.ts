import type { EmployeeDocument } from './employee';

export interface PersonalInfo {
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  gender: 'Male' | 'Female' | 'Non-Binary' | 'Prefer not to say';
  maritalStatus: 'Single' | 'Married' | 'Divorced' | 'Widowed';
  nationality: string;
  address: {
    street: string;
    city: string;
    state: string;
    pinCode: string;
    country: string;
  };
  taxIdMasked: string; // e.g. ***-**-6789
}

export interface ProfessionalInfo {
  employeeId: string;
  title: string;
  department: string;
  role: string;
  manager: {
    id: string;
    name: string;
    title: string;
    hasPhoto?: boolean;
  };
  dateOfJoining: string;
  employmentType: 'Full-time' | 'Part-time' | 'Contract' | 'Internship';
  workLocation: string; // e.g., 'Gwalior, Madhya Pradesh', 'Remote (India)'
  shiftSchedule: string; // e.g., '09:30 AM - 06:30 PM IST'
  gradeLevel: string; // designation level, e.g., 'Senior'
  annualSalary: string; // pre-formatted, e.g., '₹13,50,000 / yr'
  /** Employment status as recorded (Active, On Leave, Notice Period, Separated); '' when absent. */
  status?: string;
  payFrequency?: string;
}

export interface EmergencyContact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  email?: string;
  isPrimary: boolean;
  address?: string;
}

/** Profile documents share the employee document shape. */
export type UserDocument = EmployeeDocument;

export interface ProfileSettings {
  emailNotifications: {
    announcements: boolean;
    payrollPayslips: boolean;
    leaveApprovals: boolean;
    attendanceAlerts: boolean;
    performanceReviews: boolean;
  };
  pushNotifications: {
    announcements: boolean;
    payrollPayslips: boolean;
    leaveApprovals: boolean;
    attendanceAlerts: boolean;
  };
  theme: 'system' | 'light' | 'dark';
  language: string;
  timezone: string;
  twoFactorEnabled: boolean;
}

export interface UserProfileData {
  id: string;
  hasPhoto?: boolean;
  personal: PersonalInfo;
  professional: ProfessionalInfo;
  emergencyContacts: EmergencyContact[];
  documents: UserDocument[];
  settings: ProfileSettings;
}

export interface PasswordChangePayload {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

import React, { useState } from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { forgetPhotoUrl } from '../../../services/photoUrl';
import { employeeService } from '../../../services/employee.service';
import {
  User,
  Briefcase,
  PhoneCall,
  FileText,
  IndianRupee,
  Clock,
  Award,
  History,
  Mail,
  Phone,
  MapPin,
  Building2,
  Star,
  Edit3,
  Upload,
} from 'lucide-react';
import { Drawer } from '../../../components/ui/Drawer';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { EmploymentStatusBadge, ProbationBadge } from './EmploymentBadges';
import { EmploymentDetails } from './EmploymentDetails';
import { EmployeeProjects } from './EmployeeProjects';
import { Employee } from '../../../types/employee';
import { formatDate, formatCurrency } from '../../../lib/utils';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { EmployeeDocumentsPanel } from './EmployeeDocumentsPanel';
import { EmployeeAttendancePanel } from './EmployeeAttendancePanel';

interface EmployeeProfileDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  employee: Employee | null;
  onEdit?: (employee: Employee) => void;
  /** Called after a photograph upload so the caller can refetch the row. */
  onPhotoChanged?: () => void;
}

/** A recorded value, or an em dash — never "undefined" or an invented default. */
const dash = (value: unknown): string =>
  value === undefined || value === null || value === '' ? '—' : String(value);

export const EmployeeProfileDrawer: React.FC<EmployeeProfileDrawerProps> = ({
  isOpen,
  onClose,
  employee,
  onEdit,
  onPhotoChanged,
}) => {
  const [activeTab, setActiveTab] = useState<
    'personal' | 'professional' | 'emergency' | 'documents' | 'payroll' | 'attendance' | 'performance' | 'timeline'
  >('personal');

  const { addToast } = useToast();
  const { currentUser, hasPermission } = useAuth();

  if (!employee) return null;

  const canViewSalary =
    hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY) ||
    currentUser?.id === employee.id ||
    currentUser?.email === employee.email;

  const isOwnRecord = currentUser?.employeeId === employee.id || currentUser?.email === employee.email;
  // The API accepts a photograph for one's own record or with employees.edit.
  const canChangePhoto = isOwnRecord || hasPermission(PERMISSIONS.EMPLOYEES_EDIT);

  // Personnel documents are for HR; managers see the record without them.
  const canViewDocuments = hasPermission(PERMISSIONS.EMPLOYEES_VIEW_FULL);

  /*
   * Directory-level viewers receive an allow-listed record
   * (`accessLevel: 'directory'`): identity, role, department, contact and
   * manager only. Tabs for data that is not in the record are hidden rather
   * than rendered empty or with placeholder values.
   */
  const isDirectory = (employee as { accessLevel?: string }).accessLevel === 'directory';

  const allTabs = [
    { id: 'personal', label: 'Personal', icon: User },
    { id: 'professional', label: 'Professional', icon: Briefcase },
    ...(isDirectory
      ? []
      : ([
          { id: 'emergency', label: 'Emergency', icon: PhoneCall },
          ...(canViewDocuments ? [{ id: 'documents', label: 'Documents', icon: FileText }] : []),
          ...(canViewSalary ? [{ id: 'payroll', label: 'Payroll', icon: IndianRupee }] : []),
          { id: 'attendance', label: 'Attendance', icon: Clock },
          { id: 'performance', label: 'Performance', icon: Award },
          { id: 'timeline', label: 'Timeline', icon: History },
        ] as const)),
  ] as const;
  // A tab hidden for this record falls back to Personal.
  const visibleTab = allTabs.some((t) => t.id === activeTab) ? activeTab : 'personal';

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title="Employee Master Profile"
      description={`System Code: ${employee.employeeCode}`}
      width="2xl"
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-xs text-muted-foreground">
            Status: <EmploymentStatusBadge status={employee.status} />
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
            {onEdit && hasPermission(PERMISSIONS.EMPLOYEES_EDIT) && (
              <Button
                size="sm"
                onClick={() => {
                  onClose();
                  onEdit(employee);
                }}
                className="gap-1.5"
              >
                <Edit3 className="h-4 w-4" /> Edit Profile
              </Button>
            )}
          </div>
        </div>
      }
    >
      {/* Profile Top Banner Card */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-primary/10 via-card to-card border flex flex-col sm:flex-row items-center gap-4">
        <div className="relative group shrink-0">
          <Avatar employeeId={employee.id} hasPhoto={employee.hasPhoto} name={employee.fullName} size="xl" className="h-20 w-20 rounded-2xl border-2 border-primary/30 shadow-md transition-opacity group-hover:opacity-85" />
          {canChangePhoto && (
          <label className="absolute inset-0 bg-black/50 rounded-2xl flex flex-col items-center justify-center text-white opacity-0 group-hover:opacity-100 focus-within:opacity-100 cursor-pointer transition-opacity text-[10px] font-bold gap-0.5">
            <Upload className="h-4 w-4" />
            <span>Upload Photo</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              aria-label={`Upload a photograph for ${employee.fullName}`}
              className="sr-only"
              /*
               * This control USED TO read the file with `FileReader`, discard
               * the result, and raise a toast saying "Photo Uploaded
               * (Placeholder)". No request was made. It told the user their
               * photograph had been uploaded and then did nothing with it —
               * the same class of defect as the "Verify Signatures" action
               * removed in audit Phase 3.
               */
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  await employeeService.uploadPhoto(employee.id, file);
                  forgetPhotoUrl(employee.id);
                  addToast({
                    title: 'Photograph updated',
                    message: `${employee.fullName}'s photograph has been saved.`,
                    type: 'success',
                  });
                  onPhotoChanged?.();
                } catch (err) {
                  addToast({
                    title: 'Photograph not saved',
                    message: err instanceof Error ? err.message : 'The upload was refused.',
                    type: 'error',
                  });
                }
              }}
            />
          </label>
          )}
        </div>
        <div className="flex-1 text-center sm:text-left space-y-1">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <h3 className="text-xl font-black text-foreground">{employee.fullName}</h3>
            <EmploymentStatusBadge status={employee.status} />
            <ProbationBadge employee={employee} />
          </div>
          <p className="text-xs font-semibold text-primary">{employee.designation}</p>
          <p className="text-xs text-muted-foreground flex items-center justify-center sm:justify-start gap-3 flex-wrap">
            <span className="flex items-center gap-1">
              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
              {employee.departmentName}
            </span>
            {employee.location && (
              <>
                <span>&bull;</span>
                <span className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                  {employee.location}
                </span>
              </>
            )}
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 border-b overflow-x-auto pb-1 scrollbar-none">
        {allTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = visibleTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENT PANELS */}
      <div className="pt-2">
        {/* 1. PERSONAL TAB */}
        {visibleTab === 'personal' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">First Name</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.firstName)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Last Name</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.lastName)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Email Address</span>
                <span className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-primary" /> {dash(employee.email)}
                </span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Phone Number</span>
                <span className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> {dash(employee.phone)}
                </span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Date of Birth</span>
                <span className="text-xs font-extrabold text-foreground">{employee.dateOfBirth ? formatDate(employee.dateOfBirth) : '—'}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Gender</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.gender)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Marital Status</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.maritalStatus)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Blood Group</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.bloodGroup)}</span>
              </div>
            </div>

            {employee.address && (
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Residential Address</span>
                <span className="text-xs text-foreground font-semibold">{employee.address}</span>
              </div>
            )}

            {employee.notes && (
              <div className="p-3 rounded-xl border bg-muted/30 space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">HR Notes</span>
                <p className="text-xs text-muted-foreground italic">{employee.notes}</p>
              </div>
            )}
          </div>
        )}

        {/* 2. PROFESSIONAL TAB */}
        {visibleTab === 'professional' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Employee Code</span>
                <span className="text-xs font-mono font-bold text-primary">{dash(employee.employeeCode)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Designation / Title</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.designation)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Department</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.departmentName)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Employment Type</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.employmentType)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Date Joined</span>
                <span className="text-xs font-extrabold text-foreground">{employee.joinDate ? formatDate(employee.joinDate) : '—'}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Work Location</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.location)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Reporting Manager</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.managerName)}</span>
              </div>
              <div className="p-3 rounded-xl border bg-card space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Shift Hours</span>
                <span className="text-xs font-extrabold text-foreground">{dash(employee.workShift)}</span>
              </div>
            </div>

            <EmploymentDetails employee={employee} />

            <EmployeeProjects employee={employee} />

            {(employee.skills?.length ?? 0) > 0 && (
            <div className="p-3 rounded-xl border bg-card space-y-2">
              <span className="text-[10px] uppercase font-bold text-muted-foreground block">Skills & Tech Stack</span>
              <div className="flex flex-wrap gap-1.5">
                {employee.skills?.map((s, i) => (
                  <Badge key={i} variant="secondary" className="text-[11px] font-semibold">
                    {s}
                  </Badge>
                ))}
              </div>
            </div>
            )}
          </div>
        )}

        {/* 3. EMERGENCY CONTACT TAB */}
        {visibleTab === 'emergency' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border bg-amber-500/5 border-amber-500/20 space-y-3">
              <div className="flex items-center gap-2">
                <PhoneCall className="h-5 w-5 text-amber-500" />
                <h4 className="font-extrabold text-sm text-foreground">Primary Emergency Contact</h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Contact Name</span>
                  <span className="font-extrabold text-foreground">{employee.emergencyContact?.name || 'Not Specified'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Relationship</span>
                  <span className="font-extrabold text-foreground">{dash(employee.emergencyContact?.relationship)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Primary Phone</span>
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{dash(employee.emergencyContact?.phone)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase font-bold">Alternate Phone</span>
                  <span className="font-mono font-bold text-muted-foreground">{dash(employee.emergencyContact?.alternatePhone)}</span>
                </div>
              </div>

              <div className="pt-2 border-t border-amber-500/20 text-xs">
                <span className="text-muted-foreground block text-[10px] uppercase font-bold">Emergency Address</span>
                <span className="text-foreground font-semibold">{dash(employee.emergencyContact?.address)}</span>
              </div>
            </div>
          </div>
        )}

        {/* 4. DOCUMENTS TAB — HR only (employees.view_full); changes need employees.edit. */}
        {visibleTab === 'documents' && (
          <EmployeeDocumentsPanel
            employeeId={employee.id}
            employeeName={employee.fullName || `${employee.firstName} ${employee.lastName}`}
            canEdit={hasPermission(PERMISSIONS.EMPLOYEES_EDIT)}
          />
        )}

        {/* 5. PAYROLL TAB */}
        {visibleTab === 'payroll' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border bg-emerald-500/5 border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Annual Base Salary</span>
                <span className="text-2xl font-black text-foreground font-mono">{employee.baseSalary == null ? '—' : formatCurrency(employee.baseSalary)}</span>
                <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold block mt-0.5">Pay Frequency: {dash(employee.payFrequency)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 border rounded-xl bg-card space-y-1">
                <span className="text-muted-foreground block text-[10px] uppercase font-bold">Bank Name</span>
                <span className="font-extrabold text-foreground">{employee.bankName || 'Not provided'}</span>
              </div>
              <div className="p-3 border rounded-xl bg-card space-y-1">
                <span className="text-muted-foreground block text-[10px] uppercase font-bold">Account Number</span>
                <span className="font-mono font-bold text-foreground">{employee.accountNumber || 'Not provided'}</span>
              </div>
              <div className="p-3 border rounded-xl bg-card space-y-1">
                <span className="text-muted-foreground block text-[10px] uppercase font-bold">IFSC Code</span>
                <span className="font-mono font-bold text-foreground">{employee.ifsc || 'Not provided'}</span>
              </div>
              <div className="p-3 border rounded-xl bg-card space-y-1">
                <span className="text-muted-foreground block text-[10px] uppercase font-bold">PAN</span>
                <span className="font-extrabold text-foreground">{employee.pan || 'Not provided'}</span>
              </div>
            </div>
          </div>
        )}

        {/* 6. ATTENDANCE TAB — the last 30 days, as the API scopes them to the viewer. */}
        {visibleTab === 'attendance' && <EmployeeAttendancePanel employeeId={employee.id} />}

        {/* 7. PERFORMANCE TAB */}
        {visibleTab === 'performance' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border bg-primary/5 border-primary/20 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Latest Appraisal Score</span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
                    <span className="text-xl font-black text-foreground">{employee.performanceScore ? `${employee.performanceScore} / 5` : 'Not rated'}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Goal progress</span>
                  <span className="text-xl font-black text-emerald-600 dark:text-emerald-400 font-mono">{employee.okrProgress == null ? '—' : `${employee.okrProgress}%`}</span>
                </div>
              </div>

              <div className="p-3 bg-card rounded-lg border italic text-xs text-muted-foreground">
                {employee.managerFeedback ? `"${employee.managerFeedback}"` : 'No manager feedback recorded.'}
              </div>
            </div>

            {(employee.keyStrengths?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <span className="text-[10px] uppercase font-bold text-muted-foreground block">Key Strengths</span>
              <div className="flex flex-wrap gap-1.5">
                {employee.keyStrengths?.map((str, i) => (
                  <Badge key={i} variant="outline" className="text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    {str}
                  </Badge>
                ))}
              </div>
            </div>
            )}
          </div>
        )}

        {/* 8. TIMELINE TAB */}
        {visibleTab === 'timeline' && (
          <div className="space-y-3">
            <h4 className="font-extrabold text-xs uppercase text-muted-foreground">Career & Activity Audit History</h4>
            {(employee.timeline?.length ?? 0) === 0 && (
              <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">No career events recorded yet.</p>
            )}
            <div className="relative pl-6 border-l-2 border-primary/30 space-y-4">
              {employee.timeline?.map((evt) => (
                <div key={evt.id} className="relative">
                  <span className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-primary ring-4 ring-background" />
                  <div className="p-3 rounded-xl border bg-card space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="font-extrabold text-xs text-foreground">{evt.title}</h5>
                      <span className="text-[10px] font-mono text-muted-foreground shrink-0">{formatDate(evt.date)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{evt.description}</p>
                    <span className="text-[10px] text-primary font-semibold block pt-1">Logged by: {evt.author}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
};

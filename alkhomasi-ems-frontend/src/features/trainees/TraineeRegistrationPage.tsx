import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { traineeService } from '../../services/trainee.service';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { UserPlus, Mail } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';

import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../context/ToastContext';
import { formatDate } from '../../lib/utils';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import {
  Form,
  FormInput,
  FormSelect,
  FormSubmitButton,
} from '../../components/ui/form';
import { DataLoadError } from '../../components/common/StateView';
import { ConvertTraineeDialog } from './ConvertTraineeDialog';

/**
 * Mirrors the server's rules (utils/indianIdentifiers.js): normalise the
 * digits FIRST, then validate. Punctuation carries no meaning in a phone
 * number, and only the last four digits of an Aadhaar are ever stored.
 */
const NORMALISED_INDIAN_MOBILE = /^[6-9][0-9]{9}$/;

function normaliseIndianPhone(input: string): string {
  const digits = String(input ?? '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.length === 13 && digits.startsWith('091')) return digits.slice(3);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

const traineeRegistrationSchema = z.object({
  fullName: z.string().min(2, 'Full legal name must be at least 2 characters'),
  email: z.string().email('Valid email address is required'),
  phone: z
    .string()
    .min(1, 'Mobile number is required')
    .refine(
      (v) => NORMALISED_INDIAN_MOBILE.test(normaliseIndianPhone(v)),
      'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9'
    ),
  aadhaar: z
    .string()
    .min(1, 'Aadhaar number is required')
    .refine(
      (v) => /^\d{12}$/.test(v.replace(/[\s-]/g, '')),
      'Enter the 12-digit Aadhaar number'
    ),
  // A batch id, or blank for "no batch yet".
  batch: z.string(),
  track: z.string().min(1, 'Specialization track is required'),
  qualification: z.string().min(2, 'Qualification is required'),
});

type TraineeRegistrationFormData = z.infer<typeof traineeRegistrationSchema>;

export const TraineeRegistrationPage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: rawTrainees = [], isError: traineesFailed, refetch: refetchTrainees } = useQuery({
    queryKey: queryKeys.trainees.list(),
    queryFn: () => traineeService.getTrainees(),
  });

  const trainees = rawTrainees.map((t) => ({
    id: t.id,
    fullName: t.fullName,
    email: t.email,
    // Was `|| 'Q3 2026 Full Stack Cohort'` — a cohort the trainee may not be in.
    batch: t.batchName || '—',
    track: t.track,
    registrationDate: t.registrationDate,
    status: t.converted ? 'Converted' : t.status === 'Active' ? 'In Training' : t.status,
    converted: t.converted,
    // Was `|| 'B.S. Computer Science'` — a degree nobody recorded.
    qualification: t.qualification || '—',
  }));

  const { hasPermission } = useAuth();
  const canRegister = hasPermission(PERMISSIONS.EMPLOYEES_CREATE);
  const [converting, setConverting] = useState<{ id: string; fullName: string } | null>(null);

  // The real batches; the form used to offer three invented cohorts and send none of them.
  const { data: batches = [] } = useQuery({
    queryKey: queryKeys.trainees.batches(),
    queryFn: () => traineeService.getBatches(),
  });

  const createMutation = useMutation({
    mutationFn: (data: TraineeRegistrationFormData) =>
      traineeService.createTrainee({
        fullName: data.fullName,
        email: data.email,
        phone: data.phone,
        // Full twelve digits, for format validation only. The server stores the
        // last four and discards the rest.
        aadhaar: data.aadhaar,
        batchId: data.batch || undefined,
        track: data.track,
        qualification: data.qualification,
      }),
    onSuccess: (newTrainee) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.trainees.all });
      toast.success('Registration Complete', `Enrolled ${newTrainee.fullName}`);
      setIsDialogOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast.error('Trainee not registered', err.message || 'The server refused the registration.'),
  });

  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const form = useForm<TraineeRegistrationFormData>({
    resolver: zodResolver(traineeRegistrationSchema),
    defaultValues: {
      fullName: '',
      email: '',
      // Blank: a cohort, track and degree are chosen, never pre-filled.
      batch: '',
      track: '',
      qualification: '',
    },
  });

  const handleRegister = (data: TraineeRegistrationFormData) => {
    createMutation.mutate(data);
  };

  /*
   * The row type is STATED, not inferred.
   *
   * `EnterpriseDataTableProps<T>` declares `accessorKey?: keyof T | string`, so
   * when `columns` is an inline literal TypeScript infers T from the accessor
   * keys as an intersection of `{ <key>: any }` — and every field a `cell`
   * renderer reads but no column declares then reads as missing. Thirty-one of
   * the offline typecheck's errors were that, across six files.
   *
   * `(typeof trainees)[number]` pins T to the row the table is actually given, which
   * is the whole point: the compiler now checks that each cell renderer reads a
   * field the row has. Same annotation as ReportAuditLogTab and
   * TraineeBatchesPage; no change to the component.
   */
  type TableRow = (typeof trainees)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
          {
            id: 'fullName',
            header: 'Trainee Name',
            accessorKey: 'fullName',
            sortable: true,
            cell: ({ row }) => (
              <div>
                <div className="font-bold text-foreground">{row.fullName}</div>
                <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <Mail className="h-3 w-3" />
                  <span>{row.email}</span>
                </div>
              </div>
            ),
          },
          {
            id: 'track',
            header: 'Track / Specialty',
            accessorKey: 'track',
            sortable: true,
            cell: ({ value }) => <span className="font-semibold text-primary">{value}</span>,
          },
          {
            id: 'batch',
            header: 'Assigned Batch',
            accessorKey: 'batch',
            sortable: true,
            cell: ({ value }) => <span className="text-muted-foreground">{value}</span>,
          },
          {
            id: 'qualification',
            header: 'Qualification',
            accessorKey: 'qualification',
            sortable: true,
            cell: ({ value }) => <span className="text-muted-foreground">{value}</span>,
          },
          {
            id: 'registrationDate',
            header: 'Registration Date',
            accessorKey: 'registrationDate',
            sortable: true,
            cell: ({ value }) => <span className="text-muted-foreground">{formatDate(value)}</span>,
          },
          {
            id: 'status',
            header: 'Status',
            accessorKey: 'status',
            sortable: true,
            cell: ({ value }) => (
              <Badge
                variant={
                  value === 'In Training'
                    ? 'default'
                    : value === 'Graduated'
                    ? 'secondary'
                    : 'outline'
                }
              >
                {value}
              </Badge>
            ),
          },
          {
            id: 'actions',
            header: 'Action',
            sortable: false,
            cell: ({ row }) => (
              <div className="text-right">
                {row.converted ? (
                  <span className="text-[11px] text-muted-foreground">Onboarded as employee</span>
                ) : canRegister ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() => setConverting({ id: row.id, fullName: row.fullName })}
                    aria-label={`Convert ${row.fullName} to an employee`}
                  >
                    Convert to employee
                  </Button>
                ) : (
                  <span className="text-[11px] text-muted-foreground">—</span>
                )}
              </div>
            ),
          },
        ];

  return (
    <div className="space-y-6">
      <DataLoadError show={traineesFailed} what="Trainee registrations" onRetry={() => { void refetchTrainees(); }} />
      <Breadcrumbs
        items={[
          { label: 'Trainees', href: '/trainees/registration' },
          { label: 'Registration & Onboarding' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <UserPlus className="h-6 w-6 text-primary" />
            Trainee Onboarding & Registration
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Register new trainees, allocate cohort tracks, and manage training onboarding pipelines.
          </p>
        </div>
        {/*
          * GATED ON WHAT THE API ACTUALLY REQUIRES.
          *
          * `POST /trainees` needs `employees.create`. The page, the nav entry
          * and the route are all gated on `employees.view`, which seven of
          * eight roles hold — and nothing gated the submit. So Department
          * Manager, Payroll Manager, Team Lead and a plain Employee could open
          * this dialog, fill in a trainee, press Register and receive a 403.
          *
          * Read access is unchanged: GET /trainees also accepts
          * `employees.view`, so those roles keep the page.
          */}
        {canRegister && (
          <Button onClick={() => setIsDialogOpen(true)} className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" />
            <span>Register Trainee</span>
          </Button>
        )}
      </div>

      <EnterpriseDataTable
        data={trainees}
        columns={tableColumns}
        selectable
        exportFileName="trainees_registration"
        exportTitle="Trainee Onboarding & Registration Directory"
        searchPlaceholder="Search trainees by name, email or track..."
      />

      <Dialog isOpen={isDialogOpen} onClose={() => setIsDialogOpen(false)} title="Register New Trainee">
        <Form form={form} onSubmit={handleRegister} className="space-y-4 pt-2">
          <FormInput
            name="fullName"
            label="Full Legal Name"
            placeholder="e.g. Ananya Iyer"
            required
          />
          <FormInput
            name="email"
            label="Email Address"
            type="email"
            placeholder="ananya.iyer@college.ac.in"
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormSelect
              name="batch"
              label="Assigned Batch Cohort"
              options={[
                { value: '', label: batches.length ? 'No batch yet' : 'No batches created yet' },
                ...batches.map((b) => ({ value: b.id, label: b.batchName })),
              ]}
            />
            <FormSelect
              name="track"
              label="Specialization Track"
              options={[
                { value: '', label: 'Select a track…' },
                { value: 'Software Engineering', label: 'Software Engineering' },
                { value: 'Data Science & Machine Learning', label: 'Data Science & ML' },
                { value: 'DevOps & Infrastructure', label: 'DevOps & Infrastructure' },
                { value: 'UI/UX Product Design', label: 'UI/UX Product Design' },
              ]}
              required
            />
          </div>

          <FormInput
            name="qualification"
            label="Highest Degree / Qualification"
            placeholder="e.g. B.E. Computer Science"
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormInput
              name="phone"
              label="Mobile Number"
              placeholder="98765 43210"
              required
            />
            <FormInput
              name="aadhaar"
              label="Aadhaar Number"
              placeholder="1234 5678 9012"
              required
            />
          </div>

          {/*
            Told at the point of collection, not buried in a policy page. The
            server validates all twelve digits and then discards them — only the
            last four are ever written to the database, and no Aadhaar image is
            accepted or stored.
          */}
          <p className="text-[11px] text-muted-foreground bg-muted/40 border rounded-xl p-2.5 leading-relaxed">
            <strong className="text-foreground">Aadhaar handling:</strong> the full number is used
            only to verify the format. Only the <strong>last 4 digits</strong> are stored against
            the trainee record — the full number is not retained, and Aadhaar documents are not
            uploaded or held.
          </p>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>
              Cancel
            </Button>
            <FormSubmitButton>Complete Registration</FormSubmitButton>
          </div>
        </Form>
      </Dialog>

      <ConvertTraineeDialog trainee={converting} onClose={() => setConverting(null)} />
    </div>
  );
};


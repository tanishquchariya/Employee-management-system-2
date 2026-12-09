import { apiClient } from './api/client';

export interface Trainee {
  id: string;
  traineeId: string;
  fullName: string;
  email: string;
  phone: string;
  /** Specialisation track. Its own field now — it used to alias `qualification`. */
  track: string;
  qualification: string;
  /** Last four digits only. The full Aadhaar is never returned or stored. */
  aadhaarLast4: string;
  batchName: string;
  mentorName: string;
  registrationDate: string;
  status: 'Active' | 'Graduated' | 'On Hold' | 'Dropped';
  /** Already onboarded as an employee (stored status Absorbed). */
  converted: boolean;
  hasPhoto?: boolean;
}

/** What POST /trainees/:id/convert needs; nothing is defaulted. */
export interface ConvertTraineeInput {
  designation: string;
  departmentId: string;
  employmentType: 'Full-Time' | 'Part-Time' | 'Contract' | 'Intern';
  baseSalary: number;
  joinDate: string;
  pan: string;
  ifsc: string;
  lastName?: string;
}

export interface TraineeBatch {
  id: string;
  batchCode: string;
  batchName: string;
  /** The batch's department name, as returned by the API (`departmentName`). */
  track: string;
  /** The batch's department id — what `POST /trainees/batches` accepts. */
  departmentId: string;
  startDate: string;
  endDate: string;
  traineeCount: number;
  mentorName: string;
  status: 'Active' | 'Upcoming' | 'Completed';
  capacity: number;
}

/** A trainee as the API sends it. Only the fields read below are listed. */
interface RawTrainee {
  id: string;
  fullName?: string;
  email?: string;
  phone?: string;
  track?: string;
  qualification?: string;
  aadhaarLast4?: string;
  batchName?: string;
  mentorName?: string;
  joinDate?: string;
  /** Registered | In Training | Completed | Absorbed | Dropped */
  status?: string;
  /** The employee record a converted trainee became, when populated. */
  convertedEmployee?: unknown;
  hasPhoto?: boolean;
}

/** A batch as the API sends it. */
interface RawBatch {
  id: string;
  code?: string;
  name?: string;
  departmentName?: string;
  departmentId?: string | null;
  startDate?: string;
  endDate?: string;
  enrolledCount?: number;
  mentorName?: string;
  /** Upcoming | Ongoing | Completed | Cancelled */
  status?: string;
  capacity?: number;
}

/** Maps the backend's trainee shape onto the view model the UI already renders. */
function toTrainee(raw: RawTrainee): Trainee {
  const statusMap: Record<string, Trainee['status']> = {
    Registered: 'Active',
    'In Training': 'Active',
    Completed: 'Graduated',
    Absorbed: 'Graduated',
    Dropped: 'Dropped',
  };

  return {
    id: raw.id,
    traineeId: raw.id?.slice(-6)?.toUpperCase() ?? '',
    fullName: raw.fullName ?? '',
    email: raw.email ?? '',
    phone: raw.phone ?? '',
    /*
     * Each field reads its own field. `track` was mapped from
     * `raw.qualification`, and the write path sent `qualification: data.track`
     * — so the form's two separate inputs shared one storage slot and the
     * qualification the user typed was silently discarded.
     */
    track: raw.track ?? '',
    qualification: raw.qualification ?? '',
    aadhaarLast4: raw.aadhaarLast4 ?? '',
    batchName: raw.batchName ?? '',
    mentorName: raw.mentorName ?? '',
    registrationDate: raw.joinDate ?? '',
    status: statusMap[raw.status ?? ''] ?? 'On Hold',
    converted: raw.status === 'Absorbed' || Boolean(raw.convertedEmployee),
    /*
     * `progressPercentage` has been REMOVED. It was
     * `status === 'Completed' ? 100 : 50` — a fabricated 50% shown for every
     * trainee in training, with nothing behind it. There is no progress data in
     * this system to report.
     */
    hasPhoto: Boolean(raw.hasPhoto),
  };
}

function toBatch(raw: RawBatch): TraineeBatch {
  const statusMap: Record<string, TraineeBatch['status']> = {
    Upcoming: 'Upcoming',
    Ongoing: 'Active',
    Completed: 'Completed',
    Cancelled: 'Completed',
  };

  return {
    id: raw.id,
    batchCode: raw.code ?? '',
    batchName: raw.name ?? '',
    track: raw.departmentName ?? '',
    departmentId: raw.departmentId ?? '',
    startDate: raw.startDate ?? '',
    endDate: raw.endDate ?? '',
    traineeCount: raw.enrolledCount ?? 0,
    mentorName: raw.mentorName ?? '',
    status: statusMap[raw.status ?? ''] ?? 'Upcoming',
    capacity: raw.capacity ?? 0,
  };
}

export const traineeService = {
  async getTrainees(): Promise<Trainee[]> {
    const res = await apiClient.get<RawTrainee[]>('/trainees', { params: { limit: 200 } });
    return (res.data || []).map(toTrainee);
  },

  async createTrainee(
    data: Partial<Trainee> & { aadhaar?: string; batchId?: string }
  ): Promise<Trainee> {
    /*
     * `aadhaar` carries the full twelve digits for validation only. The server
     * checks the format, keeps the last four as `aadhaarLast4`, and discards
     * the rest — it is never stored and never returned.
     */
    const res = await apiClient.post<RawTrainee>('/trainees', {
      fullName: data.fullName,
      email: data.email,
      phone: data.phone,
      aadhaar: data.aadhaar,
      // The batch is sent by id; a name was sent before and the API ignored it.
      batchId: data.batchId || null,
      qualification: data.qualification,
      track: data.track,
      mentorName: data.mentorName,
    });
    return toTrainee(res.data);
  },

  async convertTrainee(id: string, input: ConvertTraineeInput): Promise<{ employeeCode: string }> {
    const res = await apiClient.post<{ employee: { employeeCode: string } }>(`/trainees/${id}/convert`, input);
    return { employeeCode: (res.data as { employee: { employeeCode: string } }).employee?.employeeCode ?? '' };
  },

  async updateTrainee(
    id: string,
    data: Partial<Trainee> & { aadhaar?: string }
  ): Promise<Trainee> {
    // Same field-per-field mapping as create; `qualification: data.track` here
    // overwrote the qualification on every edit.
    const res = await apiClient.patch<RawTrainee>(`/trainees/${id}`, {
      fullName: data.fullName,
      phone: data.phone,
      aadhaar: data.aadhaar,
      qualification: data.qualification,
      track: data.track,
      mentorName: data.mentorName,
    });
    return toTrainee(res.data);
  },

  async deleteTrainee(id: string): Promise<boolean> {
    await apiClient.delete(`/trainees/${id}`);
    return true;
  },

  async getBatches(): Promise<TraineeBatch[]> {
    const res = await apiClient.get<RawBatch[]>('/trainees/batches');
    return (res.data || []).map(toBatch);
  },

  async createBatch(data: Partial<TraineeBatch>): Promise<TraineeBatch> {
    const res = await apiClient.post<RawBatch>('/trainees/batches', {
      name: data.batchName,
      code: data.batchCode,
      startDate: data.startDate,
      endDate: data.endDate,
      mentorName: data.mentorName,
      capacity: data.capacity,
      /*
       * The batches page collected a required "Program Specialty" and this
       * body never carried it, so it was dropped on every create. The batch
       * model's only classification is `department`, which the API accepts
       * here as `departmentId`.
       */
      departmentId: data.departmentId || null,
    });
    return toBatch(res.data);
  },

  /*
   * `DELETE /trainees/batches/:id` has existed on the API since the trainee
   * module shipped and nothing called it, which is why the batches page's bulk
   * "Delete Selected" was a toast over a cache invalidation.
   */
  async deleteBatch(id: string): Promise<void> {
    await apiClient.delete(`/trainees/batches/${id}`);
  },
};

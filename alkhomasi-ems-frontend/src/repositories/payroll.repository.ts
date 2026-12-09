import {
  PayrollRecord,
  SalaryStructure,
  SalaryHistoryRecord,
  BonusDeductionRecord,
} from '../domain/payroll.domain';
import type { PayrollExclusion, PayrollCycleExclusions } from '../types/payroll';
import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';

export interface PayrollCycleResult {
  cycle: string;
  cycleLabel?: string;
  generatedCount: number;
  skipped: unknown[];
  /** Every employee the run did not pay, with the reason. */
  excluded?: PayrollExclusion[];
  warnings?: PayrollExclusion[];
}

export interface PayrollProcessResult {
  cycle: string;
  cycleLabel?: string;
  processedCount: number;
  status: string;
  excluded?: PayrollExclusion[];
}

export class PayrollRepository {
  async findAllRecords(params: Record<string, string | number | undefined> = {}): Promise<PayrollRecord[]> {
    return fetchAllPages<PayrollRecord>('/payroll', params);
  }

  async findRecordById(id: string): Promise<PayrollRecord | null> {
    try {
      const res = await apiClient.get<PayrollRecord>(`/payroll/${id}`);
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Only the status is client-changeable, and only while the payslip is
   * unlocked. Money that has already been disbursed is frozen server-side.
   */
  /** Recomputes an unlocked payslip on the server (refused while statutory sign-off is pending). */
  async recalculate(id: string): Promise<PayrollRecord> {
    const res = await apiClient.post<PayrollRecord>(`/payroll/${id}/recalculate`);
    return res.data;
  }

  async updateRecord(id: string, data: Partial<PayrollRecord>): Promise<PayrollRecord> {
    const res = await apiClient.patch<PayrollRecord>(`/payroll/${id}/status`, {
      status: (data as { status?: string }).status,
      notes: (data as { notes?: string }).notes,
    });
    return res.data;
  }

  /**
   * Generates payslips for a cycle. `cycle` is a YYYY-MM key.
   *
   * The repository method existed and worked all along — the service above it
   * never called it, returning a fabricated count instead.
   */
  async generateCycle(cycle: string, force = false): Promise<PayrollCycleResult> {
    const res = await apiClient.post<PayrollCycleResult>('/payroll/generate', { cycle, force });
    return res.data;
  }

  async processCycle(cycle: string, status = 'Paid'): Promise<PayrollProcessResult> {
    const res = await apiClient.post<PayrollProcessResult>('/payroll/process', { cycle, status });
    return res.data;
  }

  async getCycleExclusions(cycle: string): Promise<PayrollCycleExclusions> {
    const res = await apiClient.get<PayrollCycleExclusions>(`/payroll/runs/${cycle}/exclusions`);
    return res.data;
  }

  /** Every structure (all pages: one page capped the list at 200 employees). */
  async getSalaryStructures(): Promise<SalaryStructure[]> {
    return fetchAllPages<SalaryStructure>('/payroll/salary-structures');
  }

  /** The configured basic-of-CTC percentage the structure form previews; null when unset. */
  async getStructurePolicy(): Promise<{ basicPercentOfCTC: number | null }> {
    const res = await apiClient.get<{ basicPercentOfCTC: number | null }>('/payroll/structure-policy');
    return res.data;
  }

  async getSalaryStructureByEmployeeId(employeeId: string): Promise<SalaryStructure | null> {
    try {
      const res = await apiClient.get<SalaryStructure | null>(`/payroll/salary-structures/${employeeId}`);
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  async upsertSalaryStructure(structure: Partial<SalaryStructure>): Promise<SalaryStructure> {
    const res = await apiClient.post<SalaryStructure>('/payroll/salary-structures', structure);
    return res.data;
  }

  async getSalaryHistory(): Promise<SalaryHistoryRecord[]> {
    const res = await apiClient.get<SalaryHistoryRecord[]>('/payroll/salary-history');
    return (res.data as SalaryHistoryRecord[]) || [];
  }

  async getBonusDeductions(): Promise<BonusDeductionRecord[]> {
    const res = await apiClient.get<BonusDeductionRecord[]>('/payroll/adjustments');
    return (res.data as BonusDeductionRecord[]) || [];
  }

  async createBonusDeduction(record: Partial<BonusDeductionRecord>): Promise<BonusDeductionRecord> {
    const res = await apiClient.post<BonusDeductionRecord>('/payroll/adjustments', record);
    return res.data;
  }

  async decideBonusDeduction(id: string, decision: 'approve' | 'reject'): Promise<BonusDeductionRecord> {
    const res = await apiClient.patch<BonusDeductionRecord>(`/payroll/adjustments/${id}/${decision}`, {});
    return res.data;
  }

  async deleteBonusDeduction(id: string): Promise<boolean> {
    await apiClient.delete(`/payroll/adjustments/${id}`);
    return true;
  }

  async getAnalytics(): Promise<unknown> {
    const res = await apiClient.get<unknown>('/payroll/analytics');
    return res.data;
  }

  async getSummary(cycle?: string): Promise<unknown> {
    const res = await apiClient.get<unknown>('/payroll/summary', { params: cycle ? { cycle } : undefined });
    return res.data;
  }
}

export const payrollRepository = new PayrollRepository();

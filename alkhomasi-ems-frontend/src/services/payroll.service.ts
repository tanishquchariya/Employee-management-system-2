import { payrollRepository, PayrollRepository, type PayrollCycleResult, type PayrollProcessResult } from '../repositories/payroll.repository';
import type { PayrollCycleExclusions } from '../types/payroll';
import {
  PayrollRecord,
  SalaryStructure,
  SalaryHistoryRecord,
  BonusDeductionRecord,
  TaxBracketInfo,
  PayrollAnalytics,
  PayrollStatus,
} from '../domain/payroll.domain';
import { assertServicePermission, assertAnyServicePermission, PERMISSIONS } from '../config/permissions';
import { assertRequired } from './validation/assertRequired';

export class PayrollService {
  constructor(private payrollRepo: PayrollRepository = payrollRepository) {}

  /**
   * `cycleFilter` is a cycle KEY ('2026-08'), not a display label.
   *
   * This compared the filter against `payrollCycle`, which stores the label
   * ("August 2026"), so filtering by anything the API accepts matched nothing.
   * The key is now sent to the server, which filters on its own indexed
   * `cycleKey`, and the client-side compare uses the same field.
   */
  async getPayrollRecords(cycleFilter?: string): Promise<PayrollRecord[]> {
    assertAnyServicePermission([PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN], 'view payroll records');
    const useCycle = Boolean(cycleFilter) && cycleFilter !== 'All';
    const records = await this.payrollRepo.findAllRecords(
      useCycle ? { cycle: cycleFilter } : {}
    );
    if (useCycle) {
      return records.filter((r) => r.cycleKey === cycleFilter);
    }
    return records;
  }

  async getPayrollRecordById(id: string): Promise<PayrollRecord | null> {
    assertAnyServicePermission([PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN], 'view payslip details');
    return this.payrollRepo.findRecordById(id);
  }

  async getSalaryStructures(): Promise<SalaryStructure[]> {
    assertServicePermission(PERMISSIONS.PAYROLL_VIEW, 'view salary structures');
    return this.payrollRepo.getSalaryStructures();
  }

  async getSalaryStructureByEmployeeId(employeeId: string): Promise<SalaryStructure | null> {
    assertAnyServicePermission([PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN], 'view employee salary structure');
    return this.payrollRepo.getSalaryStructureByEmployeeId(employeeId);
  }

  /**
   * Creates or revises a salary structure.
   *
   * Every compensation figure previously had a numeric fallback — an absent
   * `annualCTC` became 60000, `hra` became 1000, and so on down the package. A
   * partially-filled form therefore wrote a complete compensation record that
   * nobody had decided, into the document payroll is calculated from.
   *
   * Missing values are now refused. A salary defines what the record MEANS: a
   * structure with an invented CTC is not an incomplete record, it is a wrong
   * one, and it pays somebody the wrong amount.
   *
   * Values genuinely unchanged on an edit are inherited from the existing
   * structure, which is not invention — it is the current value.
   */
  async updateSalaryStructure(idOrStructure: string | SalaryStructure, updated?: Partial<SalaryStructure>): Promise<SalaryStructure> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'update salary structure');

    if (typeof idOrStructure !== 'string') {
      assertRequired(idOrStructure, ['employeeId', 'annualCTC'], 'salary structure');
      return this.payrollRepo.upsertSalaryStructure(idOrStructure);
    }

    const existing = await this.getSalaryStructureByEmployeeId(idOrStructure);

    const merged = {
      employeeId: idOrStructure,
      annualCTC: updated?.annualCTC ?? existing?.annualCTC,
      monthlyBaseSalary: updated?.monthlyBaseSalary ?? existing?.monthlyBaseSalary,
      hra: updated?.hra ?? existing?.hra,
      transportAllowance: updated?.transportAllowance ?? existing?.transportAllowance,
      medicalAllowance: updated?.medicalAllowance ?? existing?.medicalAllowance,
      specialAllowance: updated?.specialAllowance ?? existing?.specialAllowance,
      // null is a deliberate "not recorded", so only an absent key inherits.
      dearnessAllowance: updated && 'dearnessAllowance' in updated ? updated.dearnessAllowance : existing?.dearnessAllowance,
      // No PF rate or tax rate: PF and TDS follow the statutory rules (the API does not accept either).
      healthInsuranceMonthly: updated?.healthInsuranceMonthly ?? existing?.healthInsuranceMonthly,
      effectiveDate: updated?.effectiveDate ?? existing?.effectiveDate,
      // Required by the server when the CTC changes; recorded in the salary history.
      reason: updated?.reason,
    } as Partial<SalaryStructure>;

    // Identity fields (employeeName, employeeCode, designation, departmentName)
    // are resolved by the server from the employee record. They were being
    // filled here with 'Employee', 'EMP-000', 'Staff' and 'General', which
    // described nobody.
    // Basic is derived by the server from the configured policy, so only the CTC is required here.
    assertRequired(merged, ['annualCTC'], 'salary structure');

    return this.payrollRepo.upsertSalaryStructure(merged as SalaryStructure);
  }

  async getStructurePolicy(): Promise<{ basicPercentOfCTC: number | null }> {
    assertServicePermission(PERMISSIONS.PAYROLL_VIEW, 'view the salary structure policy');
    return this.payrollRepo.getStructurePolicy();
  }

  async getSalaryHistory(): Promise<SalaryHistoryRecord[]> {
    return this.payrollRepo.getSalaryHistory();
  }

  async getBonusDeductions(cycleFilter?: string): Promise<BonusDeductionRecord[]> {
    const records = await this.payrollRepo.getBonusDeductions();
    if (cycleFilter && cycleFilter !== 'All') {
      return records.filter((r) => r.payrollCycle === cycleFilter);
    }
    return records;
  }

  /**
   * Records a bonus or deduction against a payroll cycle.
   *
   * `amount`, `category`, `payrollCycle` and `reason` all had fallbacks. The
   * cycle default was the literal 'August 2026' — a fixed past cycle — so an
   * adjustment submitted without one was filed against a month that may already
   * have been paid, where it would either never be applied or land on a closed
   * period.
   *
   * `type` keeps its default: a bonus is the ordinary case and the form offers
   * an explicit choice, so it is a rule rather than a guess about this record.
   */
  async addBonusDeduction(data: Partial<BonusDeductionRecord>): Promise<BonusDeductionRecord> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'add bonus or deduction');

    assertRequired(data, ['employeeId', 'category', 'amount', 'payrollCycle'], 'bonus or deduction');

    const record = {
      employeeId: data.employeeId,
      type: data.type || 'Bonus',
      category: data.category,
      amount: data.amount,
      payrollCycle: data.payrollCycle,
      // Descriptive, not defining: an absent reason is honestly blank.
      reason: data.reason ?? '',
    } as Partial<BonusDeductionRecord>;

    return this.payrollRepo.createBonusDeduction(record as BonusDeductionRecord);
  }

  /**
   * Approves or rejects a Pending adjustment. The server also requires that the
   * decider is not the person who created it.
   */
  async decideBonusDeduction(id: string, decision: 'approve' | 'reject'): Promise<BonusDeductionRecord> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, `${decision} bonus or deduction`);
    return this.payrollRepo.decideBonusDeduction(id, decision);
  }

  async deleteBonusDeduction(id: string): Promise<{ success: boolean }> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'delete bonus or deduction');
    const deleted = await this.payrollRepo.deleteBonusDeduction(id);
    return { success: deleted };
  }

  /**
   * Tax bands are configured in system settings and the headcount per band is
   * computed server-side. Both were previously invented in the browser.
   */
  async getTaxBrackets(): Promise<TaxBracketInfo[]> {
    const analytics = await this.payrollRepo.getAnalytics();
    return ((analytics as { taxBrackets?: TaxBracketInfo[] })?.taxBrackets ?? []) as TaxBracketInfo[];
  }

  /**
   * Every figure is aggregated from payroll records by the server. Returning
   * empty arrays when there is no data is deliberate: the charts should render
   * their empty state rather than a plausible-looking invention.
   */
  async getPayrollAnalytics(): Promise<PayrollAnalytics> {
    const analytics = (await this.payrollRepo.getAnalytics()) as Partial<PayrollAnalytics> | null;
    return {
      monthlyExpenses: analytics?.monthlyExpenses ?? [],
      departmentBreakdown: analytics?.departmentBreakdown ?? [],
      componentDistribution: analytics?.componentDistribution ?? [],
    };
  }

  /**
   * Generates payslips for a cycle.
   *
   * This was a stub: it checked the permission, made no request, and returned
   * `{ success: true, generatedCount: 12 }` — a fabricated count for work that
   * never happened. The "Run Payroll Cycle" button therefore reported success
   * while producing nothing, which on a payroll screen is the worst possible
   * place for a silent no-op.
   *
   * `cycle` is a cycle key (YYYY-MM). The button previously passed the display
   * label "September 2026", which the endpoint would reject.
   */
  async generatePayrollCycle(cycle: string): Promise<PayrollCycleResult> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'generate payroll cycle');
    return this.payrollRepo.generateCycle(cycle);
  }

  /**
   * `cycle` is a cycle KEY ('2026-08'). Goes through the server's cycle
   * process, so the statutory gate and the exclusion list apply.
   */
  async approveBatchPayroll(cycle: string): Promise<PayrollProcessResult> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'approve batch payroll');
    if (!/^\d{4}-\d{2}$/.test(cycle)) {
      throw new Error('Choose a single payroll cycle to disburse; "All Cycles" cannot be processed as one batch.');
    }
    return this.payrollRepo.processCycle(cycle, 'Paid');
  }

  /** Who the latest runs for a cycle left unpaid, and why. */
  async getCycleExclusions(cycle: string): Promise<PayrollCycleExclusions> {
    assertServicePermission(PERMISSIONS.PAYROLL_VIEW, 'view payroll exclusions');
    return this.payrollRepo.getCycleExclusions(cycle);
  }

  async updatePayrollStatus(id: string, status: PayrollStatus): Promise<PayrollRecord | null> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'update payroll status');
    return this.payrollRepo.updateRecord(id, { status });
  }

  async recalculatePayrollRecord(id: string): Promise<PayrollRecord | null> {
    assertServicePermission(PERMISSIONS.PAYROLL_MANAGE, 'recalculate payroll record');
    return this.payrollRepo.recalculate(id);
  }
}

export const payrollService = new PayrollService();

import { fnfRepository, FnfRepository, type FnfLineInput } from '../repositories/fnf.repository';
import { assertServicePermission, PERMISSIONS } from '../config/permissions';
import type { FnfSettlement, FnfSummary, FnfEligibleEmployee, FnfConfigStatus, FnfListFilters } from '../types/fnf';

/** Full & Final settlement. The server enforces every rule; these guards only fail fast. */
export class FnfService {
  constructor(private repo: FnfRepository = fnfRepository) {}

  list(filters?: FnfListFilters): Promise<FnfSettlement[]> {
    assertServicePermission(PERMISSIONS.FNF_VIEW, 'view Full & Final settlements');
    return this.repo.list(filters);
  }

  get(id: string): Promise<FnfSettlement> {
    assertServicePermission(PERMISSIONS.FNF_VIEW, 'view a Full & Final settlement');
    return this.repo.get(id);
  }

  summary(): Promise<FnfSummary> {
    assertServicePermission(PERMISSIONS.FNF_VIEW, 'view Full & Final counts');
    return this.repo.summary();
  }

  eligible(): Promise<FnfEligibleEmployee[]> {
    assertServicePermission(PERMISSIONS.FNF_VIEW, 'list leavers awaiting settlement');
    return this.repo.eligible();
  }

  configStatus(): Promise<FnfConfigStatus> {
    assertServicePermission(PERMISSIONS.FNF_VIEW, 'view Full & Final configuration');
    return this.repo.configStatus();
  }

  create(employeeId: string): Promise<FnfSettlement> {
    assertServicePermission(PERMISSIONS.FNF_PREPARE, 'create a Full & Final settlement');
    return this.repo.create(employeeId);
  }

  addLine(id: string, line: FnfLineInput): Promise<FnfSettlement> {
    assertServicePermission(PERMISSIONS.FNF_PREPARE, 'add a settlement line');
    return this.repo.addLine(id, line);
  }

  removeLine(id: string, lineId: string): Promise<FnfSettlement> {
    assertServicePermission(PERMISSIONS.FNF_PREPARE, 'remove a settlement line');
    return this.repo.removeLine(id, lineId);
  }

  recompute(id: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'recompute'); return this.repo.action(id, 'recompute'); }
  submit(id: string, note = '') { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'submit'); return this.repo.action(id, 'submit', { note }); }
  waiveNotice(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'waive notice recovery'); return this.repo.action(id, 'waive-notice', { reason }); }
  forfeitGratuity(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'forfeit gratuity'); return this.repo.action(id, 'forfeit-gratuity', { reason }); }
  revokeWaiver(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'revoke the notice waiver'); return this.repo.action(id, 'revoke-waiver', { reason }); }
  revokeForfeiture(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'revoke the gratuity forfeiture'); return this.repo.action(id, 'revoke-forfeiture', { reason }); }
  releaseHold(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'release the hold'); return this.repo.action(id, 'release-hold', { reason }); }
  cancel(id: string, reason: string) { assertServicePermission(PERMISSIONS.FNF_PREPARE, 'cancel'); return this.repo.action(id, 'cancel', { reason }); }
  approve(id: string, note = '') { assertServicePermission(PERMISSIONS.FNF_APPROVE, 'approve'); return this.repo.action(id, 'approve', { note }); }
  markPaid(id: string, paymentDate: string, paymentReference: string) {
    assertServicePermission(PERMISSIONS.FNF_APPROVE, 'mark paid');
    return this.repo.action(id, 'mark-paid', { paymentDate, paymentReference });
  }
  returnToDraft(id: string, reason: string) { return this.repo.action(id, 'return-to-draft', { reason }); }
}

export const fnfService = new FnfService();

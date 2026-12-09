import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';
import type {
  Client, ClientInput, ClientOption, Project, ProjectInput, ProjectFilters, ManagerOption, Assignment, AssignmentInput,
  EmployeeAssignment, MilestoneInput, ProjectHours, ProjectActivity, ProjectSummary, ProjectStatus, MilestoneStatus,
  TimesheetWeek, TimesheetWeekStatus, ApprovalRow, SaveTimesheetLine, TimesheetLineStatus,
} from '../types/projects';

export class ClientRepository {
  async list(filters: { status?: string; type?: string; search?: string } = {}): Promise<Client[]> {
    return fetchAllPages<Client>('/clients', { ...filters });
  }

  async options(): Promise<ClientOption[]> {
    return (await apiClient.get<ClientOption[]>('/clients/options')).data || [];
  }

  async create(input: ClientInput): Promise<Client> {
    return (await apiClient.post<Client>('/clients', input)).data;
  }

  async update(id: string, input: ClientInput): Promise<Client> {
    return (await apiClient.put<Client>(`/clients/${id}`, input)).data;
  }

  async setStatus(id: string, status: Client['status']): Promise<Client> {
    return (await apiClient.patch<Client>(`/clients/${id}/status`, { status })).data;
  }
}

export class ProjectRepository {
  async list(filters: ProjectFilters = {}): Promise<Project[]> {
    return fetchAllPages<Project>('/projects', { ...filters });
  }

  async get(id: string): Promise<Project> {
    return (await apiClient.get<Project>(`/projects/${id}`)).data;
  }

  async summary(): Promise<ProjectSummary> {
    return (await apiClient.get<ProjectSummary>('/projects/summary')).data;
  }

  async managerOptions(): Promise<ManagerOption[]> {
    return (await apiClient.get<ManagerOption[]>('/projects/manager-options')).data || [];
  }

  async forEmployee(employeeId: string): Promise<EmployeeAssignment[]> {
    return (await apiClient.get<EmployeeAssignment[]>(`/projects/by-employee/${employeeId}`)).data || [];
  }

  async create(input: ProjectInput): Promise<Project> {
    return (await apiClient.post<Project>('/projects', input)).data;
  }

  async update(id: string, input: ProjectInput): Promise<Project> {
    return (await apiClient.put<Project>(`/projects/${id}`, input)).data;
  }

  async changeStatus(id: string, status: ProjectStatus, reason: string): Promise<Project> {
    return (await apiClient.post<Project>(`/projects/${id}/status`, { status, reason })).data;
  }

  async assignments(id: string): Promise<Assignment[]> {
    return (await apiClient.get<Assignment[]>(`/projects/${id}/assignments`)).data || [];
  }

  async addAssignment(id: string, input: AssignmentInput): Promise<Assignment[]> {
    return (await apiClient.post<Assignment[]>(`/projects/${id}/assignments`, input)).data || [];
  }

  async updateAssignment(id: string, assignmentId: string, input: AssignmentInput): Promise<Assignment[]> {
    return (await apiClient.put<Assignment[]>(`/projects/${id}/assignments/${assignmentId}`, input)).data || [];
  }

  async removeAssignment(id: string, assignmentId: string): Promise<Assignment[]> {
    return (await apiClient.delete<Assignment[]>(`/projects/${id}/assignments/${assignmentId}`)).data || [];
  }

  async addMilestone(id: string, input: MilestoneInput): Promise<Project> {
    return (await apiClient.post<Project>(`/projects/${id}/milestones`, input)).data;
  }

  async updateMilestone(id: string, milestoneId: string, input: MilestoneInput): Promise<Project> {
    return (await apiClient.put<Project>(`/projects/${id}/milestones/${milestoneId}`, input)).data;
  }

  async setMilestoneStatus(id: string, milestoneId: string, status: MilestoneStatus, completedOn: string | null): Promise<Project> {
    return (await apiClient.post<Project>(`/projects/${id}/milestones/${milestoneId}/status`, { status, completedOn })).data;
  }

  async removeMilestone(id: string, milestoneId: string): Promise<Project> {
    return (await apiClient.delete<Project>(`/projects/${id}/milestones/${milestoneId}`)).data;
  }

  async hours(id: string): Promise<ProjectHours> {
    return (await apiClient.get<ProjectHours>(`/projects/${id}/hours`)).data;
  }

  async activity(id: string): Promise<ProjectActivity[]> {
    return (await apiClient.get<ProjectActivity[]>(`/projects/${id}/activity`)).data || [];
  }
}

export class TimesheetRepository {
  async week(weekStart: string): Promise<TimesheetWeek> {
    return (await apiClient.get<TimesheetWeek>('/timesheets/mine', { params: { weekStart } })).data;
  }

  async status(): Promise<TimesheetWeekStatus> {
    return (await apiClient.get<TimesheetWeekStatus>('/timesheets/mine/status')).data;
  }

  async save(weekStart: string, lines: SaveTimesheetLine[]): Promise<TimesheetWeek> {
    return (await apiClient.put<TimesheetWeek>(`/timesheets/mine/${weekStart}`, { lines })).data;
  }

  async submit(weekStart: string): Promise<TimesheetWeek> {
    return (await apiClient.post<TimesheetWeek>(`/timesheets/mine/${weekStart}/submit`, {})).data;
  }

  async approvals(filters: { status?: TimesheetLineStatus; projectId?: string } = {}): Promise<ApprovalRow[]> {
    const params: Record<string, string> = {};
    if (filters.status) params.status = filters.status;
    if (filters.projectId) params.projectId = filters.projectId;
    return (await apiClient.get<ApprovalRow[]>('/timesheets/approvals', { params })).data || [];
  }

  async decide(row: Pick<ApprovalRow, 'timesheetId' | 'lineId'>, action: 'approve' | 'reject' | 'reopen', text: string): Promise<unknown> {
    const body = action === 'reopen' ? { reason: text } : { comment: text };
    return (await apiClient.post(`/timesheets/${row.timesheetId}/lines/${row.lineId}/${action}`, body)).data;
  }
}

export const clientRepository = new ClientRepository();
export const projectRepository = new ProjectRepository();
export const timesheetRepository = new TimesheetRepository();

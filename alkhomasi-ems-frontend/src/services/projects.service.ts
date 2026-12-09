import {
  clientRepository, projectRepository, timesheetRepository,
  ClientRepository, ProjectRepository, TimesheetRepository,
} from '../repositories/projects.repository';
import { assertServicePermission, assertAnyServicePermission, PERMISSIONS } from '../config/permissions';
import type {
  ClientInput, ProjectInput, ProjectFilters, AssignmentInput, MilestoneInput, ProjectStatus, MilestoneStatus,
  SaveTimesheetLine, TimesheetLineStatus, ApprovalRow,
} from '../types/projects';

const VIEW_PROJECTS = [
  PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT,
  PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL,
];
const MANAGE_PROJECTS = [PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL];

/** Clients, projects and timesheets. The server enforces every rule and scope; these guards only fail fast. */
export class ProjectsService {
  constructor(
    private clients: ClientRepository = clientRepository,
    private projects: ProjectRepository = projectRepository,
    private timesheets: TimesheetRepository = timesheetRepository,
  ) {}

  listClients(filters?: { status?: string; type?: string; search?: string }) {
    assertAnyServicePermission([PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE], 'view clients');
    return this.clients.list(filters);
  }
  clientOptions() {
    assertAnyServicePermission([PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE, ...MANAGE_PROJECTS], 'choose a client');
    return this.clients.options();
  }
  createClient(input: ClientInput) { assertServicePermission(PERMISSIONS.CLIENTS_MANAGE, 'create a client'); return this.clients.create(input); }
  updateClient(id: string, input: ClientInput) { assertServicePermission(PERMISSIONS.CLIENTS_MANAGE, 'edit a client'); return this.clients.update(id, input); }
  setClientStatus(id: string, status: 'Active' | 'Inactive') { assertServicePermission(PERMISSIONS.CLIENTS_MANAGE, 'change a client\'s status'); return this.clients.setStatus(id, status); }

  listProjects(filters?: ProjectFilters) { assertAnyServicePermission(VIEW_PROJECTS, 'view projects'); return this.projects.list(filters); }
  getProject(id: string) { assertAnyServicePermission(VIEW_PROJECTS, 'view a project'); return this.projects.get(id); }
  summary() { assertAnyServicePermission(VIEW_PROJECTS, 'view project counts'); return this.projects.summary(); }
  managerOptions() { assertAnyServicePermission(MANAGE_PROJECTS, 'choose a project manager'); return this.projects.managerOptions(); }
  forEmployee(employeeId: string) { return this.projects.forEmployee(employeeId); }
  createProject(input: ProjectInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'create a project'); return this.projects.create(input); }
  updateProject(id: string, input: ProjectInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'edit a project'); return this.projects.update(id, input); }
  changeStatus(id: string, status: ProjectStatus, reason = '') { assertAnyServicePermission(MANAGE_PROJECTS, 'change a project\'s status'); return this.projects.changeStatus(id, status, reason); }
  assignments(id: string) { assertAnyServicePermission(VIEW_PROJECTS, 'view the project team'); return this.projects.assignments(id); }
  addAssignment(id: string, input: AssignmentInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'assign a team member'); return this.projects.addAssignment(id, input); }
  updateAssignment(id: string, assignmentId: string, input: AssignmentInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'change an assignment'); return this.projects.updateAssignment(id, assignmentId, input); }
  removeAssignment(id: string, assignmentId: string) { assertAnyServicePermission(MANAGE_PROJECTS, 'remove an assignment'); return this.projects.removeAssignment(id, assignmentId); }
  addMilestone(id: string, input: MilestoneInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'add a milestone'); return this.projects.addMilestone(id, input); }
  updateMilestone(id: string, milestoneId: string, input: MilestoneInput) { assertAnyServicePermission(MANAGE_PROJECTS, 'edit a milestone'); return this.projects.updateMilestone(id, milestoneId, input); }
  setMilestoneStatus(id: string, milestoneId: string, status: MilestoneStatus, completedOn: string | null) {
    assertAnyServicePermission(MANAGE_PROJECTS, 'change a milestone');
    return this.projects.setMilestoneStatus(id, milestoneId, status, completedOn);
  }
  removeMilestone(id: string, milestoneId: string) { assertAnyServicePermission(MANAGE_PROJECTS, 'remove a milestone'); return this.projects.removeMilestone(id, milestoneId); }
  hours(id: string) { assertAnyServicePermission(VIEW_PROJECTS, 'view project hours'); return this.projects.hours(id); }
  activity(id: string) { assertAnyServicePermission(VIEW_PROJECTS, 'view project activity'); return this.projects.activity(id); }

  myWeek(weekStart: string) { assertServicePermission(PERMISSIONS.TIMESHEETS_SUBMIT, 'view your timesheet'); return this.timesheets.week(weekStart); }
  myWeekStatus() { assertServicePermission(PERMISSIONS.TIMESHEETS_SUBMIT, 'view your timesheet'); return this.timesheets.status(); }
  saveWeek(weekStart: string, lines: SaveTimesheetLine[]) { assertServicePermission(PERMISSIONS.TIMESHEETS_SUBMIT, 'save your timesheet'); return this.timesheets.save(weekStart, lines); }
  submitWeek(weekStart: string) { assertServicePermission(PERMISSIONS.TIMESHEETS_SUBMIT, 'submit your timesheet'); return this.timesheets.submit(weekStart); }
  approvals(filters?: { status?: TimesheetLineStatus; projectId?: string }) {
    assertServicePermission(PERMISSIONS.TIMESHEETS_APPROVE, 'review timesheets');
    return this.timesheets.approvals(filters);
  }
  decide(row: Pick<ApprovalRow, 'timesheetId' | 'lineId'>, action: 'approve' | 'reject' | 'reopen', text = '') {
    assertServicePermission(PERMISSIONS.TIMESHEETS_APPROVE, `${action} timesheet hours`);
    return this.timesheets.decide(row, action, text);
  }
}

export const projectsService = new ProjectsService();

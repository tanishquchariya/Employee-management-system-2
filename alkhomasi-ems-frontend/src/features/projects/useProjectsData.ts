import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { projectsService } from '../../services/projects.service';
import { useToast } from '../../context/ToastContext';
import type { Assignment, AssignmentInput, ProjectFilters, TimesheetLineStatus } from '../../types/projects';

/* TanStack Query hooks for the Projects screens. Every mutation refreshes the
 * affected reads, plus employees (allocation is derived from assignments). */

export const useProjects = (filters: ProjectFilters = {}) =>
  useQuery({ queryKey: queryKeys.projects.list(filters), queryFn: () => projectsService.listProjects(filters) });

export const useProject = (id: string | undefined) =>
  useQuery({ queryKey: queryKeys.projects.detail(id ?? ''), queryFn: () => projectsService.getProject(id as string), enabled: Boolean(id) });

export const useAssignments = (id: string | undefined) =>
  useQuery({ queryKey: queryKeys.projects.assignments(id ?? ''), queryFn: () => projectsService.assignments(id as string), enabled: Boolean(id) });

export const useProjectHours = (id: string | undefined, enabled = true) =>
  useQuery({ queryKey: queryKeys.projects.hours(id ?? ''), queryFn: () => projectsService.hours(id as string), enabled: Boolean(id) && enabled });

export const useProjectActivity = (id: string | undefined, enabled = true) =>
  useQuery({ queryKey: queryKeys.projects.activity(id ?? ''), queryFn: () => projectsService.activity(id as string), enabled: Boolean(id) && enabled });

export const useProjectSummary = (enabled = true) =>
  useQuery({ queryKey: queryKeys.projects.summary(), queryFn: () => projectsService.summary(), enabled });

export const useManagerOptions = (enabled = true) =>
  useQuery({ queryKey: queryKeys.projects.managers(), queryFn: () => projectsService.managerOptions(), enabled, staleTime: 5 * 60 * 1000 });

export const useClientOptions = (enabled = true) =>
  useQuery({ queryKey: queryKeys.clients.options(), queryFn: () => projectsService.clientOptions(), enabled });

export const useClients = (filters: { status?: string; type?: string; search?: string } = {}) =>
  useQuery({ queryKey: queryKeys.clients.list(filters), queryFn: () => projectsService.listClients(filters) });

export const useEmployeeProjects = (employeeId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: queryKeys.projects.forEmployee(employeeId ?? ''),
    queryFn: () => projectsService.forEmployee(employeeId as string),
    enabled: Boolean(employeeId) && enabled,
  });

export const useTimesheetWeek = (weekStart: string) =>
  useQuery({ queryKey: queryKeys.timesheets.week(weekStart), queryFn: () => projectsService.myWeek(weekStart) });

export const useTimesheetStatus = (enabled = true) =>
  useQuery({ queryKey: queryKeys.timesheets.status(), queryFn: () => projectsService.myWeekStatus(), enabled });

export const useApprovals = (filters: { status?: TimesheetLineStatus; projectId?: string }) =>
  useQuery({ queryKey: queryKeys.timesheets.approvals(filters), queryFn: () => projectsService.approvals(filters) });

/** A mutation that reports success and failure as toasts and refreshes the given query families. */
export function useProjectMutation<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  { success, failure, invalidate = [['projects'], ['employees'], ['timesheets'], ['clients']] }: {
    success: string | ((result: TResult) => string);
    failure: string;
    invalidate?: readonly (readonly unknown[])[];
  },
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    // `fn` is the caller's projectsService request; success is announced only after it resolves.
    mutationFn: async (args: TArgs) => await fn(args),
    onSuccess: (result) => toast.success(typeof success === 'function' ? success(result) : success),
    // The API client has already toasted the server's message; a second toast would repeat it.
    onError: (error: Error) => { if (!(error as Error & { notified?: boolean }).notified) toast.error(failure, error.message); },
    onSettled: () => { invalidate.forEach((key) => { void queryClient.invalidateQueries({ queryKey: key }); }); },
  });
}

/** The project team, with add / change / remove. */
export function useAssignmentsTab(projectId: string) {
  const assignments = useAssignments(projectId);
  const add = useProjectMutation((input: AssignmentInput) => projectsService.addAssignment(projectId, input),
    { success: 'Team member assigned', failure: 'Could not assign the employee' });
  const update = useProjectMutation(({ assignmentId, input }: { assignmentId: string; input: AssignmentInput }) =>
    projectsService.updateAssignment(projectId, assignmentId, input), { success: 'Assignment updated', failure: 'Could not change the assignment' });
  const remove = useProjectMutation((a: Assignment) => projectsService.removeAssignment(projectId, a.id),
    { success: 'Assignment removed', failure: 'Could not remove the assignment' });
  return { assignments, add, update, remove };
}

export const useActivityTab = (projectId: string, enabled: boolean) => useProjectActivity(projectId, enabled);

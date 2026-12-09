import React, { useState } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  CheckCircle2,
  Clock,
  CalendarDays,
  Award,
  MessageSquare,
  Check,
  Search,
} from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { useAuth } from '../../context/AuthContext';
import { queryKeys } from '../../lib/queryKeys';
import { dashboardService } from '../../services/dashboard.service';
import { DataLoadError } from '../../components/common/StateView';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { summariseTeam } from '../../utils/teamSummary';

interface TeamMember {
  id: string;
  name: string;
  role: string;
  hasPhoto?: boolean;
  status: 'In Office' | 'Remote' | 'On Leave' | 'Out of Office';
  clockInTime?: string;
  okrProgress: number;
  goalCount: number;
  pendingLeaveRequests: number;
}


export const TeamPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [search, setSearch] = useState('');

  // Presence, clock-in, OKR progress and pending-leave counts are all real
  // values from GET /dashboard/team. They were previously derived from the
  // row index, which meant the board showed plausible but invented figures.
  const { data: team = [], isLoading: teamLoading, isError: teamFailed, refetch: refetchTeam } = useQuery({
    queryKey: queryKeys.team.list({ department: currentUser?.department }),
    queryFn: async (): Promise<TeamMember[]> => {
      const members = await dashboardService.getTeam();
      return members.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role || m.designation,
        hasPhoto: m.hasPhoto,
        status: m.presence as TeamMember['status'],
        clockInTime: m.clockInTime || undefined,
        okrProgress: m.okrProgress,
        goalCount: m.goalCount ?? 0,
        pendingLeaveRequests: m.pendingLeaveRequests,
      }));
    },
  });

  /*
   * ─────────────────────────────────────────────────────────────────────
   * "APPROVE LEAVE" APPROVED NOTHING, AND WENT TO SOME TROUBLE TO LOOK LIKE IT DID.
   *
   * It was a real `useMutation` whose `mutationFn` was:
   *
   *     async (memberName: string) => {
   *       // simulate API approval
   *       return memberName;
   *     }
   *
   * — and whose `onSuccess` announced "Leave Request Approved" and then wrote
   * `pendingLeaveRequests: 0` straight into the query cache, so the badge
   * cleared and the row looked settled. Of the controls of this kind found in
   * this codebase it is the one that imitates a working one most closely, and
   * the mutation wrapper is what made it invisible: a toast inside `onSuccess`
   * is normally downstream of a real request.
   *
   * It cannot be wired here. A team row carries a COUNT of pending requests,
   * not a request id, and a decision needs the id — approving "whatever is
   * pending for this person" is not a decision anyone should be able to make in
   * one click from a directory. So the button goes where the requests are.
   * ─────────────────────────────────────────────────────────────────────
   */

  const filteredTeam = team.filter(
    (m: TeamMember) =>
      m.name.toLowerCase().includes(search.toLowerCase()) ||
      m.role.toLowerCase().includes(search.toLowerCase())
  );

  // Figures come from the loaded roster only; while it is loading or failed they show "—".
  const summary = teamLoading || teamFailed ? null : summariseTeam(team);

  const handleReviewLeave = (member: TeamMember) => {
    navigate(`/leave?employeeId=${encodeURIComponent(member.id)}`);
  };

  return (
    <div className="space-y-6">
      <DataLoadError show={teamFailed} what="Your team" onRetry={() => { void refetchTeam(); }} />
      <Breadcrumbs items={[{ label: 'My Direct Team' }]} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" />
            Team Roster & Supervision
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            The people who report to you{currentUser?.department ? ` in ${currentUser.department}` : ''}: today&apos;s attendance, goal progress and pending leave.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="px-3 py-1 text-xs">
            {teamLoading || teamFailed ? '—' : `${team.length} direct report${team.length === 1 ? '' : 's'}`}
          </Badge>
        </div>
      </div>

      {/* Team Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Present Today</p>
              <p className="text-xl font-extrabold text-foreground mt-0.5">{summary ? `${summary.present} / ${summary.total}` : '—'}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Pending Approvals</p>
              <p className="text-xl font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">
                {summary ? `${summary.pendingLeave} leave request${summary.pendingLeave === 1 ? '' : 's'}` : '—'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <CalendarDays className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground" title="Average goal progress of the reports who have goals set">Avg goal progress</p>
              <p className="text-xl font-extrabold text-foreground mt-0.5">{summary?.avgGoalProgress == null ? '—' : `${summary.avgGoalProgress}%`}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
              <Award className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground" title="Share of today's present reports working remotely">Remote today</p>
              <p className="text-xl font-extrabold text-foreground mt-0.5">{summary?.remoteShare == null ? '—' : `${summary.remoteShare}%`}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search Bar */}
      <Card>
        <CardContent className="p-4">
          <div className="relative w-full">
            <Search aria-hidden="true" className="absolute z-10 pointer-events-none left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search team members"
              placeholder="Search team members by name or role..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs"
            />
          </div>
        </CardContent>
      </Card>

      {teamLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
          {[0, 1].map((i) => <Skeleton key={i} className="h-44 rounded-2xl" />)}
        </div>
      )}
      {!teamLoading && !teamFailed && team.length === 0 && (
        <EmptyState
          icon={Users}
          title="No direct reports"
          description="Nobody has you as their reporting manager yet. HR sets the reporting manager on each employee record."
        />
      )}
      {!teamLoading && team.length > 0 && filteredTeam.length === 0 && (
        <EmptyState compact icon={Search} title="No matches" description={`Nobody in your team matches "${search}".`} actionLabel="Clear search" onAction={() => setSearch('')} />
      )}

      {/* Team Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredTeam.map((member: TeamMember) => (
          <Card key={member.id} className="hover:border-primary/50 transition-colors">
            <CardContent className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Avatar employeeId={member.id} hasPhoto={member.hasPhoto} name={member.name} size="lg" className="h-12 w-12 rounded-full border" />
                  <div>
                    <h3 className="font-extrabold text-foreground text-sm">{member.name}</h3>
                    <p className="text-xs text-muted-foreground">{member.role}</p>
                  </div>
                </div>

                <Badge
                  variant={
                    member.status === 'In Office'
                      ? 'default'
                      : member.status === 'Remote'
                      ? 'secondary'
                      : 'outline'
                  }
                  className="text-[11px]"
                >
                  {member.status}
                </Badge>
              </div>

              {/* Status Details */}
              <div className="grid grid-cols-2 gap-2 text-xs bg-muted/40 p-3 rounded-lg border">
                <div>
                  <span className="text-muted-foreground block text-[10px]">Clock In</span>
                  <span className="font-bold text-foreground">{member.clockInTime || 'Not clocked in'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px]">Goal progress</span>
                  {member.goalCount > 0 ? (
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">{member.okrProgress}% across {member.goalCount} goal{member.goalCount === 1 ? '' : 's'}</span>
                  ) : (
                    <span className="font-bold text-muted-foreground">No goals set</span>
                  )}
                </div>
              </div>

              {/* Action items */}
              <div className="flex items-center justify-between pt-2">
                {member.pendingLeaveRequests > 0 ? (
                  <div className="flex items-center gap-2 w-full">
                    <span className="text-xs text-amber-700 dark:text-amber-400 font-bold shrink-0">
                      {member.pendingLeaveRequests} pending leave request{member.pendingLeaveRequests === 1 ? '' : 's'}
                    </span>
                    <Button
                      onClick={() => handleReviewLeave(member)}
                      size="sm"
                      className="h-7 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700 text-white ml-auto"
                    >
                      <Check className="h-3 w-3" /> Review Leave
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 ml-auto">
                    {/*
                      * DISABLED. This Button carried no onClick and no Link
                      * wrapper — it rendered, invited a click, and did nothing
                      * whatsoever. It raised no toast either, so no
                      * toast-based guard could ever have seen it; it was found
                      * by reading. There is no 1-on-1 notes endpoint to wire
                      * it to, and the matching control on the manager
                      * dashboard is disabled for the same reason.
                      */}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled
                      className="h-7 text-xs gap-1"
                      title="1-on-1 notes are not available yet"
                    >
                      <MessageSquare className="h-3 w-3" /> 1-on-1 Notes
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

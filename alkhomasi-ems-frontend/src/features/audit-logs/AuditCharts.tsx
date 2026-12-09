import React from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { CustomChartTooltip } from '../../components/ui/ChartTooltip';
import { APP_LOCALE } from '../../config/locale';
import { SERIES_PRIMARY, SERIES_SECONDARY, SERIES_CRITICAL, AXIS_STYLE } from './auditChartTheme';
import type { AuditStats } from '../../services/audit.service';

/**
 * The four charts, and the two that are deliberately absent.
 *
 * Present: activity over time (spot a spike or a silence), failed sign-ins
 * over time (the series with genuine security value), activity by module, and
 * critical activity over time.
 *
 * Absent on purpose: "activities by user" and "activities by action".
 * By-action is better served by sorting the table. By-user as a chart is
 * closer to a staff-surveillance dashboard than an operational tool — the
 * question an audit trail answers is "what happened to this record", not
 * "rank my employees by how much they click".
 *
 * Colours come from auditChartTheme.ts, where each was validated rather than
 * chosen; see that file for the pairing that failed.
 */

/** '2026-09-12' → '12 Sep', in the app's locale. */
function dayLabel(value: unknown): string {
  const day = String(value ?? '');
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return new Intl.DateTimeFormat(APP_LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date);
}

const ChartCard: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <Card>
    <CardHeader className="pb-2">
      <CardTitle className="text-sm">{title}</CardTitle>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </CardHeader>
    <CardContent className="h-56">{children}</CardContent>
  </Card>
);

const EmptyPlot: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{message}</div>
);

export const AuditCharts: React.FC<{ stats?: AuditStats }> = ({ stats }) => {
  if (!stats) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {['Activity over time', 'Failed sign-ins', 'Activity by module', 'Critical activity'].map((t) => (
          <ChartCard key={t} title={t}><EmptyPlot message="Loading…" /></ChartCard>
        ))}
      </div>
    );
  }

  const { charts, byModule, windowDays } = stats;
  const hasActivity = charts.activityOverTime.some((d) => d.count > 0);
  const hasFailures = charts.failedSignIns.some((d) => d.count > 0 || d.lockouts > 0);
  const hasCritical = charts.criticalOverTime.some((d) => d.count > 0);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {/*
        Change over time, one series. No legend — the title names the series,
        and a legend box for a single series is furniture.
      */}
      <ChartCard title="Activity over time" hint={`Events per day, last ${windowDays} days`}>
        {hasActivity ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={charts.activityOverTime} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="auditActivityFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={SERIES_PRIMARY} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={SERIES_PRIMARY} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={AXIS_STYLE.stroke} />
              <XAxis dataKey="day" tickFormatter={dayLabel} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis allowDecimals={false} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} width={36} />
              <Tooltip content={<CustomChartTooltip />} labelFormatter={dayLabel} cursor={{ stroke: AXIS_STYLE.stroke }} />
              <Area
                type="monotone" dataKey="count" name="Events"
                stroke={SERIES_PRIMARY} strokeWidth={2} fill="url(#auditActivityFill)"
                dot={false} activeDot={{ r: 4 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : <EmptyPlot message="No activity recorded in this window." />}
      </ChartCard>

      {/*
        Two series, so a legend is always present. They are DISJOINT — failed
        attempts excludes lockouts — which is what makes stacking honest; an
        earlier version counted lockouts into both and the stack double-counted
        every one of them.
      */}
      <ChartCard title="Failed sign-ins" hint="Attempts and the lockouts they triggered">
        {hasFailures ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={charts.failedSignIns} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={AXIS_STYLE.stroke} />
              <XAxis dataKey="day" tickFormatter={dayLabel} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis allowDecimals={false} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} width={36} />
              <Tooltip content={<CustomChartTooltip />} labelFormatter={dayLabel} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.35 }} />
              <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
              {/* 2px surface gap between stacked segments, per the mark spec. */}
              <Bar dataKey="count" name="Failed attempts" stackId="a" fill={SERIES_PRIMARY} radius={[0, 0, 0, 0]} />
              <Bar dataKey="lockouts" name="Lockouts" stackId="a" fill={SERIES_SECONDARY} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : <EmptyPlot message="No failed sign-ins in this window." />}
      </ChartCard>

      {/*
        Magnitude across categories → horizontal bars, sorted, with the value
        direct-labelled. Colour encodes nothing, so every bar is slot 1.
      */}
      <ChartCard title="Activity by module" hint="Top 10 for the current filter">
        {byModule.length ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={byModule} layout="vertical" margin={{ top: 4, right: 40, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={AXIS_STYLE.stroke} />
              <XAxis type="number" allowDecimals={false} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="module" tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} width={96} />
              <Tooltip content={<CustomChartTooltip />} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.35 }} />
              <Bar dataKey="count" name="Events" radius={[0, 4, 4, 0]} barSize={12}>
                {byModule.map((row) => <Cell key={row.module} fill={SERIES_PRIMARY} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : <EmptyPlot message="No events match this filter." />}
      </ChartCard>

      {/*
        A status concept, alone in its own chart — so the reserved critical
        colour is correct here and has no adjacent pair to be separated from.
      */}
      <ChartCard title="Critical activity" hint="Permission changes, payroll processing, lockouts">
        {hasCritical ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={charts.criticalOverTime} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="auditCriticalFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={SERIES_CRITICAL} stopOpacity={0.26} />
                  <stop offset="100%" stopColor={SERIES_CRITICAL} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={AXIS_STYLE.stroke} />
              <XAxis dataKey="day" tickFormatter={dayLabel} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis allowDecimals={false} tick={AXIS_STYLE.tick} tickLine={false} axisLine={false} width={36} />
              <Tooltip content={<CustomChartTooltip />} labelFormatter={dayLabel} cursor={{ stroke: AXIS_STYLE.stroke }} />
              <Area
                type="monotone" dataKey="count" name="Critical events"
                stroke={SERIES_CRITICAL} strokeWidth={2} fill="url(#auditCriticalFill)"
                dot={false} activeDot={{ r: 4 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : <EmptyPlot message="No critical events in this window." />}
      </ChartCard>
    </div>
  );
};

export default AuditCharts;

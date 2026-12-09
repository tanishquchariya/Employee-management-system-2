import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { TrendingUp, BarChart3, Star } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import type { PieLabelRenderProps } from 'recharts';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { performanceService } from '../../../services/performance.service';
import { queryKeys } from '../../../lib/queryKeys';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { chartTooltipStyle } from '../../../components/ui/ChartTooltip';
import { DataLoadError } from '../../../components/common/StateView';
import { PageSkeleton } from '../../../components/common/PageSkeleton';

const COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6'];

export const PerformanceAnalyticsTab: React.FC = () => {
  const listenErrorToggle = useErrorModeVersion();

  const { data: analytics, isError, refetch } = useQuery({
    queryKey: [...queryKeys.performance.analytics(), listenErrorToggle],
    queryFn: () => performanceService.getPerformanceAnalytics(),
  });

  if (isError) {
    return <DataLoadError what="Performance analytics" onRetry={() => { void refetch(); }} />;
  }
  if (!analytics) return <PageSkeleton type="dashboard" />;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Quarterly Rating Trends */}
        <Card className="border shadow-xs">
          <CardHeader>
            <CardTitle className="text-sm font-extrabold flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" /> Quarterly Rating Trends
            </CardTitle>
            <CardDescription className="text-xs">
              Historical company-wide appraisal average rating progression.
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analytics.ratingTrends}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="cycle" style={{ fontSize: '11px' }} />
                {/* Full rating scale: a truncated axis hid any average below 3.5. */}
                <YAxis domain={[0, 5]} style={{ fontSize: '11px' }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="avgRating"
                  name="Average Rating Score"
                  stroke="#10b981"
                  strokeWidth={3}
                  activeDot={{ r: 8 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Department Rating Averages */}
        <Card className="border shadow-xs">
          <CardHeader>
            <CardTitle className="text-sm font-extrabold flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" /> Department Rating Averages
            </CardTitle>
            <CardDescription className="text-xs">
              Average appraisal scores categorized across functional departments.
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.departmentRatings}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="department" style={{ fontSize: '10px' }} />
                <YAxis domain={[0, 5]} style={{ fontSize: '11px' }} />
                <Tooltip contentStyle={chartTooltipStyle} />
                <Bar dataKey="avgRating" name="Average Score" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Rating Distribution Pie */}
      <Card className="border shadow-xs">
        <CardHeader>
          <CardTitle className="text-sm font-extrabold flex items-center gap-2">
            <Star className="h-4 w-4 text-amber-500" /> Score Group Distribution
          </CardTitle>
          <CardDescription className="text-xs">
            Proportion of employees across performance rating tiers.
          </CardDescription>
        </CardHeader>
        <CardContent className="h-64 flex items-center justify-center">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={analytics.ratingDistribution}
                dataKey="count"
                nameKey="ratingGroup"
                cx="50%"
                cy="50%"
                outerRadius={80}
                // A 0% group shows 0%, not its head-count with a % sign.
                label={(entry: PieLabelRenderProps & Partial<(typeof analytics.ratingDistribution)[number]>) => `${entry.ratingGroup || entry.name}: ${entry.percentage ?? entry.payload?.percentage ?? 0}%`}
              >
                {analytics.ratingDistribution.map((_, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip contentStyle={chartTooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
};

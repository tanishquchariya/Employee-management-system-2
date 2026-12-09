import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';

import { StateView } from '../../../components/common/StateView';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { usePerformanceReviews } from '../usePerformanceData';

interface KpiSummary {
  title: string;
  category: string;
  weightages: number[];
  scorecards: number;
  avgScore: number;
}

/*
 * KPIs as they were actually scored in recorded appraisals.
 *
 * This tab used to show a fixed "framework" — job families, KPI names and
 * weights — that no configuration or record backed. There is no KPI framework
 * store, so what is shown is derived from the scorecards themselves.
 */
export const KpisTab: React.FC = () => {
  const { data: reviews = [], isLoading, isError, error, refetch } = usePerformanceReviews();

  const kpis = useMemo<KpiSummary[]>(() => {
    const byTitle = new Map<string, { category: string; weightages: Set<number>; scores: number[] }>();
    for (const review of reviews) {
      for (const kpi of review.kpis ?? []) {
        if (!kpi.title) continue;
        const entry = byTitle.get(kpi.title) ?? { category: kpi.category ?? '', weightages: new Set<number>(), scores: [] };
        if (typeof kpi.weightage === 'number') entry.weightages.add(kpi.weightage);
        if (typeof kpi.score === 'number') entry.scores.push(kpi.score);
        byTitle.set(kpi.title, entry);
      }
    }
    return Array.from(byTitle, ([title, e]) => ({
      title,
      category: e.category,
      weightages: Array.from(e.weightages).sort((a, b) => a - b),
      scorecards: e.scores.length,
      avgScore: e.scores.length ? e.scores.reduce((s, x) => s + x, 0) / e.scores.length : 0,
    })).sort((a, b) => a.title.localeCompare(b.title));
  }, [reviews]);

  return (
    <Card className="border shadow-xs">
      <CardHeader>
        <CardTitle className="text-base font-extrabold flex items-center gap-2">
          <Layers className="h-5 w-5 text-primary" /> Key Performance Indicator (KPI) Framework
        </CardTitle>
        <CardDescription className="text-xs">
          Weighted KPIs as scored in recorded appraisal scorecards.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <StateView
          isLoading={isLoading}
          isError={isError}
          errorMessage={error instanceof Error ? error.message : undefined}
          isEmpty={kpis.length === 0}
          emptyTitle="No KPI scorecards recorded"
          emptyMessage="No appraisal on record carries a KPI breakdown yet."
          onRetry={() => refetch()}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {kpis.map((kpi) => (
              <div key={kpi.title} className="p-4 border rounded-xl bg-card space-y-2">
                <div className="flex justify-between items-center border-b pb-2 gap-2">
                  <h4 className="font-extrabold text-sm text-foreground">{kpi.title}</h4>
                  {kpi.category && <Badge variant="info">{kpi.category}</Badge>}
                </div>
                <ul className="space-y-1 text-xs">
                  <li className="flex justify-between items-center">
                    <span>Weight</span>
                    <span className="font-bold text-foreground">
                      {kpi.weightages.length ? kpi.weightages.map((w) => `${w}%`).join(' / ') : 'Not recorded'}
                    </span>
                  </li>
                  <li className="flex justify-between items-center">
                    <span>Average score</span>
                    <span className="font-bold text-foreground">
                      {kpi.scorecards ? `${kpi.avgScore.toFixed(1)} / 5` : 'Not recorded'}
                    </span>
                  </li>
                  <li className="flex justify-between items-center">
                    <span>Scorecards</span>
                    <span className="font-bold text-foreground">{kpi.scorecards}</span>
                  </li>
                </ul>
              </div>
            ))}
          </div>
        </StateView>
      </CardContent>
    </Card>
  );
};

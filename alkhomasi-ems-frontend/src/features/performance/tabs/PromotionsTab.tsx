import React from 'react';
import { Plus, ChevronRight } from 'lucide-react';

import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Card, CardContent } from '../../../components/ui/Card';
import { Avatar } from '../../../components/ui/Avatar';
import { StateView } from '../../../components/common/StateView';
import { formatDate, formatCurrency } from '../../../lib/utils';
import { usePerformancePromotions } from '../usePerformanceData';
import { PerformanceSearchBar } from './PerformanceSearchBar';

interface PromotionsTabProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** performance.manage: the only permission that can record a promotion. */
  canRecord: boolean;
  /** Opens the page-level promotion dialog, shared with the header button. */
  onRecordPromotion: () => void;
}

export const PromotionsTab: React.FC<PromotionsTabProps> = ({
  searchQuery,
  onSearchChange,
  canRecord,
  onRecordPromotion,
}) => {
  const { data: promotionList = [], isLoading, isError, error, refetch } = usePerformancePromotions();
  const needle = searchQuery.trim().toLowerCase();
  const filtered = promotionList.filter((p) => !needle
    || [p.employeeName, p.departmentName, p.previousDesignation, p.newDesignation, p.approvedBy]
      .some((v) => (v ?? '').toLowerCase().includes(needle)));

  return (
    <>
      <PerformanceSearchBar value={searchQuery} onChange={onSearchChange}>
        {canRecord && (
          <Button size="sm" onClick={onRecordPromotion} className="gap-1 shrink-0 text-xs">
            <Plus className="h-3.5 w-3.5" /> Record promotion
          </Button>
        )}
      </PerformanceSearchBar>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={filtered.length === 0}
        emptyTitle={promotionList.length ? 'No promotions match this search' : 'No promotions recorded'}
        emptyMessage={promotionList.length ? 'Clear the search to see every promotion.' : 'Recorded promotions and their justification appear here.'}
        emptyAction={!promotionList.length && canRecord ? <Button size="sm" onClick={onRecordPromotion}>Record promotion</Button> : undefined}
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        <div className="space-y-4">
          {filtered.map((promo) => (
            <Card key={promo.id} className="border hover:shadow-xs transition-all">
              <CardContent className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar employeeId={promo.employeeId} hasPhoto={promo.hasPhoto} name={promo.employeeName} size="md" />
                    <div className="min-w-0">
                      <h4 className="font-extrabold text-sm text-foreground">{promo.employeeName}</h4>
                      <p className="text-xs text-muted-foreground">{promo.departmentName || 'Department not set'}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-muted-foreground">{promo.previousDesignation || 'Not recorded'}</Badge>
                    <ChevronRight className="h-4 w-4 text-primary" aria-label="to" />
                    <Badge variant="success" className="font-bold text-xs">{promo.newDesignation}</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-muted/20 p-3 rounded-xl border">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Grade</span>
                    <p className="font-bold text-foreground">
                      {promo.previousGrade || promo.newGrade
                        ? `${promo.previousGrade || 'Not recorded'} → ${promo.newGrade || 'Not recorded'}`
                        : 'Not recorded'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-muted-foreground">Effective</span>
                    <p className="font-bold text-foreground">{formatDate(promo.effectiveDate)}</p>
                  </div>
                  {'salaryImpact' in promo && (
                    <div>
                      <span className="text-[10px] uppercase font-bold text-muted-foreground">Pay change</span>
                      <p className="font-bold text-foreground">
                        {typeof promo.salaryImpact === 'number' ? formatCurrency(promo.salaryImpact) : 'Not recorded'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="text-xs text-muted-foreground break-words">
                  <strong className="text-foreground">Justification:</strong> {promo.justification || 'Not recorded'}
                </div>

                <div className="text-[11px] text-muted-foreground pt-2 border-t">
                  Approved by {promo.approvedBy || 'Not recorded'}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </StateView>
    </>
  );
};

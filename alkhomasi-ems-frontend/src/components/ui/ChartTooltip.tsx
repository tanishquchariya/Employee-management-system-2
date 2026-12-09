import React from 'react';

export const chartTooltipStyle: React.CSSProperties = {
  backgroundColor: 'hsl(var(--card))',
  borderColor: 'hsl(var(--border))',
  borderRadius: '0.75rem',
  color: 'hsl(var(--card-foreground))',
  boxShadow: 'var(--shadow-dropdown)',
  fontSize: '0.75rem',
  padding: '0.5rem 0.75rem',
};

export interface CustomChartTooltipItem {
  color?: string;
  fill?: string;
  name?: string;
  dataKey?: string;
  /** What recharts puts in a tooltip payload entry. */
  value?: number | string | ReadonlyArray<number | string>;
}

export interface CustomChartTooltipProps {
  active?: boolean;
  payload?: CustomChartTooltipItem[];
  label?: string | number;
  valueFormatter?: (value: CustomChartTooltipItem['value']) => string;
}

export const CustomChartTooltip: React.FC<CustomChartTooltipProps> = ({
  active,
  payload,
  label,
  valueFormatter,
}) => {
  if (!active || !payload || !payload.length) return null;

  return (
    <div className="rounded-xl border border-border bg-card p-2.5 text-xs text-card-foreground shadow-lg space-y-1">
      {label && <p className="font-bold text-foreground border-b border-border/60 pb-1 mb-1">{label}</p>}
      {payload.map((item, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: item.color || item.fill }}
            />
            <span className="text-muted-foreground">{item.name || item.dataKey}:</span>
          </div>
          <span className="font-bold text-foreground">
            {valueFormatter ? valueFormatter(item.value) : item.value}
          </span>
        </div>
      ))}
    </div>
  );
};

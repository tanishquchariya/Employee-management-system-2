/**
 * Chart colours for the audit trail, validated rather than chosen by eye.
 *
 * Every value below was run through the palette validator in both light and
 * dark mode. The result that matters is the one intuition gets wrong:
 *
 *   amber #d97706 + red #dc2626  →  FAIL, normal-vision ΔE 14.4 (floor is 15)
 *                                   and CVD ΔE 8.8 (deutan)
 *
 * "Warning amber next to critical red" is the obvious pairing for a failed
 * sign-in chart, and two adjacent series in those colours are hard to tell
 * apart for a reader with ordinary colour vision — before considering colour
 * blindness at all. A darker pair (#b45309 + #b91c1c) is worse: ΔE 9.1.
 *
 *   blue #3b82f6 + amber #d97706 →  PASS on all six checks, light and dark
 *
 * So the two-series chart uses categorical slots, not status colours. That is
 * also the correct reading of the data: "failed attempts" and "lockouts" are
 * two kinds of event, and the distinction between them is IDENTITY. The fact
 * that both are security-negative is carried by the chart's title and by the
 * red card above it, not by painting both series red.
 *
 * The single-series charts encode nothing in colour, so they all use slot 1.
 * The critical-activity chart is the one exception: it is a status concept and
 * it is alone in its own chart, so there is no adjacent pair to separate and
 * #dc2626 passes on its own in both modes.
 *
 * Re-validate before changing any value:
 *   node scripts/validate_palette.js "#3b82f6,#d97706" --mode light
 *   node scripts/validate_palette.js "#3b82f6,#d97706" --mode dark
 */

/** Categorical slot 1. Single-series charts and the first series of a pair. */
export const SERIES_PRIMARY = '#3b82f6';

/** Categorical slot 2. Only ever used beside slot 1. */
export const SERIES_SECONDARY = '#d97706';

/** Reserved status colour. Used alone, never as "series 3". */
export const SERIES_CRITICAL = '#dc2626';

/** Recessive grid and axis ink, from the design system's own tokens. */
export const AXIS_STYLE = {
  stroke: 'hsl(var(--border))',
  tick: { fill: 'hsl(var(--muted-foreground))', fontSize: 11 },
};

/** 2px surface gap between stacked segments, per the mark spec. */
export const STACK_GAP = 2;

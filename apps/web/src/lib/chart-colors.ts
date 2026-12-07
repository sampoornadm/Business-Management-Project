// Shared semantic colors for recharts fills/strokes — mirrors the CSS custom
// properties badges use (see globals.css) so a chart and a badge for the same
// status always agree, instead of every bar defaulting to the brand color.
export const CHART_COLORS = {
  primary: "hsl(var(--primary))",
  secondary: "hsl(var(--secondary))",
  success: "hsl(var(--success))",
  destructive: "hsl(var(--destructive))",
  signal: "hsl(var(--signal))",
  foreground: "hsl(var(--foreground))",
  muted: "hsl(var(--muted-foreground))",
  /** Pale grey for "not yet" / draft series, so they recede behind real values. */
  faint: "hsl(var(--muted-foreground) / 0.4)",
  border: "hsl(var(--border))",
} as const;

// One look for every recharts chart in the app (axis ticks, tooltip box, hover cursor, height),
// instead of each chart file carrying its own copy.
export const CHART_HEIGHT = 260;
export const CHART_AXIS_TICK = { fontSize: 11, fill: CHART_COLORS.muted } as const;
export const CHART_CURSOR = { fill: "hsl(var(--muted))", opacity: 0.4 } as const;
export const CHART_TOOLTIP = {
  contentStyle: {
    backgroundColor: "hsl(var(--popover))",
    borderColor: CHART_COLORS.border,
    color: "hsl(var(--popover-foreground))",
    fontSize: 12,
    borderRadius: 6,
  },
} as const;

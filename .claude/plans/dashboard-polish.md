# Dashboard skill + dashboard audit fixes

## Context
User wants a good third-party dashboard skill for Claude Code and an audit/fix of the weak dashboards in BMP.

Skills vetted (web):
- **Pick: `abdiraimov-otabek/dashboard-design-skill`** — 1.3k stars, MIT, concrete rules (KPI tiles, honest deltas, small-base handling, colour only for problems, loading/empty states, screenshot QA). Stack-agnostic, defers to the project's design system. Caveat: ends with a self-promo sign-off block → strip it.
- Already installed and good: `dataviz` (Anthropic), official `shadcn`, `make-interfaces-feel-better`, `unslop`.
- Rejected: `sickn33/.../dashboard-design` (generic, CSS/mobile code), Anthropic `build-dashboard` (standalone Chart.js HTML), `data-visualization` (Python), `secondsky kpi-dashboard-design` (generic), `capraidev` shadcn (4 stars, overlaps official shadcn), `shadcnblocks` (paid key), `hoodini`/`recharts-patterns` (thin).

Audit (recharts ^2.15, 6 dashboard pages): no raw `<h1>`, no hex, money uses `formatMoney` — good. Problems are inconsistency and wrong states (listed per page below).

## Step 1 — Install skill (user-level, not in public repo)
- `git clone --depth 1` repo into scratchpad, read full `skills/dashboard-design/SKILL.md` + any referenced files before installing.
- Copy `skills/dashboard-design/` (+ LICENSE) to `~/.claude/skills/dashboard-design/`; delete the trailing sign-off/promo section.
- CLAUDE.md conventions override the skill (PageHeader, StatusBadge, formatMoney, button rules).

## Step 2 — Shared chart pieces (reuse, no new deps)
- Move `ChartCard` from `apps/web/src/components/finance/finance-charts.tsx:40` to `packages/ui/src/components/chart-card.tsx` (domain-agnostic: Card + Skeleton + caption + loading/empty), export from `@bmp/ui` beside `StatCard`.
- Extend `apps/web/src/lib/chart-colors.ts`: add `foreground`, `signal`, `mutedFaint` tokens to `CHART_COLORS`; export `CHART_AXIS_TICK`, `CHART_TOOLTIP`, `CHART_HEIGHT` (currently copied in `reports/page.tsx:83`, `finance-charts.tsx:27`, `bid-outlook-card.tsx:152`), and `formatMoneyTick = v => "₹" + formatCompact(v)`.
- Delete reports' local compact formatter (`reports/page.tsx:72-81`) → `formatCompact` from `lib/finance-charts.ts`.
- `formatMoney(value, { decimals?: 0 | 2 })` in `packages/ui/src/lib/utils.ts:44` — default 2 unchanged; KPI tiles use 0 (no `.00` paise on ₹12,34,567). Update CLAUDE.md money line.
- Replace literal `"–"`/`"—"` empty marks (`projects/[id]/page.tsx:130`, `competitors/[id]/page.tsx:82`) with `EMPTY_VALUE`.

## Step 3 — Per-page fixes
**`/dashboard`** (`app/(dashboard)/dashboard/page.tsx`)
- Drop "Users" tile (no decision value). Failed queries show `EMPTY_VALUE` + error hint, not `?? 0` (`:82-97`).
- "Tenders by status" hand-built bars (`:119-139`) → one shared `TenderStatusChart` component (recharts horizontal bar), also used by `/reports` (`:207-232`).

**Win rate shown twice** — `bid-outlook-card.tsx:57` gets hint "Last 12 months"; reports tile hint shows selected date range.

**`/reports`** (`app/(dashboard)/reports/page.tsx`)
- Hand-built figure strips (`:179-193`, `:255-256`, `:346-366`) → `StatCard`/`KpiGrid` (skeletons, tabular-nums).
- KpiGrid `md:grid-cols-4` (`:138`) → `md:grid-cols-2 xl:grid-cols-4`.
- Vendor performance chart → `ChartCard` with loading/empty + caption "Top 10 vendors" (`:548-555`); `%` on 0–100 axis (`:564`).
- Loading rows for vendor spend table (`:315`) and grand total (`:256`).
- Money axes use `formatMoneyTick` (`:282`, `:391`, `:512`); inline `hsl(var(--primary))` → `CHART_COLORS`.
- `tabular-nums` on money cells (`:325`, `:459-469`, `:624-627`); link date-range `<label htmlFor>` (`:125-128`).

**`/finance`** (`finance/page.tsx`, `components/finance/finance-charts.tsx`)
- Tab lists show skeleton while loading, not "No invoices yet" (`:91`, `:125`, `:159`).
- Tiles use whole rupees; axes `formatMoneyTick` (`:114`, `:148`, `:226`); `--foreground`/`--signal` via `CHART_COLORS`.

**Project hub** (`projects/[id]/page.tsx`, `components/projects/project-profit-tab.tsx`)
- "% received" shows `EMPTY_VALUE` when nothing ordered (`:47-49`, `:117`), not 0%. Whole-rupee tiles. `tabular-nums` in profit tab (`:11`).

**BOQ compare** (`tenders/[id]/boq/compare/page.tsx:88-96`) → `StatCard`/`KpiGrid`; `tabular-nums` cells (`:123-125`).

**Other charts** — `rate-history.tsx` (`:40`, `:47`, `:225`) and `bid-outlook-card.tsx` (`:10`, `:152`, `:175`) use shared tick/tooltip/colours/₹ ticks.

Skipped: axis titles everywhere (₹/% ticks carry the unit); bank-balance repeated on /finance (tile=total, chart=per account, tab=list — acceptable); server-side finance aggregation (captions already say "latest 100").

## Verification
- `pnpm typecheck` (dev server stopped — `.next` race), `pnpm lint`, `pnpm test` for web/ui.
- No browser check by default (user preference); the skill's screenshot QA pass only if user asks.
- `graphify update .` after edits.

/**
 * The dashboards' charts, drawn by hand as SVG (no chart library is installed).
 *
 * House rules, the same for every chart here:
 * - One axis, one measure. Ink is the tenant's focus colour; late and over are the action
 *   colour; a board keeps its own colour wherever it appears.
 * - Marks are thin, gridlines are hairlines, numbers are tabular, and text is never drawn
 *   in a series colour: a swatch beside it carries the identity.
 * - Two or more series get a legend; one series is named by its title.
 * - Hovering (or the arrow keys, once the chart has focus) shows the values under the
 *   pointer. Nothing is only in the tooltip: every chart sits in a `ChartCard` whose
 *   "Table" button shows the same figures as a table.
 */
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Table2, TrendingUp } from 'lucide-react';
import { cn } from '@/lib/util';
import { Card, CardHeader, EmptyState, Icon } from '@/ui';

export const INK = 'var(--brand-focus)';
export const LATE = 'var(--brand-action)';
const GRID = 'var(--color-line)';
const MUTED = 'var(--color-ink3)';
const TEXT = 'var(--color-ink)';
const SURFACE = '#fff';

/** A step of the one-hue ramp: 1 is full ink, lower steps are lighter. */
export function inkStep(share: number): string {
  return `color-mix(in srgb, var(--brand-focus) ${Math.round(Math.max(0.12, Math.min(1, share)) * 100)}%, #fff)`;
}

// ---------------------------------------------------------------- scale

/** A round axis top and the ticks to it. Counts never get a fractional tick. */
export function niceScale(max: number, steps = 4, whole = true): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: whole ? 4 : 1, ticks: whole ? [0, 2, 4] : [0, 0.5, 1] };
  const raw = max / steps;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  if (whole) step = Math.max(1, Math.round(step));
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 1000; t += step) ticks.push(Math.round(t * 1000) / 1000);
  return { top, ticks };
}

/** Which x positions get a label, so they never run into each other. */
export function tickEvery(count: number, room: number): number {
  if (count <= room) return 1;
  for (const n of [2, 5, 7, 10, 14, 15, 30]) if (Math.ceil(count / n) <= room) return n;
  return Math.ceil(count / room);
}

// ---------------------------------------------------------------- shared pieces

export interface LegendItem {
  name: string;
  color: string;
  /** A line series is drawn as a stroke, a fill as a square. */
  line?: boolean;
  letter?: string;
}

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-ink2', className)} aria-label="Legend">
      {items.map((it) => (
        <li key={it.name} className="inline-flex items-center gap-1.5">
          {it.line ? (
            <span aria-hidden="true" className="h-[2px] w-3.5 rounded-full" style={{ background: it.color }} />
          ) : (
            <span aria-hidden="true" className="grid h-3 min-w-3 place-items-center rounded-[3px] px-[2px] text-[8px] leading-none font-bold text-white" style={{ background: it.color }}>
              {it.letter}
            </span>
          )}
          {it.name}
        </li>
      ))}
    </ul>
  );
}

export interface TipRow {
  name: string;
  value: string;
  color?: string;
}

function Tip({ x, top, title, rows, flip }: { x: number; top?: number; title: string; rows: TipRow[]; flip: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 min-w-[120px] rounded-ctl border border-line bg-white px-2.5 py-2 text-xs shadow-pop"
      style={{ left: `${x * 100}%`, top: top == null ? 0 : `${top * 100}%`, transform: `translate(${flip ? 'calc(-100% - 10px)' : '10px'}, 0)` }}
    >
      <div className="mb-1 font-semibold whitespace-nowrap">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center gap-1.5 whitespace-nowrap text-ink2">
          {r.color ? <span className="size-2 flex-none rounded-[2px]" style={{ background: r.color }} /> : null}
          <span>{r.name}</span>
          <span className="num ml-auto pl-3 font-semibold text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Which mark is under the pointer or the arrow keys. */
function useActive(count: number, onEnter?: (index: number) => void) {
  const [active, setActive] = useState<number | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (count === 0) return;
    const at = active ?? -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') setActive(Math.min(count - 1, at + 1));
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') setActive(Math.max(0, at === -1 ? count - 1 : at - 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(count - 1);
    else if (e.key === 'Escape') setActive(null);
    else if (e.key === 'Enter' && active != null && onEnter) onEnter(active);
    else return;
    e.preventDefault();
  };
  return { active, setActive, onKeyDown, clear: () => setActive(null) };
}

const frame = 'relative rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-focus/40';

// ---------------------------------------------------------------- the card a chart sits in

export interface ChartTable {
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface ChartCardProps {
  title: string;
  sub?: ReactNode;
  /** A link to the list behind the chart. */
  action?: ReactNode;
  legend?: LegendItem[];
  /** The same figures as rows: the chart's text alternative. */
  table?: ChartTable;
  /** Nothing to draw for this period. */
  empty?: boolean;
  emptyTitle?: string;
  emptyBody?: string;
  /** Said below the chart: what was counted and how. */
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function ChartCard({ title, sub, action, legend, table, empty, emptyTitle = 'Nothing in this period', emptyBody, note, className, children }: ChartCardProps) {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <Card className={cn('flex min-w-0 flex-col', className)} role="group" aria-labelledby={id}>
      <CardHeader
        title={<span id={id}>{title}</span>}
        sub={sub}
        action={
          <span className="flex items-center gap-2.5">
            {action}
            {table && !empty ? (
              <button
                type="button"
                aria-pressed={asTable}
                aria-label={`${title}: show as a ${asTable ? 'chart' : 'table'}`}
                onClick={() => setAsTable((x) => !x)}
                className={cn('ui-press inline-flex h-6 items-center gap-1 rounded-tag border border-line px-1.5 text-2xs font-semibold text-ink2 hover:bg-bg', asTable && 'bg-bg text-ink')}
              >
                <Icon icon={asTable ? TrendingUp : Table2} size={12} />
                {asTable ? 'Chart' : 'Table'}
              </button>
            ) : null}
          </span>
        }
      />
      {empty ? (
        <EmptyState compact title={emptyTitle} body={emptyBody} />
      ) : asTable && table ? (
        <DataTable table={table} caption={title} />
      ) : (
        <>
          {legend && legend.length > 1 ? <Legend items={legend} className="mb-2" /> : null}
          {children}
        </>
      )}
      {note && !empty ? <p className="mt-2.5 text-xs text-ink3">{note}</p> : null}
    </Card>
  );
}

/** A chart's figures as a table. The first column is text, the rest are numbers. */
export function DataTable({ table, caption }: { table: ChartTable; caption: string }) {
  return (
    <div className="max-h-[300px] overflow-auto rounded-ctl border border-line">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {table.columns.map((c, i) => (
              <th key={c} scope="col" className={cn('sticky top-0 border-b border-line bg-bg px-2.5 py-1.5 text-xs font-semibold text-ink2', i === 0 ? 'text-left' : 'text-right')}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r} className="border-b border-line2 last:border-0">
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="px-2.5 py-1.5 text-left font-medium">
                    {cell}
                  </th>
                ) : (
                  <td key={i} className="num px-2.5 py-1.5 text-right">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- line and area

export interface LineSeries {
  name: string;
  /** One value per x position. Null leaves a gap (a day that has not come). */
  values: Array<number | null>;
  color: string;
  /** Fill under the line at 10%. */
  area?: boolean;
  /** A reference line (an even pace, last period): drawn thinner. */
  quiet?: boolean;
  /** Words beside the last point, e.g. "198 done". */
  endLabel?: string;
}

export interface LineChartProps {
  /** What the chart shows, for a screen reader. */
  label: string;
  series: LineSeries[];
  /** One per x position: the tooltip's title and the axis label. */
  labels: string[];
  /** Shorter labels for the axis, when the full ones are too long. */
  axisLabels?: string[];
  /** Index of today on the x axis: marked with a flag. */
  today?: number | null;
  /** Fix the top of the y axis (the plan), instead of fitting the data. */
  yMax?: number;
  w?: number;
  h?: number;
  format?: (n: number) => string;
  /** Called with the x index when a point is opened. */
  onOpen?: (index: number) => void;
}

export function LineChart({ label, series, labels, axisLabels, today, yMax, w = 560, h = 220, format = String, onOpen }: LineChartProps) {
  const n = labels.length;
  const { active, setActive, onKeyDown, clear } = useActive(n, onOpen);
  const pl = 34;
  const pr = series.some((s) => s.endLabel) ? 64 : 14;
  const pt = 18;
  const pb = 24;
  const plotW = w - pl - pr;
  const plotH = h - pt - pb;
  const dataMax = Math.max(0, ...series.flatMap((s) => s.values.filter((x): x is number => x != null)));
  const { top, ticks } = niceScale(Math.max(dataMax, yMax ?? 0));
  const x = (i: number) => pl + (n <= 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const y = (val: number) => pt + plotH - (val / top) * plotH;
  const every = tickEvery(n, Math.max(2, Math.floor(plotW / 58)));
  const axis = axisLabels ?? labels;

  const pathOf = (values: Array<number | null>) => {
    let d = '';
    let pen = false;
    values.forEach((val, i) => {
      if (val == null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(val).toFixed(1)} `;
      pen = true;
    });
    return d.trim();
  };
  const areaOf = (values: Array<number | null>) => {
    const pts = values.map((val, i) => (val == null ? null : [x(i), y(val)])).filter((p): p is number[] => p != null);
    if (pts.length < 2) return '';
    return `M${pts[0][0].toFixed(1)} ${y(0).toFixed(1)} ${pts.map((p) => `L${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')} L${pts[pts.length - 1][0].toFixed(1)} ${y(0).toFixed(1)} Z`;
  };
  const lastOf = (values: Array<number | null>) => {
    for (let i = values.length - 1; i >= 0; i--) if (values[i] != null) return { i, val: values[i] as number };
    return null;
  };
  const summary = series
    .map((s) => {
      const last = lastOf(s.values);
      return last ? `${s.name}: ${format(last.val)} at ${labels[last.i]}` : `${s.name}: no data yet`;
    })
    .join('. ');

  return (
    <div className={frame} tabIndex={0} role="img" aria-label={`${label}. ${summary}.`} onKeyDown={onKeyDown} onBlur={clear} onMouseLeave={clear}>
      <svg viewBox={`0 0 ${w} ${h}`} className="block h-auto w-full" aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pl} x2={w - pr} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={pl - 7} y={y(t) + 3.5} textAnchor="end" fontSize={10.5} fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {format(t)}
            </text>
          </g>
        ))}
        {axis.map((text, i) =>
          i % every === 0 || (i === n - 1 && (n - 1) % every >= Math.ceil(every / 2)) ? (
            <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize={10.5} fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {text}
            </text>
          ) : null,
        )}
        {series.map((s) => (s.area ? <path key={`a:${s.name}`} d={areaOf(s.values)} fill={s.color} opacity={0.1} /> : null))}
        {series.map((s) => (
          <path key={s.name} d={pathOf(s.values)} fill="none" stroke={s.color} strokeWidth={s.quiet ? 1.5 : 2} strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {today != null && today >= 0 && today < n ? (
          <g>
            <line x1={x(today)} x2={x(today)} y1={pt - 4} y2={pt + plotH} stroke={TEXT} strokeWidth={1.5} />
            <rect x={Math.min(w - 44, Math.max(0, x(today) - 21))} y={0} width={42} height={16} rx={5} fill={TEXT} />
            <text x={Math.min(w - 44, Math.max(0, x(today) - 21)) + 21} y={11.5} textAnchor="middle" fontSize={10} fontWeight={600} fill="#fff">
              Today
            </text>
          </g>
        ) : null}
        {series.map((s) => {
          const last = lastOf(s.values);
          if (!last || s.quiet) return null;
          return (
            <g key={`e:${s.name}`}>
              <circle cx={x(last.i)} cy={y(last.val)} r={4.5} fill={s.color} stroke={SURFACE} strokeWidth={2} />
              {s.endLabel && last.i === n - 1 ? (
                <text x={x(last.i) + 9} y={y(last.val) + 4} fontSize={11} fontWeight={600} fill={TEXT} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {s.endLabel}
                </text>
              ) : null}
            </g>
          );
        })}
        {series.map((s) => {
          const last = lastOf(s.values);
          return s.quiet && s.endLabel && last ? (
            <text key={`q:${s.name}`} x={x(last.i) + 9} y={y(last.val) + 4} fontSize={11} fontWeight={600} fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {s.endLabel}
            </text>
          ) : null;
        })}
        {active != null ? (
          <g>
            <line x1={x(active)} x2={x(active)} y1={pt} y2={pt + plotH} stroke={MUTED} strokeWidth={1} />
            {series.map((s) => (s.values[active] != null ? <circle key={s.name} cx={x(active)} cy={y(s.values[active] as number)} r={4.5} fill={s.color} stroke={SURFACE} strokeWidth={2} /> : null))}
          </g>
        ) : null}
        {labels.map((_, i) => {
          const half = n <= 1 ? plotW / 2 : plotW / (n - 1) / 2;
          return <rect key={i} x={x(i) - half} y={0} width={half * 2} height={h} fill="transparent" onMouseEnter={() => setActive(i)} onClick={onOpen ? () => onOpen(i) : undefined} style={onOpen ? { cursor: 'pointer' } : undefined} />;
        })}
      </svg>
      {active != null ? (
        <Tip
          x={x(active) / w}
          top={0.12}
          flip={x(active) > w * 0.6}
          title={labels[active]}
          rows={series.map((s) => ({ name: s.name, color: s.color, value: s.values[active] == null ? 'Not yet' : format(s.values[active] as number) }))}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- columns, stacked

export interface StackSeries {
  name: string;
  color: string;
}

export interface StackColumn {
  key: string;
  /** The tooltip's title: "Wed 2 Dec". */
  label: string;
  /** Under the column: "2". */
  tick: string;
  /** One per series, in the same order. */
  values: number[];
  /** A day that is closed or has not come: drawn as a faint base mark. */
  quiet?: string;
  to?: string;
}

export interface StackedColumnsProps {
  label: string;
  series: StackSeries[];
  columns: StackColumn[];
  /** Index of today's column. */
  today?: number | null;
  w?: number;
  h?: number;
  format?: (n: number) => string;
  /** The word for a column's total in the tooltip. Left out for a single series. */
  totalLabel?: string;
}

/** Columns over time. One series is a plain column chart; more are stacked, with a gap between segments. */
export function StackedColumns({ label, series, columns, today, w = 1080, h = 230, format = String, totalLabel = 'Total' }: StackedColumnsProps) {
  const navigate = useNavigate();
  const n = columns.length;
  const open = (i: number) => {
    const to = columns[i]?.to;
    if (to) navigate(to);
  };
  const { active, setActive, onKeyDown, clear } = useActive(n, open);
  const pl = 30;
  const pr = 8;
  const pt = 18;
  const pb = 24;
  const plotW = w - pl - pr;
  const plotH = h - pt - pb;
  const totals = columns.map((c) => c.values.reduce((a, b) => a + b, 0));
  const { top, ticks } = niceScale(Math.max(0, ...totals));
  const band = n > 0 ? plotW / n : plotW;
  const bar = Math.max(3, Math.min(24, band * 0.62));
  const cx = (i: number) => pl + band * i + band / 2;
  const y = (val: number) => pt + plotH - (val / top) * plotH;
  const every = tickEvery(n, Math.max(2, Math.floor(plotW / 30)));
  const peak = totals.length ? Math.max(...totals) : 0;
  const summary = `${n} ${n === 1 ? 'column' : 'columns'}; the highest is ${format(peak)}`;

  return (
    <div className={frame} tabIndex={0} role="img" aria-label={`${label}. ${summary}.`} onKeyDown={onKeyDown} onBlur={clear} onMouseLeave={clear}>
      <svg viewBox={`0 0 ${w} ${h}`} className="block h-auto w-full" aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pl} x2={w - pr} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={pl - 7} y={y(t) + 3.5} textAnchor="end" fontSize={10.5} fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {format(t)}
            </text>
          </g>
        ))}
        {columns.map((c, i) => {
          let run = 0;
          const segs = c.values.map((val, s) => ({ val, s })).filter((seg) => seg.val > 0);
          return (
            <g key={c.key}>
              {active === i ? <rect x={cx(i) - band / 2} y={pt} width={band} height={plotH} fill="var(--color-line2)" /> : null}
              {segs.length === 0 ? <rect x={cx(i) - bar / 2} y={pt + plotH - 2} width={bar} height={2} fill={GRID} /> : null}
              {segs.map((seg, k) => {
                const y0 = y(run);
                run += seg.val;
                const y1 = y(run);
                const last = k === segs.length - 1;
                // A 2px gap in the surface colour between segments; the top one has the rounded data end.
                const height = Math.max(1, y0 - y1 - (k > 0 ? 2 : 0));
                const bottom = y0 - (k > 0 ? 2 : 0);
                const r = last ? Math.min(4, bar / 2, height) : 0;
                const left = cx(i) - bar / 2;
                const d = `M${left} ${bottom} V${bottom - height + r} Q${left} ${bottom - height} ${left + r} ${bottom - height} H${left + bar - r} Q${left + bar} ${bottom - height} ${left + bar} ${bottom - height + r} V${bottom} Z`;
                return <path key={seg.s} d={d} fill={series[seg.s].color} />;
              })}
              {i % every === 0 ? (
                <text x={cx(i)} y={h - 6} textAnchor="middle" fontSize={10.5} fontWeight={today === i ? 700 : 400} fill={today === i ? TEXT : MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {c.tick}
                </text>
              ) : null}
            </g>
          );
        })}
        {today != null && today >= 0 && today < n ? (
          <g>
            <rect x={Math.min(w - 44, Math.max(0, cx(today) - 21))} y={0} width={42} height={16} rx={5} fill={TEXT} />
            <text x={Math.min(w - 44, Math.max(0, cx(today) - 21)) + 21} y={11.5} textAnchor="middle" fontSize={10} fontWeight={600} fill="#fff">
              Today
            </text>
          </g>
        ) : null}
        {columns.map((c, i) => (
          <rect key={c.key} x={cx(i) - band / 2} y={0} width={band} height={h} fill="transparent" onMouseEnter={() => setActive(i)} onClick={c.to ? () => open(i) : undefined} style={c.to ? { cursor: 'pointer' } : undefined} />
        ))}
      </svg>
      {active != null && columns[active] ? (
        <Tip
          x={cx(active) / w}
          top={0.1}
          flip={cx(active) > w * 0.6}
          title={columns[active].label}
          rows={
            columns[active].quiet
              ? [{ name: columns[active].quiet as string, value: '' }]
              : [...series.map((s, k) => ({ name: s.name, color: s.color, value: format(columns[active].values[k] ?? 0) })), ...(series.length > 1 ? [{ name: totalLabel, value: format(totals[active]) }] : [])]
          }
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- ranked bars

export interface BarItem {
  key: string;
  /** Plain words for the row. */
  name: string;
  /** What to draw for the name, when it is more than words (an avatar, a board chip). */
  label?: ReactNode;
  value: number;
  /** The value as shown: "12" or "4h 30m". */
  display?: string;
  /** A quieter note after the value. */
  note?: ReactNode;
  color?: string;
  to?: string;
}

/** Ranked horizontal bars: one measure across things, largest first. The value is printed at the end of each. */
export function BarList({ label, items, color = INK, max, labelWidth = 150 }: { label: string; items: BarItem[]; color?: string; max?: number; labelWidth?: number }) {
  const top = Math.max(max ?? 0, ...items.map((i) => i.value), 0);
  return (
    <ul className="flex flex-col" aria-label={label}>
      {items.map((it) => {
        const share = top > 0 ? Math.max(0, it.value) / top : 0;
        const body = (
          <>
            <span className="min-w-0 flex-none truncate text-base" style={{ width: labelWidth }}>
              {it.label ?? it.name}
            </span>
            <svg className="h-2.5 min-w-0 flex-1" aria-hidden="true">
              <rect x={0} y={0} width="100%" height={10} rx={4} fill="var(--color-line2)" />
              {share > 0 ? <rect x={0} y={0} width={`${Math.max(share * 100, 1.2)}%`} height={10} rx={4} fill={it.color ?? color} /> : null}
              {share > 0.04 ? <rect x={0} y={0} width={4} height={10} fill={it.color ?? color} /> : null}
            </svg>
            <span className="num w-14 flex-none text-right text-base font-semibold">{it.display ?? it.value}</span>
            {it.note != null ? <span className="w-[92px] flex-none truncate text-right text-xs text-ink3">{it.note}</span> : null}
          </>
        );
        return (
          <li key={it.key}>
            {it.to ? (
              <Link to={it.to} aria-label={`${it.name}: ${it.display ?? it.value}`} className="ui-press -mx-2 flex h-9 items-center gap-3 rounded-[8px] px-2 hover:bg-bg">
                {body}
              </Link>
            ) : (
              <div className="flex h-9 items-center gap-3">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- funnel

export interface FunnelItem {
  key: string;
  name: string;
  value: number;
  /** Share of the step before that reached this one, 0–1. */
  ofPrevious: number | null;
  to?: string;
}

/** A funnel as narrowing bars in one hue, light to dark: each step with its count and the share that came through. */
export function Funnel({ label, items }: { label: string; items: FunnelItem[] }) {
  const top = Math.max(1, ...items.map((i) => i.value));
  return (
    <ol className="flex flex-col gap-1.5" aria-label={label}>
      {items.map((it, i) => {
        const share = it.value / top;
        const fill = inkStep(items.length > 1 ? 0.3 + (0.7 * i) / (items.length - 1) : 1);
        const body = (
          <>
            <span className="w-[118px] flex-none truncate text-base">{it.name}</span>
            <svg className="h-6 min-w-0 flex-1" aria-hidden="true">
              {share > 0 ? <rect x={0} y={0} width={`${Math.max(share * 100, 1.5)}%`} height={24} rx={4} fill={fill} /> : <rect x={0} y={0} width={2} height={24} fill={GRID} />}
              {share > 0.03 ? <rect x={0} y={0} width={4} height={24} fill={fill} /> : null}
            </svg>
            <span className="num w-9 flex-none text-right text-base font-semibold">{it.value}</span>
            <span className="num w-[74px] flex-none text-right text-xs text-ink3">{it.ofPrevious == null ? (i === 0 ? 'all' : '—') : `${Math.round(it.ofPrevious * 100)}% go on`}</span>
          </>
        );
        const name = `${it.name}: ${it.value}${it.ofPrevious == null ? '' : `, ${Math.round(it.ofPrevious * 100)}% of the stage before`}`;
        return (
          <li key={it.key}>
            {it.to ? (
              <Link to={it.to} aria-label={name} className="ui-press -mx-2 flex h-8 items-center gap-3 rounded-[8px] px-2 hover:bg-bg">
                {body}
              </Link>
            ) : (
              <div className="flex h-8 items-center gap-3" aria-label={name}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------- sparkline

/** A trend at a glance beside a figure. The figure carries the number; this carries the shape. */
export function Sparkline({ values, label, w = 76, h = 24, color = INK }: { values: number[]; label: string; w?: number; h?: number; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const x = (i: number) => 3 + (i * (w - 6)) / (values.length - 1);
  const y = (val: number) => h - 4 - (val / max) * (h - 8);
  const d = values.map((val, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(val).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={label} className="flex-none">
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(last)} cy={y(values[last])} r={3} fill={color} stroke={SURFACE} strokeWidth={1.5} />
    </svg>
  );
}

// ---------------------------------------------------------------- heat grid

export interface HeatCell {
  fill: string;
  /** A letter or short figure in the cell, so the state is not colour alone. */
  text?: string;
  textColor?: string;
  /** Read in the tooltip and by a screen reader: "Wed 2 Dec: Late, in at 10:12 AM". */
  tip: string;
  to?: string;
}

export interface HeatRow {
  key: string;
  name: string;
  to?: string;
  cells: HeatCell[];
  /** A short total at the row's end: "2 late". */
  end?: string;
}

export interface HeatGridProps {
  label: string;
  columns: Array<{ key: string; top: string; bottom?: string; strong?: boolean }>;
  rows: HeatRow[];
  w?: number;
  cellH?: number;
  nameW?: number;
  endW?: number;
}

/** Rows of things against columns of days. Each cell is a state with its own words in the tooltip. */
export function HeatGrid({ label, columns, rows, w = 1080, cellH = 22, nameW = 150, endW = 0 }: HeatGridProps) {
  const navigate = useNavigate();
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);
  const head = 30;
  const gap = 2;
  const colW = columns.length ? (w - nameW - endW) / columns.length : 0;
  const h = head + rows.length * (cellH + gap);
  const cellX = (c: number) => nameW + c * colW;
  const rowY = (r: number) => head + r * (cellH + gap);
  const move = (dr: number, dc: number) => {
    const at = active ?? { r: 0, c: -1 };
    setActive({ r: Math.max(0, Math.min(rows.length - 1, at.r + dr)), c: Math.max(0, Math.min(columns.length - 1, at.c + dc)) });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!rows.length || !columns.length) return;
    if (e.key === 'ArrowRight') move(0, 1);
    else if (e.key === 'ArrowLeft') move(0, -1);
    else if (e.key === 'ArrowDown') move(1, 0);
    else if (e.key === 'ArrowUp') move(-1, 0);
    else if (e.key === 'Escape') setActive(null);
    else if (e.key === 'Enter' && active) {
      const to = rows[active.r]?.cells[active.c]?.to;
      if (to) navigate(to);
    } else return;
    e.preventDefault();
  };
  const cell = active ? rows[active.r]?.cells[active.c] : null;
  const fit = (name: string) => {
    const room = Math.floor((nameW - 10) / 6.4);
    return name.length > room ? `${name.slice(0, Math.max(1, room - 1))}…` : name;
  };

  return (
    <div className={frame} tabIndex={0} role="img" aria-label={`${label}. ${rows.length} rows by ${columns.length} columns. The table view lists every value.`} onKeyDown={onKeyDown} onBlur={() => setActive(null)} onMouseLeave={() => setActive(null)}>
      <svg viewBox={`0 0 ${w} ${h}`} className="block h-auto w-full" aria-hidden="true">
        {columns.map((col, c) => (
          <g key={col.key}>
            {col.bottom ? (
              <text x={cellX(c) + colW / 2} y={10} textAnchor="middle" fontSize={9.5} fill={MUTED}>
                {col.bottom}
              </text>
            ) : null}
            <text x={cellX(c) + colW / 2} y={23} textAnchor="middle" fontSize={10.5} fontWeight={col.strong ? 700 : 400} fill={col.strong ? TEXT : MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {col.top}
            </text>
          </g>
        ))}
        {rows.map((row, r) => (
          <g key={row.key}>
            <text
              x={0}
              y={rowY(r) + cellH / 2 + 4}
              fontSize={11.5}
              fill={TEXT}
              onClick={row.to ? () => navigate(row.to as string) : undefined}
              style={row.to ? { cursor: 'pointer' } : undefined}
            >
              {fit(row.name)}
            </text>
            {row.cells.map((cl, c) => (
              <g key={c} onMouseEnter={() => setActive({ r, c })} onClick={cl.to ? () => navigate(cl.to as string) : undefined} style={cl.to ? { cursor: 'pointer' } : undefined}>
                <rect x={cellX(c) + gap / 2} y={rowY(r)} width={Math.max(1, colW - gap)} height={cellH} rx={3} fill={cl.fill} stroke={active?.r === r && active.c === c ? TEXT : 'none'} strokeWidth={1.5} />
                {cl.text ? (
                  <text x={cellX(c) + colW / 2} y={rowY(r) + cellH / 2 + 3.5} textAnchor="middle" fontSize={colW < 30 ? 9.5 : 10.5} fontWeight={600} fill={cl.textColor ?? TEXT} style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {cl.text}
                  </text>
                ) : null}
              </g>
            ))}
            {row.end && endW ? (
              <text x={w} y={rowY(r) + cellH / 2 + 4} textAnchor="end" fontSize={11} fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {row.end}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
      {active && cell ? <Tip x={(cellX(active.c) + colW / 2) / w} top={Math.min(0.82, (rowY(active.r) + cellH) / h)} flip={cellX(active.c) > w * 0.6} title={rows[active.r].name} rows={[{ name: cell.tip, value: '' }]} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- timeline

export interface TimelineItem {
  key: string;
  name: string;
  /** What to draw for the name, when it is more than words. */
  label?: ReactNode;
  /** Days from today. Negative is already past. */
  day: number;
  /** Said at the row's end: "25 Dec · in 23 days". */
  when: string;
  /** Past its date: drawn in the action colour at the start of the line. */
  late?: boolean;
  to?: string;
}

/** Dates ahead on one line per thing: where each falls between today and `span` days on. */
export function Timeline({ label, items, span, ticks, labelWidth = 170 }: { label: string; items: TimelineItem[]; span: number; ticks: Array<{ day: number; label: string }>; labelWidth?: number }) {
  const at = (day: number) => `${Math.max(0, Math.min(1, day / span)) * 96 + 2}%`;
  return (
    <div>
      <div className="flex items-end gap-3 pb-1" aria-hidden="true">
        <span className="flex-none" style={{ width: labelWidth }} />
        <span className="relative h-4 min-w-0 flex-1">
          {ticks.map((t) => (
            <span key={t.day} className="num absolute bottom-0 -translate-x-1/2 text-2xs whitespace-nowrap text-ink3 first:translate-x-0 last:-translate-x-full" style={{ left: at(t.day) }}>
              {t.label}
            </span>
          ))}
        </span>
        <span className="w-[150px] flex-none" />
      </div>
      <ul className="flex flex-col" aria-label={label}>
        {items.map((it) => {
          const body = (
            <>
              <span className="min-w-0 flex-none truncate text-base" style={{ width: labelWidth }}>
                {it.label ?? it.name}
              </span>
              <svg className="h-5 min-w-0 flex-1" aria-hidden="true">
                <line x1="2%" x2="98%" y1={10} y2={10} stroke={GRID} strokeWidth={1} />
                {ticks.map((t) => (
                  <line key={t.day} x1={at(t.day)} x2={at(t.day)} y1={5} y2={15} stroke={GRID} strokeWidth={1} />
                ))}
                <circle cx={at(it.late ? 0 : it.day)} cy={10} r={5} fill={it.late ? LATE : INK} stroke={SURFACE} strokeWidth={2} />
              </svg>
              <span className={cn('num w-[150px] flex-none truncate text-right text-sm', it.late ? 'font-semibold text-action-ink' : 'text-ink2')}>{it.when}</span>
            </>
          );
          return (
            <li key={it.key}>
              {it.to ? (
                <Link to={it.to} aria-label={`${it.name}: ${it.when}`} className="ui-press -mx-2 flex h-10 items-center gap-3 rounded-[8px] px-2 hover:bg-bg">
                  {body}
                </Link>
              ) : (
                <div className="flex h-10 items-center gap-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, CircleAlert, CircleCheck, Inbox, Info, Lock, Minus, TriangleAlert, User } from 'lucide-react';
import { cn, initials } from '@/lib/util';
import { TONES, toneFor, type Tone } from './brand';
import { Icon, type IconType } from './icons';

// ============================================================ pill, tag, dot, kbd

export type PillTone = 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'pur' | 'sky' | 'yellow' | 'ink';

const PILL: Record<PillTone, string> = {
  neutral: 'bg-line2 text-ink2',
  info: 'bg-lav1 text-lavink',
  ok: 'bg-mint text-green-d',
  warn: 'bg-butter text-amber',
  // Late and wrong wear the action colour's own tint.
  bad: 'bg-action-tint text-action-ink',
  pur: 'bg-lilac text-purple',
  sky: 'bg-sky text-skyink',
  yellow: 'bg-yellow text-[#261723]',
  ink: 'bg-ink text-white',
};

export interface PillProps extends Omit<ComponentProps<'span'>, 'children'> {
  tone?: PillTone;
  /** A dot before the text. */
  dot?: boolean;
  icon?: IconType;
  /** Squared corners, for a status that sits in a grid. */
  square?: boolean;
  /** The words. A pill always says what it means; colour is never the only signal. */
  children: ReactNode;
}

export function Pill({ tone = 'neutral', dot, icon, square, className, children, ...rest }: PillProps) {
  return (
    <span {...rest} className={cn('inline-flex h-[22px] flex-none items-center gap-[5px] px-[9px] text-xs font-semibold whitespace-nowrap', square ? 'rounded-[7px]' : 'rounded-full', PILL[tone], className)}>
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {icon ? <Icon icon={icon} size={12} strokeWidth={2} /> : null}
      {children}
    </span>
  );
}

export function Tag({ className, children, ...rest }: ComponentProps<'span'>) {
  return (
    <span {...rest} className={cn('inline-flex h-5 flex-none items-center rounded-tag bg-line2 px-[7px] text-2xs font-medium whitespace-nowrap text-ink2', className)}>
      {children}
    </span>
  );
}

export function Kbd({ className, children, ...rest }: ComponentProps<'kbd'>) {
  return (
    <kbd {...rest} className={cn('inline-flex items-center rounded-[6px] border border-line bg-white px-[7px] py-px font-sans text-2xs font-medium text-ink3', className)}>
      {children}
    </kbd>
  );
}

export interface DotProps {
  /** Any CSS colour: a board's colour, a view's colour. */
  color: string;
  size?: number;
  /** Round instead of the concept's soft square. */
  round?: boolean;
  className?: string;
}

export function Dot({ color, size = 8, round, className }: DotProps) {
  return <span aria-hidden="true" className={cn('inline-block flex-none', className)} style={{ width: size, height: size, background: color, borderRadius: round ? '50%' : Math.max(2, Math.round(size * 0.375)) }} />;
}

/** A board's colour and name: ● Design. */
export function BoardChip({ color, children, className }: { color: string; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-ink2', className)}>
      <Dot color={color} />
      {children}
    </span>
  );
}

// ============================================================ avatar

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg';
const AV: Record<AvatarSize, number> = { xs: 20, sm: 24, md: 28, lg: 36 };

export interface AvatarProps {
  /** The person's or client's name. Empty or null draws the dashed "nobody" avatar. */
  name: string | null | undefined;
  tone?: Tone | null;
  /** A named size, or pixels. Default 'md' (28). */
  size?: AvatarSize | number;
  src?: string | null;
  /** Round for people, square for clients. */
  shape?: 'circle' | 'square';
  className?: string;
  title?: string;
}

export function Avatar({ name, tone, size = 'md', src, shape = 'circle', className, title }: AvatarProps) {
  const px = typeof size === 'number' ? size : AV[size];
  const radius = shape === 'square' ? Math.round(px * 0.3) : '50%';
  const base: CSSProperties = { width: px, height: px, borderRadius: radius };
  if (!name) {
    return (
      <span title={title ?? 'Unassigned'} className={cn('inline-grid flex-none place-items-center border-[1.5px] border-dashed border-[#cfc7cc] bg-white text-ink3', className)} style={base}>
        <Icon icon={User} size={Math.round(px * 0.5)} />
      </span>
    );
  }
  if (src) return <img src={src} alt={name} title={title ?? name} className={cn('inline-block flex-none object-cover', className)} style={base} />;
  const [bg, fg] = TONES[tone ?? toneFor(name)];
  const text = shape === 'square' ? initials(name).slice(0, 1) : initials(name);
  return (
    <span
      title={title ?? name}
      aria-hidden={title === '' ? true : undefined}
      className={cn('inline-grid flex-none place-items-center tracking-[-0.02em] select-none', shape === 'square' ? 'font-bold' : 'font-semibold', className)}
      style={{ ...base, background: bg, color: fg, fontSize: Math.round(px * (shape === 'square' ? 0.5 : 0.37)) }}
    >
      {text}
    </span>
  );
}

export interface AvatarStackProps {
  people: ReadonlyArray<{ name: string; tone?: Tone | null }>;
  /** How many faces before "+N". Default 4. */
  max?: number;
  size?: AvatarSize | number;
  className?: string;
}

export function AvatarStack({ people, max = 4, size = 'sm', className }: AvatarStackProps) {
  const px = typeof size === 'number' ? size : AV[size];
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <span className={cn('inline-flex flex-none', className)} title={people.map((p) => p.name).join(', ')}>
      {shown.map((p, i) => (
        <Avatar key={`${p.name}-${i}`} name={p.name} tone={p.tone} size={px} title="" className={cn('shadow-[0_0_0_2px_#fff]', i > 0 && '-ml-1.5')} />
      ))}
      {more > 0 ? (
        <span className="num -ml-1.5 inline-grid flex-none place-items-center rounded-full bg-line2 font-semibold text-ink2 shadow-[0_0_0_2px_#fff]" style={{ width: px, height: px, fontSize: Math.round(px * 0.37) }}>
          +{more}
        </span>
      ) : null}
    </span>
  );
}

export interface WhoProps {
  name: string | null | undefined;
  /** The second line: a role, a company, an industry. */
  sub?: ReactNode;
  tone?: Tone | null;
  size?: AvatarSize | number;
  shape?: 'circle' | 'square';
  /** Shown when there is no name. Default "Unassigned". */
  empty?: string;
  className?: string;
}

/** An avatar with a name and a quieter line under it. */
export function Who({ name, sub, tone, size = 'md', shape, empty = 'Unassigned', className }: WhoProps) {
  return (
    <span className={cn('flex min-w-0 items-center gap-[9px]', className)}>
      <Avatar name={name} tone={tone} size={size} shape={shape} title="" />
      <span className="block min-w-0">
        <span className={cn('block truncate text-base leading-[1.3]', name ? 'font-semibold text-ink' : 'font-medium text-ink3')}>{name || empty}</span>
        {sub ? <span className="block truncate text-xs leading-[1.3] text-ink3">{sub}</span> : null}
      </span>
    </span>
  );
}

// ============================================================ card

export interface CardProps extends ComponentProps<'div'> {
  /** True (default) is the concept's 18px; false is none, for a card that holds a table; 'sm' is 14px. */
  pad?: boolean | 'sm';
}

export function Card({ pad = true, className, children, ...rest }: CardProps) {
  return (
    <div {...rest} className={cn('flex min-w-0 flex-col rounded-card border border-line bg-white', pad === true && 'p-[18px]', pad === 'sm' && 'p-3.5', className)}>
      {children}
    </div>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  sub?: ReactNode;
  /** At the right: a link, a button, a segmented control. */
  action?: ReactNode;
  className?: string;
}

/** Inside a padded Card. In a `pad={false}` card give it `className="px-[18px] pt-[18px]"`. */
export function CardHeader({ title, sub, action, className }: CardHeaderProps) {
  return (
    <div className={cn('mb-3.5 flex items-start gap-2.5', className)}>
      <div className="min-w-0 flex-1">
        <h3 className="text-md font-semibold tracking-[-0.005em]">{title}</h3>
        {sub ? <div className="mt-px text-[11.5px] text-ink3">{sub}</div> : null}
      </div>
      {action ? <div className="flex flex-none items-center gap-2">{action}</div> : null}
    </div>
  );
}

// ============================================================ stat

export type StatTone = 'plain' | 'blush' | 'butter' | 'lav' | 'mint' | 'lilac' | 'peach' | 'sky';

const STAT: Record<StatTone, { bg: string; ic: string }> = {
  plain: { bg: 'border border-line bg-white', ic: 'bg-line2 text-ink' },
  blush: { bg: 'bg-blush', ic: 'bg-crimson text-white' },
  butter: { bg: 'bg-butter', ic: 'bg-yellow text-[#261723]' },
  lav: { bg: 'bg-lav1', ic: 'bg-lav text-[#261723]' },
  mint: { bg: 'bg-mint', ic: 'bg-green text-white' },
  lilac: { bg: 'bg-lilac', ic: 'bg-purple text-white' },
  peach: { bg: 'bg-peach', ic: 'bg-[#e8853f] text-white' },
  sky: { bg: 'bg-sky', ic: 'bg-skyink text-white' },
};

export interface StatDelta {
  /** Already formatted: "12%", "+3". */
  value: string;
  dir: 'up' | 'down' | 'flat';
  /** Is this direction good news? Default: up is good. Decides green or red; the arrow shows the direction either way. */
  good?: boolean;
}

export interface StatProps {
  label: ReactNode;
  /** The figure, already formatted. */
  value: ReactNode;
  /** Small text beside the figure: "/ 340". */
  suffix?: ReactNode;
  /** Bottom line, after the delta: "vs October". */
  sub?: ReactNode;
  delta?: StatDelta;
  tone?: StatTone;
  icon?: IconType;
  /** Makes the whole tile a button. */
  onClick?: () => void;
  /** Extra content at the bottom right: a sparkline, a progress bar. */
  children?: ReactNode;
  className?: string;
}

export function Delta({ value, dir, good }: StatDelta) {
  const isGood = good ?? dir === 'up';
  const icon = dir === 'up' ? ArrowUpRight : dir === 'down' ? ArrowDownRight : Minus;
  const word = dir === 'up' ? 'up' : dir === 'down' ? 'down' : 'no change';
  return (
    <span className={cn('num inline-flex items-center gap-0.5 text-[11.5px] font-semibold', dir === 'flat' ? 'text-ink2' : isGood ? 'text-green' : 'text-action-ink')}>
      <Icon icon={icon} size={12} strokeWidth={2.2} />
      <span className="sr-only">{word} </span>
      {value}
    </span>
  );
}

/** A KPI tile. Tinted for the four headline numbers of a dashboard, plain everywhere else. */
export function Stat({ label, value, suffix, sub, delta, tone = 'plain', icon, onClick, children, className }: StatProps) {
  const t = STAT[tone];
  const body = (
    <>
      <span className="flex items-center gap-2 text-sm font-medium text-ink2">
        {icon ? (
          <span className={cn('grid size-[26px] flex-none place-items-center rounded-[8px]', t.ic)}>
            <Icon icon={icon} size={15} />
          </span>
        ) : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="num mt-2 block text-3xl font-semibold tracking-[-0.02em]">
        {value}
        {suffix ? <small className="ml-1.5 text-[14px] font-medium tracking-normal text-ink2">{suffix}</small> : null}
      </span>
      {delta || sub || children ? (
        <span className="mt-auto flex min-h-5 items-center gap-1.5 pt-1 text-[11.5px] text-ink2">
          {delta ? <Delta {...delta} /> : null}
          {sub ? <span className="truncate">{sub}</span> : null}
          {children ? <span className="ml-auto flex flex-none items-center">{children}</span> : null}
        </span>
      ) : null}
    </>
  );
  const cls = cn('relative flex min-w-0 flex-col rounded-card px-4 py-[15px] text-left', t.bg, className);
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(cls, 'ui-press hover:shadow-raise')}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

export interface StatStripItem {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'ok' | 'warn' | 'bad';
}

/** Several quiet figures in one card, divided by hairlines: the strip above a list. */
export function StatStrip({ items, className }: { items: ReadonlyArray<StatStripItem>; className?: string }) {
  return (
    <div className={cn('flex rounded-card border border-line bg-white px-1.5 py-3.5', className)}>
      {items.map((it, i) => (
        <div key={i} className={cn('min-w-0 flex-1 px-4', i > 0 && 'border-l border-line')}>
          <div className="truncate text-[11.5px] text-ink3">{it.label}</div>
          <div className={cn('num text-2xl font-semibold tracking-[-0.015em]', it.tone === 'bad' && 'text-action-ink', it.tone === 'ok' && 'text-green-d', it.tone === 'warn' && 'text-amber')}>{it.value}</div>
          {it.sub ? <div className="truncate text-xs text-ink3">{it.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

// ============================================================ progress, meter

export type BarTone = 'ink' | 'action' | 'focus' | 'ok' | 'warn' | 'bad' | 'soft';
const BAR: Record<BarTone, string> = { ink: 'var(--brand-ink)', action: 'var(--brand-action)', focus: 'var(--brand-focus)', ok: 'var(--color-green)', warn: '#E0A100', bad: 'var(--brand-action)', soft: 'var(--brand-soft)' };

export interface ProgressProps {
  value: number;
  max: number;
  tone?: BarTone;
  /** Any CSS colour for the fill, in place of a tone: a board's colour. */
  color?: string;
  /** Any CSS colour for the track. */
  track?: string;
  /** 0–1: where the bar should be by now. Drawn as a tick, so pace reads at a glance. */
  marker?: number | null;
  /** What the bar measures, for a screen reader: "Deliverables done". */
  label?: string;
  thin?: boolean;
  className?: string;
}

/** A share of a whole. Never passes 100%; for something that can run over, use Meter. */
export function Progress({ value, max, tone = 'focus', color, track, marker, label, thin, className }: ProgressProps) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.max(0, Math.min(value, max))} className={cn('relative block min-w-0 flex-1', className)}>
      <span className={cn('block overflow-hidden rounded-full', thin ? 'h-1.5' : 'h-2')} style={{ background: track ?? 'var(--color-line2)' }}>
        <span className="block h-full rounded-full transition-[width] duration-300 ease-out" style={{ width: `${pct}%`, background: color ?? BAR[tone] }} />
      </span>
      {marker != null ? <span aria-hidden="true" className="absolute -top-[5px] -bottom-[5px] w-[2px] rounded-full bg-ink" style={{ left: `calc(${Math.max(0, Math.min(1, marker)) * 100}% - 1px)` }} /> : null}
    </span>
  );
}

export interface MeterProps {
  /** What is booked. */
  value: number;
  /** What there is room for. */
  max: number;
  /** Overrides the colour the meter would choose: fine below 90%, tight up to full, over beyond. */
  tone?: BarTone;
  label?: string;
  thin?: boolean;
  className?: string;
}

/**
 * Load against capacity. The bar keeps going past full: the part over capacity is drawn in
 * the action colour beyond a tick at 100%, so "over" is a shape as well as a colour.
 */
export function Meter({ value, max, tone, label, thin, className }: MeterProps) {
  const v = Math.max(0, value);
  const over = max > 0 ? v > max : v > 0;
  const scale = Math.max(v, max, 1);
  const within = (Math.min(v, Math.max(max, 0)) / scale) * 100;
  const beyond = over ? ((v - Math.max(max, 0)) / scale) * 100 : 0;
  const ratio = max > 0 ? v / max : v > 0 ? Infinity : 0;
  const fill = tone ? BAR[tone] : over ? BAR.focus : ratio >= 0.9 ? BAR.warn : BAR.focus;
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={v} aria-valuetext={over ? 'over capacity' : undefined} className={cn('relative block min-w-0 flex-1', className)}>
      <span className={cn('flex overflow-hidden rounded-full bg-line2', thin ? 'h-1.5' : 'h-2')}>
        <span className="block h-full transition-[width] duration-300 ease-out" style={{ width: `${within}%`, background: fill, borderRadius: over ? '99px 0 0 99px' : 99 }} />
        {over ? <span className="block h-full rounded-r-full" style={{ width: `${beyond}%`, background: BAR.action }} /> : null}
      </span>
      {over && max > 0 ? <span aria-hidden="true" className="absolute -top-1 -bottom-1 w-[2px] rounded-full bg-ink" style={{ left: `calc(${within}% - 1px)` }} /> : null}
    </span>
  );
}

// ============================================================ waiting, empty, refused

export function Spinner({ size = 16, className, label = 'Loading' }: { size?: number; className?: string; label?: string }) {
  return <span role="status" aria-label={label} className={cn('ui-spin inline-block flex-none rounded-full border-2 border-current border-r-transparent text-ink3', className)} style={{ width: size, height: size }} />;
}

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden="true" className={cn('ui-skeleton block h-4 rounded-[6px] bg-line2', className)} style={style} />;
}

export interface EmptyStateProps {
  icon?: IconType;
  title: ReactNode;
  body?: ReactNode;
  /** Usually one Button. */
  action?: ReactNode;
  /** Less height, for an empty card or column. */
  compact?: boolean;
  className?: string;
}

export function EmptyState({ icon = Inbox, title, body, action, compact, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1.5 px-4 py-6' : 'gap-2 px-6 py-14', className)}>
      <span className={cn('grid place-items-center rounded-full bg-line2 text-ink2', compact ? 'mb-0.5 size-9' : 'mb-1.5 size-12')}>
        <Icon icon={icon} size={compact ? 16 : 20} />
      </span>
      <div className={cn('font-semibold', compact ? 'text-base' : 'text-md')}>{title}</div>
      {body ? <div className="max-w-[380px] text-sm text-ink2">{body}</div> : null}
      {action ? <div className="mt-2.5 flex items-center gap-2">{action}</div> : null}
    </div>
  );
}

/** What a person sees in place of something their role does not open. */
export function NoAccess({ what, body, action, className }: { what?: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <EmptyState
      icon={Lock}
      title={`You do not have access to ${what ?? 'this'}`}
      body={body ?? 'Your role does not include it. Ask a workspace owner if you need it.'}
      action={action}
      className={className}
    />
  );
}

// ============================================================ banner

export type BannerTone = 'neutral' | 'info' | 'ok' | 'warn' | 'bad';
const BANNER: Record<BannerTone, { box: string; icon: IconType }> = {
  neutral: { box: 'border-line bg-white text-ink', icon: Info },
  info: { box: 'border-soft-line bg-soft-wash text-ink', icon: Info },
  ok: { box: 'border-[#bfe9cf] bg-mint text-green-d', icon: CircleCheck },
  warn: { box: 'border-[#f0e08a] bg-butter text-amber', icon: TriangleAlert },
  bad: { box: 'border-action-tint2 bg-action-tint text-action-ink', icon: CircleAlert },
};

export interface BannerProps {
  tone?: BannerTone;
  title?: ReactNode;
  children?: ReactNode;
  /** At the right: one button. */
  action?: ReactNode;
  icon?: IconType;
  className?: string;
}

export function Banner({ tone = 'info', title, children, action, icon, className }: BannerProps) {
  const t = BANNER[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-[12px] border px-3.5 py-3', t.box, className)}>
      <Icon icon={icon ?? t.icon} size={16} className="mt-px" />
      <div className="min-w-0 flex-1 text-base">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children ? <div className={cn('text-sm', title && 'mt-0.5', 'opacity-90')}>{children}</div> : null}
      </div>
      {action ? <div className="flex flex-none items-center gap-2 self-center">{action}</div> : null}
    </div>
  );
}

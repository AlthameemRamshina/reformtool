import type { ComponentProps } from 'react';
import { cn } from '@/lib/util';
import { Icon, type IconType } from './icons';
import { Tooltip } from './overlays';

export type ButtonVariant = 'primary' | 'dark' | 'outline' | 'ghost' | 'soft' | 'danger' | 'here';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  // The one primary action on a screen.
  primary: 'border-action bg-action text-on-action hover:border-action-d hover:bg-action-d',
  dark: 'border-ink bg-ink text-white hover:opacity-90',
  outline: 'border-line bg-white text-ink hover:bg-bg',
  ghost: 'border-transparent bg-transparent text-ink2 hover:bg-line2 hover:text-ink',
  soft: 'border-line2 bg-line2 text-ink hover:border-line hover:bg-line',
  // Destructive is red whatever the brand's action colour is.
  danger: 'border-crimson bg-crimson text-white hover:border-crimson-d hover:bg-crimson-d',
  // The "where you are" colour, for the one call to action on a dark block.
  here: 'border-here bg-here text-on-here hover:opacity-90',
};

const SIZE: Record<ButtonSize, string> = {
  md: 'h-[38px] gap-[7px] rounded-btn px-3.5 text-base',
  sm: 'h-[34px] gap-1.5 rounded-ctl px-[11px] text-sm',
  xs: 'h-7 gap-[5px] rounded-[8px] px-2.5 text-[11.5px]',
};

const ICON_SIZE: Record<ButtonSize, number> = { md: 16, sm: 15, xs: 13 };

/** The class string of a Button, for a router `<Link>` or an `<a>` that should look like one. */
export function buttonClass(opts: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return cn(
    'ui-press inline-flex flex-none items-center justify-center border font-semibold whitespace-nowrap select-none',
    'disabled:opacity-50 aria-disabled:opacity-50',
    SIZE[opts.size ?? 'md'],
    VARIANT[opts.variant ?? 'outline'],
    opts.className,
  );
}

function Spin({ size }: { size: number }) {
  return <span aria-hidden="true" className="ui-spin inline-block rounded-full border-2 border-current border-r-transparent" style={{ width: size - 2, height: size - 2 }} />;
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconType;
  iconRight?: IconType;
  /** Shows a spinner in place of the icon and stops clicks. The label stays, so the width does not jump. */
  loading?: boolean;
}

export function Button({ variant = 'outline', size = 'md', icon, iconRight, loading = false, disabled, className, children, type = 'button', ...rest }: ButtonProps) {
  const s = ICON_SIZE[size];
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size, className })} {...rest}>
      {loading ? <Spin size={s} /> : icon ? <Icon icon={icon} size={s} /> : null}
      {children}
      {iconRight ? <Icon icon={iconRight} size={s} /> : null}
    </button>
  );
}

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  icon: IconType;
  /** Read by screen readers and shown as the tooltip. */
  label: string;
  variant?: 'outline' | 'ghost' | 'dark' | 'soft';
  size?: ButtonSize;
  /** A small dot at the corner: something new is waiting. */
  badge?: boolean;
  /** False drops the tooltip (the label is still read out). */
  tooltip?: boolean;
  loading?: boolean;
}

const ICON_BTN: Record<ButtonSize, string> = { md: 'size-[38px] rounded-btn', sm: 'size-[34px] rounded-ctl', xs: 'size-7 rounded-[8px]' };
const ICON_BTN_ICON: Record<ButtonSize, number> = { md: 18, sm: 16, xs: 14 };
const ICON_VARIANT: Record<NonNullable<IconButtonProps['variant']>, string> = {
  outline: 'border-line bg-white text-ink2 hover:bg-bg hover:text-ink',
  ghost: 'border-transparent bg-transparent text-ink2 hover:bg-line2 hover:text-ink',
  dark: 'border-ink bg-ink text-white hover:opacity-90',
  soft: 'border-line2 bg-line2 text-ink2 hover:bg-line hover:text-ink',
};

export function IconButton({ icon, label, variant = 'outline', size = 'md', badge, tooltip = true, loading = false, disabled, className, type = 'button', ...rest }: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      disabled={disabled || loading}
      className={cn('ui-press relative grid flex-none place-items-center border disabled:opacity-50', ICON_BTN[size], ICON_VARIANT[variant], className)}
      {...rest}
    >
      {loading ? <Spin size={ICON_BTN_ICON[size]} /> : <Icon icon={icon} size={ICON_BTN_ICON[size]} />}
      {badge ? <span aria-hidden="true" className="absolute top-2 right-[9px] size-2 rounded-full bg-action shadow-[0_0_0_2px_#fff]" /> : null}
    </button>
  );
  return tooltip ? <Tooltip label={label}>{button}</Tooltip> : button;
}

export interface LinkButtonProps extends ComponentProps<'button'> {
  icon?: IconType;
  iconRight?: IconType;
  tone?: 'ink' | 'muted' | 'action';
}

const LINK_TONE = { ink: 'text-ink', muted: 'text-ink2 hover:text-ink', action: 'text-action-ink' } as const;

/** The class string of a LinkButton, for a router `<Link>`. */
export function linkClass(opts: { tone?: LinkButtonProps['tone']; className?: string } = {}): string {
  return cn('inline-flex items-center gap-1 rounded-[4px] text-sm font-semibold whitespace-nowrap underline-offset-2 hover:underline disabled:opacity-50', LINK_TONE[opts.tone ?? 'ink'], opts.className);
}

/** A button that reads as a link: "Delivery ↗", "View plan". */
export function LinkButton({ icon, iconRight, tone = 'ink', className, children, type = 'button', ...rest }: LinkButtonProps) {
  return (
    <button type={type} className={linkClass({ tone, className })} {...rest}>
      {icon ? <Icon icon={icon} size={13} strokeWidth={2} /> : null}
      {children}
      {iconRight ? <Icon icon={iconRight} size={13} strokeWidth={2} /> : null}
    </button>
  );
}

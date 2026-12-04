import { useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/util';
import { useHasTooltipProvider } from './context';
import { Icon, type IconType } from './icons';

// ============================================================ tooltip

export interface TooltipProps {
  /** What the tooltip says. Nothing is shown when it is empty. */
  label: ReactNode;
  /** One element that can take a ref: a button, a link, a span. */
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
}

export function Tooltip({ label, children, side = 'top', align = 'center' }: TooltipProps) {
  const shared = useHasTooltipProvider();
  if (label == null || label === '' || label === false) return children;
  const tip = (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="ui-pop ui-tip z-[70] max-w-[260px] rounded-[8px] bg-ink px-2.5 py-1.5 text-xs font-medium leading-snug text-white shadow-fly select-none"
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
  // Outside a KitProvider a tooltip still works; it just does not share its delay with its neighbours.
  return shared ? tip : <TooltipPrimitive.Provider delayDuration={450}>{tip}</TooltipPrimitive.Provider>;
}

// ============================================================ dialog

/**
 * Where the keyboard lands when a dialog opens: the first field, or else the panel itself. Left alone it
 * lands on the first button, which is the close button or a toolbar icon, and that icon's tooltip pops up unasked.
 */
function focusFirstField(e: Event) {
  const panel = e.currentTarget as HTMLElement | null;
  if (!panel) return;
  e.preventDefault();
  const field = panel.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)');
  (field ?? panel).focus({ preventScroll: true });
}

/** A drawer is read before it is typed in: the panel takes the keyboard, and Tab goes on from its top. */
function focusPanel(e: Event) {
  const panel = e.currentTarget as HTMLElement | null;
  if (!panel) return;
  e.preventDefault();
  panel.focus({ preventScroll: true });
}

const DIALOG_WIDTH = { sm: 420, md: 520, lg: 720, xl: 960 } as const;

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  size?: keyof typeof DIALOG_WIDTH;
  /** Buttons, right-aligned under the body. */
  footer?: ReactNode;
  /** Wraps body and footer in a form: Enter submits, and a `type="submit"` button in the footer works. */
  onSubmit?: () => void;
  /** False keeps it open on Escape and on a click outside (a form with unsaved work). */
  dismissible?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Dialog({ open, onOpenChange, title, description, size = 'md', footer, onSubmit, dismissible = true, className, children }: DialogProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onSubmit?.();
  };
  const inner = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {footer ? <div className="flex flex-none items-center justify-end gap-2 border-t border-line px-6 py-3.5">{footer}</div> : null}
    </>
  );
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ui-scrim fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[rgb(38_23_35/0.32)] p-6">
          <DialogPrimitive.Content
            {...(description ? {} : { 'aria-describedby': undefined })}
            onOpenAutoFocus={focusFirstField}
            onEscapeKeyDown={(e) => !dismissible && e.preventDefault()}
            onInteractOutside={(e) => !dismissible && e.preventDefault()}
            style={{ width: DIALOG_WIDTH[size], maxWidth: '100%' }}
            className={cn('ui-modal relative flex max-h-[calc(100vh-48px)] flex-col overflow-hidden rounded-modal bg-white shadow-modal outline-none', className)}
          >
            <div className="flex flex-none items-start gap-3 px-6 pt-5 pb-1">
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="text-lg font-semibold tracking-[-0.01em]">{title}</DialogPrimitive.Title>
                {description ? <DialogPrimitive.Description className="mt-0.5 text-sm text-ink2">{description}</DialogPrimitive.Description> : null}
              </div>
              <DialogPrimitive.Close aria-label="Close" className="ui-press -mr-2 -mt-1 grid size-8 flex-none place-items-center rounded-[8px] text-ink2 hover:bg-line2 hover:text-ink">
                <Icon icon={X} size={16} />
              </DialogPrimitive.Close>
            </div>
            {onSubmit ? (
              <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
                {inner}
              </form>
            ) : (
              inner
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ============================================================ drawer

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  sub?: ReactNode;
  /** Pixels. Default 480. */
  width?: number;
  /** Sits beside the close button: actions, a status pill. */
  headerRight?: ReactNode;
  /** Under the title, still inside the header: tabs, a summary strip. */
  headerBelow?: ReactNode;
  footer?: ReactNode;
  onSubmit?: () => void;
  dismissible?: boolean;
  /** False removes the body's padding, for a drawer that lays out its own sections. */
  pad?: boolean;
  className?: string;
  children?: ReactNode;
}

/** The right-hand panel of the concept: a lead, a task. Closes on Escape and on the backdrop. */
export function Drawer({ open, onOpenChange, title, sub, width = 480, headerRight, headerBelow, footer, onSubmit, dismissible = true, pad = true, className, children }: DrawerProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onSubmit?.();
  };
  const inner = (
    <>
      <div className={cn('min-h-0 flex-1 overflow-y-auto', pad && 'flex flex-col gap-[18px] px-6 py-[18px]')}>{children}</div>
      {footer ? <div className="flex flex-none items-center gap-2 border-t border-line px-6 py-3.5">{footer}</div> : null}
    </>
  );
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ui-scrim fixed inset-0 z-50 bg-[rgb(38_23_35/0.30)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={focusPanel}
          onEscapeKeyDown={(e) => !dismissible && e.preventDefault()}
          onInteractOutside={(e) => !dismissible && e.preventDefault()}
          style={{ width, maxWidth: '100vw' }}
          className={cn('ui-drawer fixed inset-y-0 right-0 z-50 flex flex-col bg-white shadow-drawer outline-none', className)}
        >
          <div className="flex-none border-b border-line px-6 pt-5 pb-4">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="text-[17px] leading-tight font-semibold tracking-[-0.01em]">{title}</DialogPrimitive.Title>
                {sub ? <div className="mt-1 text-sm text-ink2">{sub}</div> : null}
              </div>
              {headerRight ? <div className="flex flex-none items-center gap-2">{headerRight}</div> : null}
              <DialogPrimitive.Close aria-label="Close" className="ui-press -mr-2 -mt-1 grid size-8 flex-none place-items-center rounded-[8px] text-ink2 hover:bg-line2 hover:text-ink">
                <Icon icon={X} size={16} />
              </DialogPrimitive.Close>
            </div>
            {headerBelow ? <div className="mt-3">{headerBelow}</div> : null}
          </div>
          {onSubmit ? (
            <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
              {inner}
            </form>
          ) : (
            inner
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ============================================================ popover

export interface PopoverProps {
  /** One element that can take a ref and a click: usually a Button. */
  trigger: ReactElement;
  /** Content, or a function given `close` so the content can dismiss itself. */
  children: ReactNode | ((api: { close: () => void }) => ReactNode);
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Pixels. The content sets its own width when left out. */
  width?: number;
  /** False removes the padding. */
  pad?: boolean;
  className?: string;
}

export function Popover({ trigger, children, align = 'start', side = 'bottom', open, onOpenChange, width, pad = true, className }: PopoverProps) {
  const [inner, setInner] = useState(false);
  const isOpen = open ?? inner;
  const setOpen = (o: boolean) => {
    if (open === undefined) setInner(o);
    onOpenChange?.(o);
  };
  return (
    <PopoverPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={12}
          style={width ? { width } : undefined}
          className={cn('ui-pop no-print z-[60] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-card border border-line bg-white shadow-pop', pad && 'p-[18px]', className)}
        >
          {typeof children === 'function' ? children({ close: () => setOpen(false) }) : children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

// ============================================================ menu

export interface MenuAction {
  label: string;
  icon?: IconType;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Small grey text at the right: a shortcut, a count, why it is disabled. */
  hint?: string;
  /** Shows a tick, for a menu that picks one of several. */
  checked?: boolean;
}
export type MenuEntry = MenuAction | 'separator' | { heading: string } | false | null | undefined;

export interface MenuProps {
  trigger: ReactElement;
  /** Falsy entries are skipped, so an item can be left out with `cond && {…}`. */
  items: MenuEntry[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  width?: number;
}

export function Menu({ trigger, items, align = 'end', side = 'bottom', width }: MenuProps) {
  const list = items.filter(Boolean) as Array<MenuAction | 'separator' | { heading: string }>;
  const anyChecked = list.some((i) => typeof i === 'object' && 'checked' in i && i.checked !== undefined);
  return (
    <DropdownPrimitive.Root>
      <DropdownPrimitive.Trigger asChild>{trigger}</DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={12}
          style={{ minWidth: width ?? 180 }}
          className="ui-pop no-print z-[60] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-pop border border-line bg-white p-1.5 shadow-fly"
        >
          {list.map((item, i) => {
            if (item === 'separator') return <DropdownPrimitive.Separator key={i} className="mx-1 my-1.5 h-px bg-line" />;
            if ('heading' in item) {
              return (
                <DropdownPrimitive.Label key={i} className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-[0.09em] text-ink3 uppercase">
                  {item.heading}
                </DropdownPrimitive.Label>
              );
            }
            return (
              <DropdownPrimitive.Item
                key={i}
                disabled={item.disabled}
                onSelect={() => item.onSelect()}
                className={cn(
                  'flex h-8 cursor-pointer items-center gap-2 rounded-[8px] px-2.5 text-base font-medium outline-none select-none',
                  'data-[highlighted]:bg-bg data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45',
                  item.danger ? 'text-crimson-d data-[highlighted]:bg-blush' : 'text-ink',
                )}
              >
                {anyChecked ? <span className="grid w-4 flex-none place-items-center">{item.checked ? <Icon icon={Check} size={14} strokeWidth={2.2} /> : null}</span> : null}
                {item.icon ? <Icon icon={item.icon} size={15} className={item.danger ? '' : 'text-ink2'} /> : null}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.hint ? <span className="flex-none pl-3 text-2xs font-medium text-ink3">{item.hint}</span> : null}
              </DropdownPrimitive.Item>
            );
          })}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  );
}

/**
 * The sidebar: five sections and Settings, favourite views, and the person at the bottom.
 * Open it is 240px with the active section's pages listed; folded it is 72px of icons, and
 * each icon's pages fly out beside it.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Building2, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, FlaskConical, KeyRound, LogOut, Plus, Settings, ShieldCheck, Star, Trash2, UserRound } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { isLive, isRemote, membershipsOf, signOut, store, switchTenant, useAct, useNow, useSessionState, useView, viewAs, type View } from '@/data';
import { deleteView } from '@/data/actions';
import type { SavedView } from '@/domain/types';
import { cn, sortBy } from '@/lib/util';
import { Avatar, confirm, Icon, Menu, Tooltip, type MenuEntry } from '@/ui';
import { SidebarCheckIn } from './CheckIn';
import { canOpen, visibleNav, type NavItem, type VisibleSection } from './nav';
import { PasswordDialog } from './Password';
import { countView, isViewActive, SaveViewDialog } from './views';

/** The page of the list a path belongs to: the longest link that is a prefix of it. */
export function activeItem(items: NavItem[], pathname: string): NavItem | null {
  let best: NavItem | null = null;
  for (const i of items) if ((pathname === i.to || pathname.startsWith(`${i.to}/`)) && (!best || i.to.length > best.to.length)) best = i;
  return best;
}

function Wordmark({ v }: { v: View }) {
  const t = v.tenant;
  if (t.logoUrl) return <img src={t.logoUrl} alt={t.name} className="max-h-9 max-w-[124px] object-contain" />;
  return (
    <div className="leading-none">
      <b className="block text-[16.5px] leading-[0.98] font-bold tracking-[0.01em]">{t.wordmark[0]}</b>
      {t.wordmark[1] ? <b className="block text-[16.5px] leading-[0.98] font-bold tracking-[0.01em] text-action">{t.wordmark[1]}</b> : null}
    </div>
  );
}

function Monogram({ v }: { v: View }) {
  const [a, b] = v.tenant.wordmark;
  return (
    <div className="grid size-10 place-items-center rounded-[11px] bg-ink text-[15px] font-bold tracking-[-0.02em] text-white" title={v.tenant.name}>
      <span>
        {(a || v.tenant.name).slice(0, 1)}
        {b ? <b className="font-bold text-here">{b.slice(0, 1)}</b> : null}
      </span>
    </div>
  );
}

function Count({ item, v, onDark }: { item: NavItem; v: View; onDark?: boolean }) {
  const c = item.count?.(v);
  if (!c) return null;
  if (c.hot) return <span className="num ml-auto rounded-full bg-action px-1.5 text-2xs leading-[17px] font-semibold text-on-action">{c.n}</span>;
  return <span className={cn('num ml-auto text-2xs font-semibold', onDark ? 'text-on-here/70' : 'text-ink3')}>{c.n}</span>;
}

function SubLinks({ section, v, current, variant }: { section: VisibleSection; v: View; current: NavItem | null; variant: 'open' | 'fly' }) {
  return (
    <>
      {section.items.map((item) => {
        const on = current?.to === item.to;
        return (
          <div key={item.to} className="contents">
            {item.group ? <div className="px-2.5 pt-2 pb-[3px] text-[10px] font-semibold tracking-[0.08em] text-ink3 uppercase">{item.group}</div> : null}
            <Link
              to={item.to}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex flex-none items-center gap-2 rounded-[8px] px-2.5 text-base transition-colors duration-150',
                variant === 'open' ? 'h-[30px]' : 'h-8',
                on ? (variant === 'open' ? 'bg-bg font-semibold text-ink' : 'bg-here font-semibold text-on-here') : 'text-ink2 hover:bg-bg hover:text-ink',
              )}
            >
              {item.dot ? <span aria-hidden="true" className="size-2 flex-none rounded-[3px]" style={{ background: item.dot }} /> : null}
              <span className="truncate">{item.label}</span>
              <Count item={item} v={v} onDark={on && variant === 'fly'} />
            </Link>
          </div>
        );
      })}
    </>
  );
}

/** A folded section: an icon whose pages appear beside it on hover or focus. */
function FoldedSection({ section, v, active, current }: { section: VisibleSection; v: View; active: boolean; current: NavItem | null }) {
  const [open, setOpen] = useState(false);
  const hot = section.items.some((i) => i.count?.(v)?.hot);
  return (
    <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
      <Link
        to={section.items[0].to}
        aria-label={section.label}
        aria-current={active ? 'page' : undefined}
        className={cn('relative grid size-11 place-items-center rounded-[12px] transition-colors duration-150', active ? 'bg-here text-on-here' : open ? 'bg-bg text-ink' : 'text-ink2 hover:bg-bg hover:text-ink')}
      >
        <Icon icon={section.icon} size={20} />
        {hot ? <span aria-hidden="true" className="absolute top-2 right-2 size-[7px] rounded-full bg-action shadow-[0_0_0_2px_#fff]" /> : null}
      </Link>
      {open ? (
        // The padding bridges the gap, so the pointer can cross from the icon to the list.
        <div className="absolute top-[-6px] left-full z-40 pl-2.5">
          <div className="flex max-h-[70vh] w-[206px] flex-col gap-px overflow-y-auto rounded-pop border border-line bg-white p-2 shadow-fly" onClick={() => setOpen(false)}>
            <div className="px-2.5 pt-1.5 pb-1.5 text-[10px] font-semibold tracking-[0.09em] text-ink3 uppercase">{section.label}</div>
            <SubLinks section={section} v={v} current={current} variant="fly" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function useFavourites(v: View): SavedView[] {
  // A view shared with everyone is still a view of a page: someone who cannot open the page is not shown it.
  return useMemo(() => sortBy(v.savedViews.filter((s) => s.pinned && canOpen(v, s.path)), (s) => (s.ownerId === v.me ? 0 : 1), (s) => s.position, (s) => s.name), [v]);
}

function Favourite({ view, v, folded }: { view: SavedView; v: View; folded: boolean }) {
  const location = useLocation();
  const now = useNow(60_000);
  const run = useAct();
  const on = isViewActive(view, location.pathname, location.search);
  const n = view.showCount ? countView(v, view, now) : null;
  const to = `${view.path}${view.query ? `?${view.query}` : ''}`;
  const mine = view.ownerId === v.me;
  const canRemove = mine || (view.visibility === 'everyone' && v.can('views.share'));
  const remove = async () => {
    if (await confirm({ title: `Remove “${view.name}”?`, body: mine ? 'It leaves your sidebar. The page and its data are not affected.' : 'It leaves everyone’s sidebar.', confirmLabel: 'Remove', danger: true })) await run(() => deleteView(view.id), 'View removed');
  };
  if (folded) {
    return (
      <Tooltip label={n != null ? `${view.name} · ${n}` : view.name} side="right">
        <Link to={to} aria-label={view.name} className={cn('relative grid h-9 w-11 place-items-center rounded-[10px] text-ink2 hover:bg-bg', on && 'bg-bg')}>
          <Star size={17} strokeWidth={1.7} fill={on ? 'var(--brand-here)' : 'none'} className="text-ink" />
          <span aria-hidden="true" className="absolute top-1.5 right-[9px] size-[7px] rounded-full shadow-[0_0_0_2px_#fff]" style={{ background: view.color }} />
        </Link>
      </Tooltip>
    );
  }
  return (
    <div className={cn('group relative flex h-8 flex-none items-center rounded-[9px] text-base transition-colors duration-150', on ? 'bg-bg font-semibold text-ink' : 'text-ink2 hover:bg-bg hover:text-ink')}>
      <Link to={to} className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[9px] pr-2 pl-[11px]" title={mine ? view.name : `${view.name} · shared by ${v.name(view.ownerId)}`}>
        <Star size={14} strokeWidth={1.7} fill={on ? 'var(--brand-here)' : 'none'} className="flex-none text-ink" />
        <span className="truncate">{view.name}</span>
        {n != null ? <span className="num ml-auto pl-1 text-2xs font-semibold text-ink3 group-hover:opacity-0 group-focus-within:opacity-0">{n}</span> : null}
      </Link>
      {canRemove ? (
        <button
          type="button"
          aria-label={`Remove ${view.name}`}
          onClick={remove}
          className="absolute right-1 grid size-6 place-items-center rounded-[6px] text-ink3 opacity-0 group-hover:opacity-100 hover:bg-line hover:text-ink focus-visible:opacity-100"
        >
          <Icon icon={Trash2} size={13} />
        </button>
      ) : null}
    </div>
  );
}

function UserCard({ v, folded, onDemo }: { v: View; folded: boolean; onDemo: () => void }) {
  const navigate = useNavigate();
  const st = useSessionState();
  const realUser = st.kind === 'ok' ? st.realUser : v.session.user;
  const acting = st.kind === 'ok' && st.acting;
  const seats = useMemo(() => membershipsOf(store.getState().tables, realUser.id).filter((s) => s.tenant.status === 'active'), [realUser.id, v.version]);
  const [password, setPassword] = useState(false);
  const live = isRemote();
  const items: MenuEntry[] = [
    isLive('/hr/people') && { label: 'My profile', icon: UserRound, onSelect: () => navigate(`/hr/people/${v.me}`) },
    live && { label: 'Change password', icon: KeyRound, onSelect: () => setPassword(true) },
    acting && { label: `Back to ${realUser.name.split(' ')[0]}`, icon: UserRound, onSelect: () => viewAs(null) },
    seats.length > 1 && 'separator',
    seats.length > 1 && { heading: 'Workspaces' },
    ...(seats.length > 1
      ? seats.map((s) => ({
          label: s.tenant.name,
          icon: Building2,
          checked: s.tenant.id === v.tenant.id,
          onSelect: () => {
            if (s.tenant.id === v.tenant.id) return;
            switchTenant(s.tenant.id);
            navigate('/');
          },
        }))
      : []),
    'separator',
    !live && realUser.platformAdmin && { label: 'Platform console', icon: ShieldCheck, onSelect: () => navigate('/platform') },
    !live && { label: 'Demo tools', icon: FlaskConical, hint: 'Ctrl .', onSelect: onDemo },
    'separator',
    {
      label: 'Sign out',
      icon: LogOut,
      onSelect: () => {
        signOut();
        navigate('/sign-in');
      },
    },
  ];
  // A group left empty takes its dividing line with it.
  const menu = items.filter((it, i, all) => {
    if (it !== 'separator') return true;
    const before = all.slice(0, i).filter(Boolean);
    const after = all.slice(i + 1).filter(Boolean);
    return before.length > 0 && before[before.length - 1] !== 'separator' && after.some((x) => x !== 'separator');
  });
  const person = v.session.user;
  const trigger = folded ? (
    <button type="button" aria-label={`${person.name}: account menu`} className="ui-press mt-1.5 rounded-full">
      <Avatar name={person.name} tone={person.tone} size={36} title="" />
    </button>
  ) : (
    <button type="button" className="mt-2 flex w-full items-center gap-2.5 rounded-[12px] bg-bg p-[9px] text-left transition-colors duration-150 hover:bg-kcol">
      <Avatar name={person.name} tone={person.tone} size={34} title="" />
      <span className="min-w-0 flex-1">
        <b className="block truncate text-base leading-[1.2] font-semibold">{person.name}</b>
        <span className="block truncate text-xs text-ink3">{v.session.member.title || v.session.role.name}</span>
      </span>
      <Icon icon={ChevronDown} size={14} strokeWidth={2} className="text-ink3" />
    </button>
  );
  return (
    <>
      <Menu trigger={trigger} items={menu} side="top" align={folded ? 'start' : 'end'} width={220} />
      {live ? <PasswordDialog open={password} onOpenChange={setPassword} /> : null}
    </>
  );
}

export interface SidebarProps {
  folded: boolean;
  onFold: (folded: boolean) => void;
  onDemo: () => void;
}

export function Sidebar({ folded, onFold, onDemo }: SidebarProps) {
  const v = useView();
  const location = useLocation();
  const [saving, setSaving] = useState(false);
  const sections = useMemo(() => visibleNav(v), [v]);
  const main = sections.filter((s) => s.key !== 'settings');
  const settings = sections.find((s) => s.key === 'settings');
  const current = useMemo(() => activeItem(sections.flatMap((s) => s.items), location.pathname), [sections, location.pathname]);
  const activeKey = current ? sections.find((s) => s.items.some((i) => i.to === current.to))?.key : undefined;
  const favourites = useFavourites(v);

  const handle = (
    <button
      type="button"
      aria-label={folded ? 'Open the sidebar' : 'Fold the sidebar'}
      aria-expanded={!folded}
      onClick={() => onFold(!folded)}
      className="ui-press absolute top-[25px] -right-[13px] z-10 grid size-[26px] place-items-center rounded-full border border-line bg-white text-ink2 shadow-raise hover:text-ink"
    >
      <Icon icon={folded ? ChevronsRight : ChevronsLeft} size={14} strokeWidth={2} />
    </button>
  );

  let body: ReactNode;
  if (folded) {
    body = (
      <>
        <Monogram v={v} />
        <nav aria-label="Main" className="mt-3.5 flex flex-col gap-1">
          {main.map((s) => (
            <FoldedSection key={s.key} section={s} v={v} active={s.key === activeKey} current={current} />
          ))}
        </nav>
        {favourites.length ? <div className="my-3 h-px w-7 bg-line" /> : null}
        <div className="flex min-h-0 flex-col items-center overflow-hidden">
          {favourites.slice(0, 6).map((f) => (
            <Favourite key={f.id} view={f} v={v} folded />
          ))}
        </div>
        <div className="flex-1" />
        {settings ? <FoldedSection section={settings} v={v} active={activeKey === 'settings'} current={current} /> : null}
        {isLive('/hr/attendance') ? <SidebarCheckIn folded /> : null}
        <UserCard v={v} folded onDemo={onDemo} />
      </>
    );
  } else {
    body = (
      <>
        <div className="mb-3.5 flex h-11 flex-none items-center gap-2.5 px-[9px]">
          <Wordmark v={v} />
          <span className="ml-auto text-[10px] font-semibold tracking-[0.08em] text-ink3 uppercase">Workspace</span>
        </div>
        <div className="-mx-1.5 flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5">
          <nav aria-label="Main" className="flex flex-none flex-col gap-0.5">
            {main.map((s) => {
              const on = s.key === activeKey;
              return (
                <div key={s.key} className="contents">
                  <Link
                    to={s.items[0].to}
                    aria-expanded={on}
                    className={cn('flex h-[38px] flex-none items-center gap-[11px] rounded-btn px-[11px] text-md transition-colors duration-150', on ? 'bg-here font-semibold text-on-here' : 'font-medium text-ink2 hover:bg-bg hover:text-ink')}
                  >
                    <Icon icon={s.icon} size={19} />
                    {s.label}
                    <Icon icon={on ? ChevronDown : ChevronRight} size={14} strokeWidth={2} className={cn('ml-auto', on ? 'text-on-here' : 'text-ink3')} />
                  </Link>
                  {on ? (
                    <div className="mt-1 mb-1.5 ml-[21px] flex flex-none flex-col gap-px border-l-[1.5px] border-line pl-2.5">
                      <SubLinks section={s} v={v} current={current} variant="open" />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>
          <div className="mt-4 mb-1.5 flex flex-none items-center justify-between px-[11px] text-[10px] font-semibold tracking-[0.09em] text-ink3 uppercase">
            <span>Favourite views</span>
            <Tooltip label="Save this page and its filters">
              <button type="button" aria-label="Save this page as a favourite view" onClick={() => setSaving(true)} className="-mr-1 grid size-5 place-items-center rounded-[6px] hover:bg-bg hover:text-ink">
                <Icon icon={Plus} size={13} strokeWidth={2} />
              </button>
            </Tooltip>
          </div>
          <div className="flex flex-none flex-col gap-px">
            {favourites.length ? favourites.map((f) => <Favourite key={f.id} view={f} v={v} folded={false} />) : <p className="px-[11px] pb-1 text-xs text-ink3">Filter any list, then save it here with the +.</p>}
          </div>
        </div>
        {settings ? (
          <nav aria-label="Settings" className="mt-2 flex flex-none flex-col gap-0.5">
            <Link
              to={settings.items[0].to}
              className={cn('flex h-[38px] items-center gap-[11px] rounded-btn px-[11px] text-md transition-colors duration-150', activeKey === 'settings' ? 'bg-here font-semibold text-on-here' : 'font-medium text-ink2 hover:bg-bg hover:text-ink')}
            >
              <Icon icon={Settings} size={19} />
              Settings
            </Link>
          </nav>
        ) : null}
        {isLive('/hr/attendance') ? <SidebarCheckIn folded={false} /> : null}
        <UserCard v={v} folded={false} onDemo={onDemo} />
      </>
    );
  }

  return (
    <aside className={cn('no-print relative z-[5] flex h-screen flex-none flex-col border-r border-line bg-white', folded ? 'w-[72px] items-center px-0 pt-4 pb-3.5' : 'w-[240px] px-3.5 pt-4 pb-3.5')}>
      {handle}
      {body}
      <SaveViewDialog open={saving} onOpenChange={setSaving} />
    </aside>
  );
}

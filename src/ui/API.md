# UI kit — API

Everything is imported from `@/ui`. Screens are built only from these; if something is missing, compose it from these and Tailwind classes rather than adding a second button or pill.

```tsx
import { Button, Card, Pill, Table, toast } from '@/ui';
import { Plus } from 'lucide-react';
```

## Ground rules

- **Mount once, at the root:** `<KitProvider today={today}>…</KitProvider>`. It hosts `confirm()`, `promptText()`, `toast()` and tooltips, and tells every calendar what "today" is. Do not also mount `ConfirmHost` or `Toaster`.
- **Stylesheet:** `import '@/styles/app.css'` once in the entry file.
- **Brand:** `applyBrand(tenant.brand)` whenever the tenant changes. Components read the brand through CSS variables; never hard-code `#E71C49`.
- **Icons** are `lucide-react` components passed as values: `icon={Plus}`, never `icon={<Plus />}`. To draw one yourself: `<Icon icon={Plus} size={16} />` (stroke 1.8).
- **Every component takes `className`.** It goes on the outermost element.
- **Values:** an empty single choice is `''` for `Select`, `DateInput`, `TimeInput`; `null` for `Combobox`, `MoneyInput`, `NumberInput`, `DurationInput`.
- **Colour means something.** `action` (crimson) = the one primary action on a screen, and anything late. `here` (yellow) = where you are. `focus` (purple) = today and chart ink. Never use colour as the only signal: a `Pill` always carries words.
- **Web only.** Put `className="desk"` on the shell root (min-width 1180px). Public pages (approval link, quotation, job application) leave it off.
- **Print:** mark the shell's chrome with `data-chrome` (hidden when printing), or use the class `no-print`. `print-page` breaks the page after an element.

### Tailwind tokens

| Kind | Classes |
| --- | --- |
| Brand roles (follow the tenant) | `bg-action text-on-action` · `bg-action-d` · `bg-action-tint` `bg-action-tint2` `text-action-ink` (late / wrong) · `bg-here text-on-here` · `bg-here-tint` `bg-here-wash` · `bg-focus text-on-focus` · `bg-focus-tint` · `bg-soft` `bg-soft-tint` `bg-soft-wash` `border-soft-line` · `text-ink` `bg-ink` |
| Fixed palette | `ink2` (secondary text) `ink3` (muted) `line` `line2` `bg` `card` `kcol` · `crimson` `crimson-d` `blush` `blush2` · `yellow` `butter` `amber` · `purple` `lilac` · `lav` `lav1` `lavink` · `mint` `green` `green-d` · `peach` `sky` `skyink` — as `bg-*`, `text-*`, `border-*` |
| Text sizes | `text-2xs` 10.5 · `text-xs` 11 · `text-sm` 12 · `text-base` 12.5 (rows, controls) · `text-md` 13.5 (card titles) · `text-lg` 15 · `text-xl` 20 (page title) · `text-2xl` 22 · `text-3xl` 30 (KPI) · `text-4xl` 34. Body is 13px. Weights: 400 / `font-medium` / `font-semibold` / `font-bold`. |
| Radii | `rounded-tag` 6 · `rounded-ctl` 9 · `rounded-btn` 10 · `rounded-kcard` 12 · `rounded-pop` 14 · `rounded-card` 16 · `rounded-modal` 20 |
| Shadows | `shadow-card` `shadow-raise` `shadow-fly` `shadow-pop` `shadow-drawer` `shadow-modal` |
| Utilities | `num` (tabular digits — use on every number in a column) · `h-sec` (small-caps group heading) · `ctl-focus` (an input's focus ring) · `desk` · `ui-press` (press feedback on a custom button) |

Spacing: page gutter 28px, gap between cards 16px (`gap-4`), card padding 18px.

---

## Setup

### `KitProvider`
`{ today?: ISODate; hosts?: boolean = true; children }`
```tsx
<KitProvider today={today}><App /></KitProvider>
```

### `applyBrand(brand, el?)`
`brand: Partial<{ action; ink; here; focus; soft }>` (hex strings; a non-hex value falls back to the default). Writes `--brand-*` on `el` (default `<html>`), and picks readable text for each (`--brand-on-*`). Pass an element to re-brand one subtree (a settings preview).
Also exported: `DEFAULT_BRAND`, `readableOn(color, ink?)`, `contrast(a, b)`, `luminance(hex)`, `isHexColor(s)`.

### `TONES`, `toneFor(name)`, `Tone`
`Tone = 'blush' | 'butter' | 'lav' | 'mint' | 'lilac' | 'peach' | 'sky'`. `TONES[tone]` is `[background, ink]`. `toneFor(name)` gives a steady tone for a name without one.

### `useToday(override?)` → `ISODate`
The KitProvider's today (else the machine's date). `systemToday()` is the fallback itself.

### `Icon`
`{ icon: IconType; size?: number = 16; strokeWidth?: number = 1.8; className? }` · `IconType` = any lucide-react icon.

---

## Buttons

### `Button`
`{ variant?: 'primary' | 'dark' | 'outline' | 'ghost' | 'soft' | 'danger' | 'here' = 'outline'; size?: 'md' | 'sm' | 'xs' = 'md'; icon?: IconType; iconRight?: IconType; loading?: boolean; …button props }` — `type` defaults to `"button"`.
Heights: md 38 · sm 34 (toolbars) · xs 28 (inside rows). `primary` once per screen. `danger` is always red. `here` is the yellow call to action on a dark block.
```tsx
<Button variant="primary" icon={Plus} onClick={add}>New lead</Button>
<Button type="submit" variant="dark" loading={saving}>Save</Button>
```

### `IconButton`
`{ icon: IconType; label: string; variant?: 'outline' | 'ghost' | 'dark' | 'soft' = 'outline'; size?: 'md' | 'sm' | 'xs'; badge?: boolean; tooltip?: boolean = true; loading?: boolean; …button props }` — `label` is the accessible name and the tooltip.
```tsx
<IconButton icon={Bell} label="Notifications" badge={unread > 0} />
```

### `LinkButton`
`{ icon?; iconRight?; tone?: 'ink' | 'muted' | 'action' = 'ink'; …button props }`
```tsx
<LinkButton iconRight={ArrowRight} onClick={open}>View plan</LinkButton>
```

### `buttonClass({ variant?, size?, className? })`, `linkClass({ tone?, className? })`
Class strings for a router link that should look like a button or a link.
```tsx
<Link to="/leads" className={buttonClass({ variant: 'outline', size: 'sm' })}>All leads</Link>
```

---

## Fields

### `Field`
`{ label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; labelRight?: ReactNode; className?; children }` — wraps **one** control. The control inside gets its `id`, `aria-describedby` and invalid state by itself; an `error` replaces the `hint`.
```tsx
<Field label="Phone" required error={errors.phone}><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
```

### `Input`
`{ invalid?: boolean; left?: ReactNode; right?: ReactNode; …input props (value, onChange(event), placeholder, type, disabled, autoFocus, ref…) }` — `className` styles the 36px box (set width there).
```tsx
<Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
```

### `Textarea`
`{ invalid?: boolean; rows?: number = 3; …textarea props }`

### `SearchInput`
`{ value: string; onChange: (value: string) => void; placeholder?: string = 'Search'; autoFocus?; onKeyDown?; 'aria-label'?; className? }` — 34px, 220px wide by default; Escape or the cross clears it.
```tsx
<SearchInput value={q} onChange={setQ} placeholder="Search name or phone" />
```

### `Select<T extends string>`
`{ value: T | ''; onChange: (value: T) => void; options: { value: T; label: string; disabled?: boolean }[]; placeholder?: string; disabled?; invalid?; size?: 'md' | 'sm' = 'md'; id?; name?; 'aria-label'?; className? }` — the native select. To offer "none", add `{ value: '', label: 'None' }`.
```tsx
<Select value={billing} onChange={setBilling} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'once', label: 'One time' }]} />
```

### `Combobox`
Searchable list in a popover; ↑ ↓ Home End Enter, Esc closes.
```ts
type ComboOption = { value: string; label: string; sub?: string; tone?: Tone | null; avatar?: boolean; dot?: string; disabled?: boolean; right?: ReactNode; keywords?: string };
```
Common props: `{ options: ComboOption[]; placeholder?: string = 'Choose'; searchable?: boolean (default: more than 7 options); clearable?: boolean; disabled?; invalid?; variant?: 'field' | 'chip' = 'field'; label?: string; icon?: IconType; renderOption?: (option, { selected, active }) => ReactNode; emptyText?: string; align?: 'start' | 'center' | 'end'; width?: number; id?; className? }`

- **Single** (default): `value: string | null | undefined`, `onChange: (value: string | null) => void` — `null` only when cleared.
- **`multiple`**: `value: string[]`, `onChange: (value: string[]) => void`; the list stays open.
- `avatar: true` draws an avatar from `label` + `tone`; `dot` draws a colour square (a board); `right` sits at the row's end (a "Fits / Tight / Over" pill).
- `variant="chip"` is a toolbar filter: shows `label`, then `Label: Value ×` once set. Give it `label` and usually `clearable`.
```tsx
<Combobox value={ownerId} onChange={setOwnerId} options={people} clearable placeholder="Unassigned" />
<Combobox multiple value={crewIds} onChange={setCrewIds} options={people} />
<Combobox variant="chip" label="Owner" value={owner} onChange={setOwner} options={people} clearable />
```

### `Checkbox`
`{ checked: boolean; onChange: (checked: boolean) => void; label?: ReactNode; indeterminate?: boolean; disabled?; id?; 'aria-label'?; className? }`

### `Switch`
`{ checked: boolean; onChange: (checked: boolean) => void; label?: ReactNode; disabled?; id?; 'aria-label'?; className? }`

### `Segmented<T extends string>`
`{ value: T; onChange: (value: T) => void; options: { value: T; label: ReactNode; count?: number; dot?: string; disabled?: boolean }[]; size?: 'md' | 'sm' = 'md'; 'aria-label'?; className? }` — one of a few, all visible; the chosen one is ink.
```tsx
<Segmented value={view} onChange={setView} options={[{ value: 'all', label: 'All', count: 248 }, { value: 'new', label: 'New', count: 86 }]} />
```

### `NumberInput`
`{ value: number | null; onChange: (value: number | null) => void; min?; max?; decimals?: number = 0; …Input props }`

### `MoneyInput`
`{ value: number | null; onChange: (value: number | null) => void; currency: 'INR' | 'GBP' | 'AED'; …Input props }` — major units, two decimals at most, never negative; shows the sign and groups digits on blur.
```tsx
<MoneyInput value={amount} onChange={setAmount} currency={lead.currency} />
```

### `DurationInput`
`{ value: number | null /* minutes */; onChange: (minutes: number | null) => void; max?: number; …Input props }` — shows "1h 30m"; accepts "1h 30m", "1h30", "1.5h", "90", "90m", "45 min", "1:30" (a bare number is minutes). Commits on Enter or blur; nonsense puts the old value back. `parseDuration(text)` is exported.

### `TimeInput`
`{ value: string /* 'HH:MM' or '' */; onChange: (value: string) => void; …Input props }`

### `parseNumber(text)` → `number | null`
Strips grouping and symbols: `"₹1,23,456.5"` → `123456.5`.

---

## Dates

### `DateInput`
`{ value: ISODate | ''; onChange: (value: ISODate | '') => void; min?: ISODate; max?: ISODate; placeholder?: string = 'Pick a date'; clearable?: boolean; disabled?; invalid?; variant?: 'field' | 'chip' = 'field'; label?: string; today?: ISODate; id?; className? }` — popover calendar, Monday first, today marked in the focus colour; arrow keys walk the days, PageUp/PageDown the months.
```tsx
<Field label="Due date"><DateInput value={dueOn} onChange={setDueOn} min={today} /></Field>
```

### `MonthPicker`
`{ value: MonthKey; onChange: (value: MonthKey) => void; min?: MonthKey; max?: MonthKey; today?: ISODate; jump?: boolean = true; className? }` — `‹ November 2026 ›`; the name opens a year grid; a "This month" button appears beside it whenever another month is on show.
```tsx
<MonthPicker value={month} onChange={setMonth} />
```

### `DateRangePicker`
`{ value: RangeValue; onChange: (value: RangeValue) => void; presets?: RangePreset[]; label?: string; min?; max?; today?: ISODate; align?; className? }` with `RangeValue = { from: ISODate; to: ISODate; preset?: RangePreset }`.
Choosing a preset returns `{ ...presetRange(preset, today), preset }`; two clicks on the calendar return `{ from, to }` with no preset. Default presets: today, this_week, this_month, last_month, last_30, this_year. Keep `preset` in the URL and re-resolve it with `presetRange` so "This month" keeps moving with today.
Also exported: `PRESET_LABEL`, `rangeLabel(value)`.
```tsx
<DateRangePicker label="Created" value={range} onChange={setRange} />
```

---

## Showing things

### `Pill`
`{ tone?: 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'pur' | 'sky' | 'yellow' | 'ink' = 'neutral'; dot?: boolean; icon?: IconType; square?: boolean; children; …span props }` — 22px. `bad` follows the action colour (late, overdue, over).
```tsx
<Pill tone="bad" icon={TriangleAlert}>Overdue · 16 Nov</Pill>
```

### `Tag` — `{ children; …span props }` · 20px grey chip for a service or type.
### `Kbd` — `{ children }` · a key hint.
### `Dot` — `{ color: string; size?: number = 8; round?: boolean; className? }` · a board's colour.
### `BoardChip` — `{ color: string; children; className? }` · dot + name.
### `DueChip` — `{ tone?: 'none' | 'ok' | 'warn' | 'bad' = 'none'; icon?: IconType; children; className? }` · the squared due chip on a card (matches `dueState().tone` in the domain).

### `Avatar`
`{ name: string | null | undefined; tone?: Tone | null; size?: 'xs' | 'sm' | 'md' | 'lg' | number = 'md'; src?: string | null; shape?: 'circle' | 'square' = 'circle'; title?: string; className? }` — sizes 20 / 24 / 28 / 36. No name draws the dashed "nobody" avatar. `shape="square"` is a client badge (one letter).

### `AvatarStack`
`{ people: { name: string; tone?: Tone | null }[]; max?: number = 4; size?: AvatarSize | number = 'sm'; className? }`

### `Who`
`{ name: string | null | undefined; sub?: ReactNode; tone?: Tone | null; size?; shape?: 'circle' | 'square'; empty?: string = 'Unassigned'; className? }` — avatar, name, quieter second line.
```tsx
<Who name={lead.name} sub={lead.company} />
```

### `Card`
`{ pad?: boolean | 'sm' = true; className?; …div props }` — white, radius 16, hairline. `pad={false}` for a card that holds a `Table` or `ListRow`s.

### `CardHeader`
`{ title: ReactNode; sub?: ReactNode; action?: ReactNode; className? }` — in a `pad={false}` card add `className="px-[18px] pt-[18px]"`.

### `Stat`
`{ label: ReactNode; value: ReactNode; suffix?: ReactNode; sub?: ReactNode; delta?: { value: string; dir: 'up' | 'down' | 'flat'; good?: boolean }; tone?: 'plain' | 'blush' | 'butter' | 'lav' | 'mint' | 'lilac' | 'peach' | 'sky' = 'plain'; icon?: IconType; onClick?: () => void; children?: ReactNode; className? }` — `value` is already formatted. `delta.good` says whether that direction is good news (default: up is good). `children` sit at the bottom right (a pill, a sparkline).
```tsx
<Stat tone="blush" icon={Users} label="New leads" value="86" delta={{ value: '12%', dir: 'up' }} sub="vs October" />
```
`Delta` (`{ value, dir, good? }`) is exported for use on its own.

### `StatStrip`
`{ items: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'bad' }[]; className? }` — several quiet figures in one card.

### `Progress`
`{ value: number; max: number; tone?: 'ink' | 'action' | 'focus' | 'ok' | 'warn' | 'bad' | 'soft' = 'focus'; color?: string; track?: string; marker?: number | null /* 0–1 */; label?: string; thin?: boolean; className? }` — never passes 100%. `marker` draws the pace tick ("where it should be today"). It is `flex-1`: put it in a flex row.
```tsx
<Progress value={book.delivered} max={book.planned} color={board.color} track={board.tint} marker={monthElapsed(month, today)} label="Deliverables done" />
```

### `Meter`
`{ value: number; max: number; tone?: BarTone; label?: string; thin?: boolean; className? }` — load against capacity. Past `max` the bar keeps going: the excess is drawn in the action colour beyond a tick. Amber from 90%.
```tsx
<Meter value={load.minutes} max={capacity.minutes} label={`${name}'s load`} />
```

### `Spinner` — `{ size?: number = 16; label?: string = 'Loading'; className? }`
### `Skeleton` — `{ className?; style? }` · a grey line; size it with `w-*` / `h-*`.

### `EmptyState`
`{ icon?: IconType; title: ReactNode; body?: ReactNode; action?: ReactNode; compact?: boolean; className? }`
```tsx
<EmptyState title="No leads match these filters" body="Take a filter off, or add the lead." action={<Button variant="primary" icon={Plus}>New lead</Button>} />
```

### `NoAccess`
`{ what?: string; body?: ReactNode; action?: ReactNode; className? }` — "You do not have access to {what}".
```tsx
if (!can('invoices.view')) return <NoAccess what="invoices" />;
```

### `Banner`
`{ tone?: 'neutral' | 'info' | 'ok' | 'warn' | 'bad' = 'info'; title?: ReactNode; children?: ReactNode; action?: ReactNode; icon?: IconType; className? }`

### `ErrorBoundary`
`{ fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode); onError?: (error, info) => void; resetKeys?: unknown[]; children }` — pass the route path in `resetKeys`.

---

## Page structure

### `PageHeader` and `PageHeaderSlot`
`PageHeader { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode; className? }`
`PageHeaderSlot { part: 'title' | 'actions'; className? }`
The shell puts `<PageHeaderSlot part="title" />` and `<PageHeaderSlot part="actions" />` in its top bar (title at the left; actions between the search box and the bell). A page renders `<PageHeader>` and its title and buttons appear up there, as in the concept. Without slots it draws in place. `children` always render in the page.
```tsx
<PageHeader title="All leads" sub="248 leads · 86 new this month" actions={<Button variant="primary" icon={Plus}>New lead</Button>} />
```

### `Tabs<T extends string>`
`{ value: T; onChange: (value: T) => void; tabs: { value: T; label: ReactNode; count?: number; icon?: IconType; disabled?: boolean }[]; 'aria-label'?; className? }` — underlined; for the sections of one thing. Renders the tab bar only: show the panel yourself.

### `Toolbar` — `{ children; …div props }` · the wrapping row of filters. `Spacer` (no props) pushes what follows to the far end.

### `FilterChip`
`{ label: string; value?: ReactNode; onClear?: () => void; active?: boolean; onClick?: () => void; icon?: IconType; dashed?: boolean; chevron?: boolean; disabled?; className? }` — 34px. With a `value` it reads `Label: Value` in the active tint. For a chip that opens a list, use `Combobox variant="chip"`; for a date, `DateInput variant="chip"`.

### `SectionLabel` — `{ children; action?: ReactNode; className? }` · small-caps heading over a group.

### `Collapsible`
`{ title: ReactNode; right?: ReactNode; defaultOpen?: boolean = true; open?: boolean; onOpenChange?: (open) => void; className?; children }`

### `GroupHeader` — `{ children; tone?: 'bad'; count?: number; action?: ReactNode; className? }` · the grey band naming a group of rows ("OVERDUE 3").
### `ListRow` — `{ onClick?: () => void; done?: boolean; selected?: boolean; …div props }` · a 56px row of a list that is not a table.

### `Checklist`, `ChecklistItem`
`Checklist { children; className? }` · `ChecklistItem { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; onRemove?: () => void; disabled?; className? }`

### `DL`
`{ items: ({ label: ReactNode; value: ReactNode; wide?: boolean } | false | null | undefined)[]; cols?: 1 | 2 | 3 = 2; className? }` — label/value pairs, as in a drawer.

### `Timeline`
`{ items: { title: ReactNode; meta?: ReactNode; body?: ReactNode; tone?: 'ok' | 'bad' | 'muted' }[]; className? }` — a history, newest first.

### `KColumn`, `KCard`
`KColumn { title: ReactNode; count?: number; color?: string; action?: ReactNode; over?: boolean; …div props }` · `KCard { selected?: boolean; dragging?: boolean; onClick?; …div props }` — presentation only; `ref`, `style` and listeners pass through, so wire `@dnd-kit` straight onto them (`<KCard ref={setNodeRef} style={style} {...attributes} {...listeners}>`). Give the board a fixed height: a column scrolls its own cards.

---

## Tables

```tsx
const { sorted, sort, onSort } = useSort(rows, { name: (r) => r.name, value: (r) => r.value }, { key: 'name', dir: 'asc' });
const pg = usePaged(sorted, 25);
<Card pad={false}>
  <Table>
    <THead><tr>
      <Th sortKey="name" sort={sort} onSort={onSort}>Lead</Th>
      <Th sortKey="value" sort={sort} onSort={onSort} width={140} align="right">Value</Th>
    </tr></THead>
    <TBody>
      {pg.rows.map((r) => (
        <Tr key={r.id} onClick={() => open(r.id)} selected={r.id === openId}>
          <Td><Who name={r.name} sub={r.company} /></Td>
          <Td num align="right">{fmtMoney(r.value, r.currency)}</Td>
        </Tr>
      ))}
    </TBody>
  </Table>
  <Pagination {...pg.props} noun="leads" />
</Card>
```

- `Table { fixed?: boolean = true; …table props }` — fixed layout: give columns a `width` on `Th`; the rest share what is left; cells cut text with an ellipsis.
- `THead`, `TBody` — plain wrappers. Use a plain `<tr>` in the head.
- `Tr { onClick?: () => void; selected?: boolean; …tr props }` — a clickable row is focusable and opens on Enter. A click on a button, link, input or `[data-row-stop]` inside it does **not** open the row.
- `Th { sortKey?: string; sort?: SortState | null; onSort?: (key: string) => void; align?: 'left' | 'right' | 'center'; width?: number | string; …th props }`
- `Td { align?; num?: boolean; wrap?: boolean; …td props }` — 50px rows; `num` = tabular digits; `wrap` lets text wrap.
- `useSort<T>(rows, columns: Record<string, (row: T) => string | number | null | undefined>, initial?: SortState | null)` → `{ sorted: T[]; sort: SortState | null; onSort(key); setSort(s) }` — `SortState = { key: string; dir: 'asc' | 'desc' }`. Case-blind, blanks last, stable.
- `usePaged<T>(rows, pageSize = 25)` → `{ rows: T[]; page: number; setPage(p); props: PaginationProps }`
- `Pagination { page: number /* 1-based */; pageSize: number; total: number; onPage: (page: number) => void; noun?: string; children?: ReactNode; className? }`
- `EmptyState` goes in place of the table when there are no rows.

---

## Overlays

### `Dialog`
`{ open: boolean; onOpenChange: (open: boolean) => void; title: ReactNode; description?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' = 'md'; footer?: ReactNode; onSubmit?: () => void; dismissible?: boolean = true; className?; children }` — widths 420 / 520 / 720 / 960. With `onSubmit` the body and footer are one form: Enter submits and a `type="submit"` button in `footer` works. `dismissible={false}` ignores Escape and outside clicks.
```tsx
<Dialog open={open} onOpenChange={setOpen} title="New lead" onSubmit={save}
  footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>Add lead</Button></>}>
  …fields…
</Dialog>
```

### `Drawer`
`{ open: boolean; onOpenChange: (open: boolean) => void; title: ReactNode; sub?: ReactNode; width?: number = 480; headerRight?: ReactNode; headerBelow?: ReactNode; footer?: ReactNode; onSubmit?: () => void; dismissible?: boolean = true; pad?: boolean = true; className?; children }` — the right-hand panel. The body is a column with 18px gaps and scrolls; `pad={false}` for a body that lays out its own sections. Closes on Escape and on the backdrop.
```tsx
<Drawer open={!!leadId} onOpenChange={(o) => !o && close()} title={lead.name} sub={lead.company} headerRight={<Pill tone="info">New</Pill>} footer={<Button variant="primary">Send quotation</Button>}>…</Drawer>
```

### `Popover`
`{ trigger: ReactElement; children: ReactNode | (({ close }) => ReactNode); align?: 'start' | 'center' | 'end' = 'start'; side?: 'top' | 'right' | 'bottom' | 'left' = 'bottom'; open?: boolean; onOpenChange?: (open) => void; width?: number; pad?: boolean = true; className? }` — the trigger must be one element that takes a ref (a `Button`).
```tsx
<Popover trigger={<Button icon={Star}>Save view</Button>} width={320}>{({ close }) => <SaveViewForm onDone={close} />}</Popover>
```

### `Menu`
`{ trigger: ReactElement; items: MenuEntry[]; align?: 'start' | 'center' | 'end' = 'end'; side?; width?: number }` with
`MenuEntry = { label: string; icon?: IconType; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string; checked?: boolean } | 'separator' | { heading: string } | false | null | undefined` — falsy entries are skipped, so `can && { … }` works.
```tsx
<Menu trigger={<IconButton icon={Ellipsis} label="More" variant="ghost" />} items={[{ label: 'Edit', icon: Pencil, onSelect: edit }, 'separator', canDelete && { label: 'Delete', icon: Trash2, danger: true, onSelect: remove }]} />
```

### `Tooltip`
`{ label: ReactNode; children: ReactElement; side?: 'top' | 'right' | 'bottom' | 'left' = 'top'; align? }` — an empty label renders the child alone. `IconButton` already has one.

### `confirm(options)` → `Promise<boolean>`
`{ title: string; body?: ReactNode; confirmLabel?: string = 'Confirm'; cancelLabel?: string = 'Cancel'; danger?: boolean }` — false on cancel, Escape or an outside click.
```tsx
if (!(await confirm({ title: 'Delete this lead?', body: 'Its follow-ups go too.', confirmLabel: 'Delete', danger: true }))) return;
```

### `promptText(options)` → `Promise<string | null>`
`{ title: string; label: string; body?: ReactNode; placeholder?: string; initial?: string; required?: boolean; multiline?: boolean; confirmLabel?: string = 'Save'; danger?: boolean }` — the trimmed text; `null` when cancelled.
```tsx
const reason = await promptText({ title: 'Drop this task', label: 'Why', required: true, multiline: true, confirmLabel: 'Drop task', danger: true });
if (reason == null) return;
```

### `toast`
Sonner's own: `toast('Saved')`, `toast.success('Lead added', { description })`, `toast.error('Could not save', { description: err.message })`, `toast.promise(p, { loading, success, error })`.

---

## Patterns

- **A list page:** `PageHeader` → `Segmented` (status counts) → `Toolbar` (`SearchInput`, chip `Combobox`es, `DateRangePicker`, `Spacer`, Save view, export `IconButton`) → `Card pad={false}` with `Table` + `Pagination`, or `EmptyState`.
- **A refused page:** return `<NoAccess what="…" />` in place of the page body.
- **A form in a dialog or drawer:** `onSubmit` on the overlay, `Field` around each control, errors from validation into `Field error`, a `type="submit"` primary button in `footer` with `loading`.
- **Money and counts:** format with `fmtMoney` / `fmtNum` from `@/lib/money` and add `num`.
- **Late:** `Pill tone="bad"` / `DueChip tone="bad"` with words ("2 days late"), never a red dot alone.
- **Unassigned:** `<Avatar name={null} />` or `<Who name={null} />`.

import { useState, type ReactNode } from 'react';
import { ArrowRight, Bell, Briefcase, CalendarDays, ChevronDown, Clock, Copy, Download, Eye, Pencil, Plus, Send, Star, Trash2, TriangleAlert, Users, Zap } from 'lucide-react';
import { presetRange, type ISODate, type MonthKey } from '@/lib/dates';
import { fmtMoney } from '@/lib/money';
import {
  Avatar,
  AvatarStack,
  Banner,
  BoardChip,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Checklist,
  ChecklistItem,
  Collapsible,
  Combobox,
  DateInput,
  DateRangePicker,
  DEFAULT_BRAND,
  Dialog,
  DL,
  Dot,
  Drawer,
  DueChip,
  DurationInput,
  EmptyState,
  ErrorBoundary,
  Field,
  FilterChip,
  GroupHeader,
  Icon,
  IconButton,
  Input,
  KCard,
  KColumn,
  Kbd,
  LinkButton,
  ListRow,
  Menu,
  Meter,
  MoneyInput,
  MonthPicker,
  NoAccess,
  NumberInput,
  PageHeader,
  Pagination,
  Pill,
  Popover,
  Progress,
  SearchInput,
  SectionLabel,
  Segmented,
  Select,
  Skeleton,
  Spacer,
  Spinner,
  Stat,
  StatStrip,
  Switch,
  Table,
  Tabs,
  Tag,
  TBody,
  Td,
  Textarea,
  Th,
  THead,
  TimeInput,
  Timeline,
  Toolbar,
  Tooltip,
  Tr,
  Who,
  applyBrand,
  confirm,
  promptText,
  toast,
  usePaged,
  useSort,
  useToday,
  type BrandColors,
  type RangeValue,
} from './index';

// Invented people and clients, for looks only.
const PEOPLE = [
  { value: 'u1', label: 'Aisha Rahman', sub: 'Operations head', tone: 'lilac' as const, avatar: true },
  { value: 'u2', label: 'Rahul Das', sub: 'Sales lead', tone: 'sky' as const, avatar: true },
  { value: 'u3', label: 'Sneha Krishnan', sub: 'Senior designer', tone: 'lav' as const, avatar: true, right: <Pill tone="ok">Fits</Pill> },
  { value: 'u4', label: 'Dev Prakash', sub: 'Video editor', tone: 'butter' as const, avatar: true, right: <Pill tone="bad">Over</Pill> },
  { value: 'u5', label: 'Hiba Nazar', sub: 'Copywriter', tone: 'blush' as const, avatar: true, right: <Pill tone="warn">Tight</Pill> },
  { value: 'u6', label: 'Meera Thomas', sub: 'Creative lead', tone: 'peach' as const, avatar: true },
  { value: 'u7', label: 'Anjali Nair', sub: 'Designer', tone: 'mint' as const, avatar: true, disabled: true },
  { value: 'u8', label: 'Faris Ali', sub: 'Social media lead', tone: 'blush' as const, avatar: true },
];
const BOARDS = [
  { value: 'design', label: 'Design', dot: '#6F5BE8' },
  { value: 'social', label: 'Social media', dot: '#D6409F' },
  { value: 'video', label: 'Video', dot: '#E0A100' },
  { value: 'posters', label: 'Posters', dot: '#12A594' },
];
const ROWS = [
  { id: 1, name: 'Fathima Rasheed', company: 'Zaytoon Bakes', source: 'Instagram', status: 'New', value: 35000 },
  { id: 2, name: 'Arun Menon', company: 'Kadavu Resorts', source: 'Referral', status: 'Proposal sent', value: 80000 },
  { id: 3, name: 'Nikhil Varma', company: 'Northgate Builders', source: 'Website form', status: 'New', value: 120000 },
  { id: 4, name: 'Reshma Paul', company: 'Nila Jewels', source: 'Instagram', status: 'Discovery call', value: 60000 },
  { id: 5, name: 'Hana Siddique', company: 'Urban Thread', source: 'Instagram', status: 'Won', value: 40000 },
  { id: 6, name: 'Thomas Kurian', company: 'Lumen Eye Care', source: 'Website form', status: 'Lost', value: null },
  { id: 7, name: 'Vivek Nambiar', company: 'Brew & Bean', source: 'WhatsApp', status: 'New', value: 20000 },
];
const STATUS_TONE: Record<string, 'info' | 'pur' | 'sky' | 'ok' | 'neutral'> = { New: 'info', 'Proposal sent': 'pur', 'Discovery call': 'sky', Won: 'ok', Lost: 'neutral' };

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {note ? <p className="text-sm text-ink2">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-wrap items-center gap-2.5 ${className ?? ''}`}>{children}</div>;
}

function Bomb(): ReactNode {
  throw new Error('A sample error, thrown on purpose');
}

export default function Gallery() {
  const today = useToday();
  const [brand, setBrand] = useState<BrandColors>(DEFAULT_BRAND);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [select, setSelect] = useState<'' | 'monthly' | 'once'>('');
  const [owner, setOwner] = useState<string | null>('u2');
  const [board, setBoard] = useState<string | null>(null);
  const [crew, setCrew] = useState<string[]>(['u3', 'u4']);
  const [chipOwner, setChipOwner] = useState<string | null>(null);
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);
  const [seg, setSeg] = useState<'today' | 'week' | 'month'>('month');
  const [money, setMoney] = useState<number | null>(35000);
  const [mins, setMins] = useState<number | null>(90);
  const [time, setTime] = useState('09:30');
  const [count, setCount] = useState<number | null>(12);
  const [date, setDate] = useState<ISODate | ''>('');
  const [month, setMonth] = useState<MonthKey>(today.slice(0, 7));
  const [range, setRange] = useState<RangeValue>(() => ({ ...presetRange('this_month', today), preset: 'this_month' }));
  const [tab, setTab] = useState<'overview' | 'deliverables' | 'billing'>('overview');
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [selectedRow, setSelectedRow] = useState<number | null>(2);
  const [list, setList] = useState([
    { id: 'a', text: 'Collect product photos', done: true },
    { id: 'b', text: 'Write the caption', done: false },
    { id: 'c', text: 'Send for approval', done: false },
  ]);
  const [boom, setBoom] = useState(false);
  const [answer, setAnswer] = useState('');

  const { sorted, sort, onSort } = useSort(ROWS, { name: (r) => r.name, source: (r) => r.source, status: (r) => r.status, value: (r) => r.value }, { key: 'name', dir: 'asc' });
  const pg = usePaged(sorted, 5);

  const rebrand = (b: BrandColors) => {
    setBrand(b);
    applyBrand(b);
  };

  return (
    <div className="desk mx-auto flex max-w-[1240px] flex-col gap-10 px-8 py-8">
      <PageHeader
        title="UI kit"
        sub="Every component the workspace is built from, in its states"
        actions={
          <>
            <Segmented
              aria-label="Brand"
              size="sm"
              value={brand.action === DEFAULT_BRAND.action ? 'reform' : 'other'}
              onChange={(v) => rebrand(v === 'reform' ? DEFAULT_BRAND : { action: '#1F6FEB', ink: '#14213D', here: '#9BE564', focus: '#0B4F6C', soft: '#8FD3FE' })}
              options={[
                { value: 'reform', label: 'Concept brand' },
                { value: 'other', label: 'Another tenant' },
              ]}
            />
            <Button variant="primary" icon={Plus} onClick={() => toast.success('Lead added', { description: 'Fathima Rasheed · Zaytoon Bakes' })}>
              New lead
            </Button>
          </>
        }
      />

      <Section title="Buttons" note="Crimson is the one primary action on a screen. Everything else is quiet.">
        <Row>
          <Button variant="primary" icon={Plus}>
            Primary
          </Button>
          <Button variant="dark">Dark</Button>
          <Button variant="outline" icon={Download}>
            Outline
          </Button>
          <Button variant="soft">Soft</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon={Trash2}>
            Danger
          </Button>
          <Button variant="here" iconRight={ArrowRight}>
            Open today's work
          </Button>
        </Row>
        <Row>
          <Button size="sm" variant="primary">
            Small
          </Button>
          <Button size="sm">Small outline</Button>
          <Button size="xs">Extra small</Button>
          <Button loading variant="dark">
            Saving
          </Button>
          <Button disabled>Disabled</Button>
          <IconButton icon={Bell} label="Notifications" badge />
          <IconButton icon={Pencil} label="Edit" size="sm" />
          <IconButton icon={Copy} label="Copy link" size="xs" variant="ghost" />
          <LinkButton iconRight={ArrowRight}>View plan</LinkButton>
          <LinkButton tone="muted">Clear all</LinkButton>
        </Row>
      </Section>

      <Section title="Fields">
        <Card>
          <div className="grid grid-cols-3 gap-x-5 gap-y-4">
            <Field label="Name" required hint="As the client writes it">
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Fathima Rasheed" />
            </Field>
            <Field label="Phone" error="This number already belongs to another lead.">
              <Input defaultValue="98470 12345" />
            </Field>
            <Field label="Billing">
              <Select
                value={select}
                onChange={setSelect}
                placeholder="Choose how it bills"
                options={[
                  { value: 'monthly', label: 'Monthly retainer' },
                  { value: 'once', label: 'One time' },
                ]}
              />
            </Field>
            <Field label="Owner">
              <Combobox value={owner} onChange={setOwner} options={PEOPLE} clearable placeholder="Unassigned" />
            </Field>
            <Field label="Board">
              <Combobox value={board} onChange={setBoard} options={BOARDS} placeholder="Choose a board" />
            </Field>
            <Field label="Crew" hint="Pick as many as are going">
              <Combobox multiple value={crew} onChange={setCrew} options={PEOPLE} placeholder="Nobody yet" />
            </Field>
            <Field label="Value">
              <MoneyInput value={money} onChange={setMoney} currency="INR" />
            </Field>
            <Field label="Estimate" hint={`${mins ?? 0} minutes`}>
              <DurationInput value={mins} onChange={setMins} />
            </Field>
            <Field label="Publish at">
              <TimeInput value={time} onChange={setTime} />
            </Field>
            <Field label="Posts a month">
              <NumberInput value={count} onChange={setCount} min={0} max={99} />
            </Field>
            <Field label="Due date">
              <DateInput value={date} onChange={setDate} clearable />
            </Field>
            <Field label="Disabled">
              <Input disabled value="Cannot be changed" readOnly />
            </Field>
            <Field label="Notes" className="col-span-3">
              <Textarea placeholder="What did they ask for?" />
            </Field>
          </div>
          <Row className="mt-5">
            <Checkbox checked={checked} onChange={setChecked} label="Bill with GST" />
            <Checkbox checked={false} onChange={() => {}} indeterminate label="Some selected" />
            <Checkbox checked onChange={() => {}} disabled label="Locked" />
            <Switch checked={on} onChange={setOn} label="Pin to the sidebar" />
            <Switch checked={false} onChange={() => {}} disabled label="Off and locked" />
          </Row>
        </Card>
      </Section>

      <Section title="Filters, time and views" note="Yellow is where you are, purple is today.">
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Search name or phone" />
          <Combobox variant="chip" label="Owner" value={chipOwner} onChange={setChipOwner} options={PEOPLE} clearable />
          <Combobox variant="chip" label="Board" multiple value={[]} onChange={() => {}} options={BOARDS} />
          <FilterChip label="Source" value="Instagram" onClear={() => {}} />
          <FilterChip label="Filter" dashed onClick={() => {}} />
          <DateRangePicker label="Created" value={range} onChange={setRange} />
          <DateInput variant="chip" label="Due" value={date} onChange={setDate} clearable />
          <Spacer />
          <Button size="sm" icon={Star}>
            Save view
          </Button>
          <IconButton size="sm" icon={Download} label="Export" />
        </Toolbar>
        <Row>
          <MonthPicker value={month} onChange={setMonth} />
          <Segmented
            aria-label="Period"
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'week', label: 'This week' },
              { value: 'month', label: 'This month' },
            ]}
          />
          <Segmented
            aria-label="Status"
            value="new"
            onChange={() => {}}
            options={[
              { value: 'all', label: 'All', count: 248 },
              { value: 'new', label: 'New', count: 86 },
              { value: 'won', label: 'Won', count: 9 },
              { value: 'design', label: 'Design', dot: '#6F5BE8' },
            ]}
          />
        </Row>
        <Tabs
          aria-label="Client"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'overview', label: 'Overview', icon: Eye },
            { value: 'deliverables', label: 'Deliverables', count: 24 },
            { value: 'billing', label: 'Billing' },
          ]}
        />
      </Section>

      <Section title="Pills, tags and people" note="A pill always carries words: colour is never the only signal.">
        <Row>
          <Pill>Neutral</Pill>
          <Pill tone="info">New</Pill>
          <Pill tone="ok" dot>
            On pace
          </Pill>
          <Pill tone="warn" icon={Clock}>
            Today, 4:00 PM
          </Pill>
          <Pill tone="bad" icon={TriangleAlert}>
            Overdue · 16 Nov
          </Pill>
          <Pill tone="pur">Proposal sent</Pill>
          <Pill tone="sky">Discovery call</Pill>
          <Pill tone="yellow">Here</Pill>
          <Pill tone="ink" square>
            Today
          </Pill>
          <Tag>Social media</Tag>
          <Tag>Posters</Tag>
          <DueChip>Fri 20 Nov</DueChip>
          <DueChip tone="warn">Today</DueChip>
          <DueChip tone="bad">2 days late</DueChip>
          <DueChip tone="ok">Done</DueChip>
          <BoardChip color="#6F5BE8">Design</BoardChip>
          <Dot color="#D6409F" />
          <Kbd>/</Kbd>
        </Row>
        <Row>
          <Avatar name="Aisha Rahman" tone="lilac" size="xs" />
          <Avatar name="Rahul Das" tone="sky" size="sm" />
          <Avatar name="Sneha Krishnan" tone="lav" />
          <Avatar name="Dev Prakash" tone="butter" size="lg" />
          <Avatar name={null} />
          <Avatar name="Zaytoon Bakes" tone="butter" shape="square" size={26} />
          <AvatarStack people={PEOPLE.map((p) => ({ name: p.label, tone: p.tone }))} max={4} />
          <Who name="Meera Thomas" sub="Creative lead" tone="peach" />
          <Who name="Kadavu Resorts" sub="Hospitality" tone="mint" shape="square" size={26} />
          <Who name={null} sub="Nobody owns this yet" />
        </Row>
      </Section>

      <Section title="Numbers">
        <div className="grid grid-cols-4 gap-4">
          <Stat tone="blush" icon={Users} label="New leads" value="86" delta={{ value: '12%', dir: 'up' }} sub="vs October" />
          <Stat tone="butter" icon={Clock} label="Follow-ups today" value="14" sub="6 done so far">
            <Pill tone="bad" icon={TriangleAlert}>
              5 overdue
            </Pill>
          </Stat>
          <Stat tone="lav" icon={Zap} label="Deliverables done" value="198" suffix="/ 340" sub="58% · on pace" />
          <Stat tone="mint" icon={Briefcase} label="Active clients" value="28" delta={{ value: '2', dir: 'down', good: false }} sub="since last month" onClick={() => toast('Opens the client list')} />
        </div>
        <div className="grid grid-cols-4 gap-4">
          <Stat label="Collected" value={fmtMoney(1845000)} delta={{ value: '4%', dir: 'flat' }} sub="this month" />
          <Stat label="Owed" value={fmtMoney(412000)} sub="3 invoices overdue" />
          <StatStrip
            className="col-span-2"
            items={[
              { label: 'Planned', value: 24 },
              { label: 'Done', value: 9, tone: 'ok' },
              { label: 'In progress', value: 11 },
              { label: 'Late', value: 4, tone: 'bad', sub: 'should be at 14 by today' },
            ]}
          />
        </div>
        <Card>
          <CardHeader title="Deliverables by board" sub="The tick is where each board should be today" action={<LinkButton iconRight={ArrowRight}>Delivery</LinkButton>} />
          <div className="flex flex-col gap-4">
            {[
              { n: 'Design', c: '#6F5BE8', bg: '#ECEAFF', v: 52, m: 90, p: 'ok' as const },
              { n: 'Social media', c: '#D6409F', bg: '#FCE6F3', v: 74, m: 120, p: 'ok' as const },
              { n: 'Video', c: '#E0A100', bg: '#FFF2C7', v: 22, m: 48, p: 'bad' as const },
            ].map((b) => (
              <div key={b.n} className="flex items-center gap-4">
                <BoardChip color={b.c} className="w-28 text-base text-ink">
                  {b.n}
                </BoardChip>
                <Progress value={b.v} max={b.m} color={b.c} track={b.bg} marker={0.6} label={`${b.n} deliverables done`} />
                <span className="num w-16 text-right text-base">
                  <b className="font-semibold">{b.v}</b> <span className="text-ink3">/ {b.m}</span>
                </span>
                <Pill tone={b.p} className="w-[72px] justify-center">
                  {b.p === 'ok' ? 'On pace' : 'Behind'}
                </Pill>
              </div>
            ))}
            <div className="mt-1 grid grid-cols-3 gap-6">
              <div className="flex items-center gap-3">
                <span className="w-24 text-sm text-ink2">Fine · 4h of 7h</span>
                <Meter value={240} max={420} label="Sneha's load" />
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 text-sm text-ink2">Tight · 6h 30m</span>
                <Meter value={390} max={420} label="Hiba's load" />
              </div>
              <div className="flex items-center gap-3">
                <span className="w-24 text-sm text-ink2">Over · 9h 30m</span>
                <Meter value={570} max={420} label="Dev's load" />
              </div>
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Table" note="50px rows. A row click opens the drawer; the header sorts.">
        <Card pad={false}>
          <Table>
            <THead>
              <tr>
                <Th sortKey="name" sort={sort} onSort={onSort}>
                  Lead
                </Th>
                <Th sortKey="source" sort={sort} onSort={onSort} width={160}>
                  Source
                </Th>
                <Th sortKey="status" sort={sort} onSort={onSort} width={160}>
                  Status
                </Th>
                <Th width={150}>Owner</Th>
                <Th sortKey="value" sort={sort} onSort={onSort} width={140} align="right">
                  Value
                </Th>
                <Th width={56} />
              </tr>
            </THead>
            <TBody>
              {pg.rows.map((r) => (
                <Tr key={r.id} selected={selectedRow === r.id} onClick={() => setSelectedRow(r.id)}>
                  <Td>
                    <Who name={r.name} sub={r.company} size="md" />
                  </Td>
                  <Td>{r.source}</Td>
                  <Td>
                    <Pill tone={STATUS_TONE[r.status]}>{r.status}</Pill>
                  </Td>
                  <Td>
                    <span className="flex items-center gap-[7px]">
                      <Avatar name="Rahul Das" tone="sky" size={22} title="" />
                      Rahul
                    </span>
                  </Td>
                  <Td num align="right">
                    {r.value == null ? <span className="text-ink3">—</span> : <b className="font-semibold">{fmtMoney(r.value)}</b>}
                  </Td>
                  <Td align="right">
                    <Menu
                      trigger={<IconButton icon={Pencil} label="Row actions" size="xs" variant="ghost" tooltip={false} />}
                      items={[
                        { label: 'Open', icon: Eye, onSelect: () => setDrawer(true) },
                        { label: 'Send quotation', icon: Send, onSelect: () => toast('Quotation sent'), hint: '⌘Q' },
                        'separator',
                        { label: 'Delete', icon: Trash2, danger: true, onSelect: () => toast.error('Deleted') },
                      ]}
                    />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination {...pg.props} noun="leads" />
        </Card>
      </Section>

      <Section title="Lists and boards">
        <div className="grid grid-cols-[1fr_1fr] gap-4">
          <Card pad={false} className="overflow-hidden">
            <GroupHeader tone="bad" count={1} action={<Button size="xs">Move all to today</Button>}>
              Overdue
            </GroupHeader>
            <ListRow onClick={() => setDrawer(true)}>
              <Who name="Arun Menon" sub="Kadavu Resorts · call" className="flex-1" />
              <DueChip tone="bad">2 days late</DueChip>
            </ListRow>
            <GroupHeader count={2}>Today</GroupHeader>
            <ListRow onClick={() => setDrawer(true)} selected>
              <Who name="Fathima Rasheed" sub="Zaytoon Bakes · WhatsApp" className="flex-1" />
              <DueChip tone="warn" icon={Clock}>
                4:00 PM
              </DueChip>
            </ListRow>
            <ListRow done>
              <Who name="Jishnu Raj" sub="Tidal Fitness · call" className="flex-1" />
              <DueChip tone="ok">Done</DueChip>
            </ListRow>
          </Card>
          <div className="grid h-[300px] grid-cols-2 gap-3">
            <KColumn title="To do" count={2} color="#6F5BE8" action={<IconButton icon={Plus} label="Add a task" size="xs" variant="ghost" />}>
              <KCard onClick={() => setDrawer(true)}>
                <div className="flex items-center gap-1.5">
                  <Avatar name="Zaytoon Bakes" tone="butter" shape="square" size={18} title="" />
                  <span className="truncate text-xs font-medium text-ink3">Zaytoon Bakes</span>
                  <DueChip className="ml-auto">Fri 20</DueChip>
                </div>
                <div className="text-base font-medium">Poster 3 of 8</div>
                <div className="flex items-center gap-2">
                  <Tag>Poster</Tag>
                  <span className="ml-auto" />
                  <Avatar name="Sneha Krishnan" tone="lav" size={22} />
                </div>
              </KCard>
              <KCard selected>
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-ink3">Kadavu Resorts</span>
                  <DueChip tone="bad" className="ml-auto">
                    2 days late
                  </DueChip>
                </div>
                <div className="text-base font-medium">Reel 2 of 4 — selected</div>
              </KCard>
            </KColumn>
            <KColumn title="With client" count={0} over>
              <EmptyState compact title="Nothing waiting" body="Drop a card here to send it for approval." />
            </KColumn>
          </div>
        </div>
      </Section>

      <Section title="Overlays">
        <Row>
          <Button onClick={() => setDialog(true)}>Open a dialog</Button>
          <Button onClick={() => setDrawer(true)}>Open a drawer</Button>
          <Popover trigger={<Button icon={Star}>Save view</Button>} width={320}>
            {({ close }) => (
              <div className="flex flex-col gap-3.5">
                <div>
                  <h4 className="text-[14px] font-semibold">Save as favourite view</h4>
                  <p className="text-sm text-ink2">Keeps these filters and the sort. The list stays live.</p>
                </div>
                <Field label="Name">
                  <Input defaultValue="Hot Instagram leads" />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                  <Button variant="primary" onClick={close}>
                    Save view
                  </Button>
                </div>
              </div>
            )}
          </Popover>
          <Menu
            trigger={<Button iconRight={ChevronDown}>Menu</Button>}
            align="start"
            items={[
              { heading: 'Sort' },
              { label: 'Newest first', checked: true, onSelect: () => {} },
              { label: 'Oldest first', checked: false, onSelect: () => {} },
              'separator',
              { label: 'Export', icon: Download, onSelect: () => toast('Exported'), disabled: true, hint: 'No access' },
            ]}
          />
          <Tooltip label="Tooltips wait once, then follow the pointer at once">
            <Button variant="soft">Hover me</Button>
          </Tooltip>
          <Tooltip label="…like this">
            <Button variant="soft">And me</Button>
          </Tooltip>
          <Button
            onClick={async () => {
              const ok = await confirm({ title: 'Delete this lead?', body: 'Its follow-ups and notes go with it. This cannot be undone.', confirmLabel: 'Delete', danger: true });
              setAnswer(ok ? 'confirm → true' : 'confirm → false');
            }}
          >
            confirm()
          </Button>
          <Button
            onClick={async () => {
              const v = await promptText({ title: 'Drop this task', label: 'Why is it being dropped?', required: true, multiline: true, confirmLabel: 'Drop task', danger: true });
              setAnswer(v == null ? 'promptText → null' : `promptText → “${v}”`);
            }}
          >
            promptText()
          </Button>
          <Button onClick={() => toast.success('Saved', { description: 'The plan applies from December.' })}>toast.success</Button>
          <Button onClick={() => toast.error('Could not save', { description: 'You do not have access to edit plans.' })}>toast.error</Button>
          {answer ? <Tag>{answer}</Tag> : null}
        </Row>
        <Dialog
          open={dialog}
          onOpenChange={setDialog}
          title="New lead"
          description="A duplicate phone number is caught before it is saved."
          onSubmit={() => {
            setDialog(false);
            toast.success('Lead added');
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Add lead
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label="Name" required>
              <Input autoFocus placeholder="Fathima Rasheed" />
            </Field>
            <Field label="Owner">
              <Combobox value={owner} onChange={setOwner} options={PEOPLE} clearable />
            </Field>
            <Field label="First follow-up" className="col-span-2">
              <DateInput value={date} onChange={setDate} />
            </Field>
          </div>
        </Dialog>
        <Drawer
          open={drawer}
          onOpenChange={setDrawer}
          title="Fathima Rasheed"
          sub="Zaytoon Bakes · Kozhikode"
          headerRight={<Pill tone="info">New</Pill>}
          footer={
            <>
              <Button variant="primary" icon={Send}>
                Send quotation
              </Button>
              <Button>Mark won</Button>
              <Spacer />
              <IconButton icon={Trash2} label="Delete lead" variant="ghost" />
            </>
          }
        >
          <DL
            items={[
              { label: 'Owner', value: <Who name="Rahul Das" tone="sky" size="sm" /> },
              { label: 'Value', value: `${fmtMoney(35000)} / mo` },
              { label: 'Source', value: 'Instagram' },
              { label: 'Next follow-up', value: <Pill tone="warn">Today, 4:00 PM</Pill> },
              {
                label: 'Interested in',
                wide: true,
                value: (
                  <>
                    <Tag>Social media</Tag>
                    <Tag>Posters</Tag>
                  </>
                ),
              },
            ]}
          />
          <Collapsible title="Checklist" right={<Tag>{list.filter((i) => i.done).length} of {list.length}</Tag>}>
            <Checklist>
              {list.map((it) => (
                <ChecklistItem key={it.id} checked={it.done} label={it.text} onChange={(v) => setList((l) => l.map((x) => (x.id === it.id ? { ...x, done: v } : x)))} onRemove={() => setList((l) => l.filter((x) => x.id !== it.id))} />
              ))}
            </Checklist>
          </Collapsible>
          <SectionLabel>History</SectionLabel>
          <Timeline
            items={[
              { title: 'Follow-up set for today, 4:00 PM', meta: 'Today 10:42 · Rahul' },
              { title: 'Called — asked for a quotation', meta: 'Yesterday 5:10 PM · Rahul', body: 'Wants eight posters and four reels a month.', tone: 'ok' },
              { title: 'Lead created from Instagram', meta: '16 Nov · system', tone: 'muted' },
            ]}
          />
        </Drawer>
      </Section>

      <Section title="States">
        <div className="grid grid-cols-3 gap-4">
          <Card pad={false}>
            <EmptyState title="No leads match these filters" body="Take a filter off, or add the lead if it is new." action={<Button variant="primary" icon={Plus}>New lead</Button>} />
          </Card>
          <Card pad={false}>
            <NoAccess what="invoices" />
          </Card>
          <Card className="gap-3">
            <Row>
              <Spinner /> <span className="text-sm text-ink2">Loading</span>
            </Row>
            <Skeleton className="w-2/3" />
            <Skeleton />
            <Skeleton className="w-1/2" />
            <ErrorBoundary
              fallback={(error, reset) => (
                <Banner
                  tone="bad"
                  title="This card stopped working"
                  action={
                    <Button
                      size="xs"
                      onClick={() => {
                        setBoom(false);
                        reset();
                      }}
                    >
                      Try again
                    </Button>
                  }
                >
                  {error.message}
                </Banner>
              )}
            >
              {boom ? (
                <Bomb />
              ) : (
                <Button size="sm" onClick={() => setBoom(true)}>
                  Break this card
                </Button>
              )}
            </ErrorBoundary>
          </Card>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Banner tone="info" title="December's tasks are ready to create" action={<Button size="sm" variant="dark">Create 186 tasks</Button>}>
            14 clients have a plan for December.
          </Banner>
          <Banner tone="warn" title="Retainer ends in 12 days">
            Renew it or December will have no deliverables.
          </Banner>
          <Banner tone="bad" title="Kadavu Resorts is behind pace">
            9 of 24 done; it should be at 14 by today.
          </Banner>
          <Banner tone="ok" title="All of November's work is delivered" />
        </div>
      </Section>

      <div className="flex items-center gap-2 text-xs text-ink3">
        <Icon icon={CalendarDays} size={13} /> Today is {today}. Names and numbers on this page are invented.
      </div>
    </div>
  );
}

// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ISODate, MonthKey } from '@/lib/dates';
import Gallery from './Gallery';
import {
  Button,
  Combobox,
  ConfirmHost,
  DateInput,
  DateRangePicker,
  Dialog,
  Drawer,
  DurationInput,
  ErrorBoundary,
  Field,
  FilterChip,
  Input,
  KitProvider,
  Menu,
  Meter,
  MoneyInput,
  MonthPicker,
  PageHeader,
  PageHeaderSlot,
  Pagination,
  Segmented,
  Select,
  Table,
  TBody,
  Td,
  Tr,
  applyBrand,
  confirm,
  parseDuration,
  parseNumber,
  promptText,
  readableOn,
  toneFor,
  usePaged,
  useSort,
  type RangeValue,
} from './index';

beforeAll(() => {
  // What jsdom leaves out and Radix or sonner reach for.
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', RO);
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', { writable: true, value: (q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) });
  }
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView ??= () => {};
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
});

afterEach(() => cleanup());

const TODAY: ISODate = '2026-11-18';
const PEOPLE = [
  { value: 'u1', label: 'Aisha Rahman', sub: 'Operations head', avatar: true },
  { value: 'u2', label: 'Rahul Das', sub: 'Sales lead', avatar: true },
  { value: 'u3', label: 'Sneha Krishnan', sub: 'Senior designer', avatar: true },
  { value: 'u4', label: 'Dev Prakash', sub: 'Video editor', avatar: true, disabled: true },
];

describe('Gallery', () => {
  it('renders every component without throwing', () => {
    render(
      <KitProvider today={TODAY}>
        <Gallery />
      </KitProvider>,
    );
    expect(screen.getByRole('heading', { name: 'UI kit' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Buttons' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open a drawer' })).toBeTruthy();
    expect(screen.getByText(`Today is ${TODAY}. Names and numbers on this page are invented.`, { exact: false })).toBeTruthy();
  });
});

describe('Combobox', () => {
  function Single({ onChange, clearable = true }: { onChange: (v: string | null) => void; clearable?: boolean }) {
    const [v, setV] = useState<string | null>(null);
    return (
      <Combobox
        label="Owner"
        searchable
        clearable={clearable}
        value={v}
        options={PEOPLE}
        onChange={(x) => {
          setV(x);
          onChange(x);
        }}
      />
    );
  }

  it('searches, picks with a click, closes, and clears', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    await user.click(screen.getByRole('combobox', { name: 'Owner' }));
    expect(screen.getAllByRole('option')).toHaveLength(4);
    await user.type(screen.getByRole('textbox', { name: 'Search Owner' }), 'sales');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain('Rahul Das');
    await user.click(options[0]);
    expect(onChange).toHaveBeenLastCalledWith('u2');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.getByRole('combobox').textContent).toContain('Rahul Das');
    await user.click(screen.getByRole('button', { name: 'Clear Owner' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('is driven by the keyboard and skips a disabled option', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    await user.click(screen.getByRole('combobox', { name: 'Owner' }));
    // Starts on the first; End would land on the disabled last one, so it stops on the third.
    await user.keyboard('{End}');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('u3');
    await user.click(screen.getByRole('combobox'));
    await user.keyboard('{ArrowDown}'); // from Sneha, over disabled Dev, wraps to Aisha
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('u1');
  });

  it('does not pick a disabled option', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    await user.click(screen.getByRole('combobox', { name: 'Owner' }));
    await user.click(screen.getByRole('option', { name: /Dev Prakash/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('says so when a search matches nothing', async () => {
    const user = userEvent.setup();
    render(<Single onChange={() => {}} />);
    await user.click(screen.getByRole('combobox', { name: 'Owner' }));
    await user.type(screen.getByRole('textbox', { name: 'Search Owner' }), 'zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Nothing matches')).toBeTruthy();
  });

  it('takes and returns arrays when multiple, and stays open', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Multi() {
      const [v, setV] = useState<string[]>(['u1']);
      return (
        <Combobox
          multiple
          label="Crew"
          value={v}
          options={PEOPLE}
          onChange={(x) => {
            setV(x);
            onChange(x);
          }}
        />
      );
    }
    render(<Multi />);
    await user.click(screen.getByRole('combobox', { name: 'Crew' }));
    await user.click(screen.getByRole('option', { name: /Sneha Krishnan/ }));
    expect(onChange).toHaveBeenLastCalledWith(['u1', 'u3']);
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.click(screen.getByRole('option', { name: /Aisha Rahman/ }));
    expect(onChange).toHaveBeenLastCalledWith(['u3']);
    expect(screen.getByRole('option', { name: /Sneha Krishnan/ }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('reads "Label: Value" as a chip', async () => {
    render(<Combobox variant="chip" label="Owner" value="u2" onChange={() => {}} options={PEOPLE} clearable />);
    expect(screen.getByRole('combobox', { name: 'Owner: Rahul Das' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear Owner' })).toBeTruthy();
  });
});

describe('DurationInput', () => {
  it('parses what people type', () => {
    expect(parseDuration('1h 30m')).toBe(90);
    expect(parseDuration('1h30')).toBe(90);
    expect(parseDuration('1.5h')).toBe(90);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('90m')).toBe(90);
    expect(parseDuration('45 min')).toBe(45);
    expect(parseDuration('2 hours')).toBe(120);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('0')).toBe(0);
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('soon')).toBeNull();
    expect(parseDuration('h')).toBeNull();
    expect(parseDuration('-5')).toBeNull();
  });

  function Harness({ onChange, initial = 30 as number | null }: { onChange: (v: number | null) => void; initial?: number | null }) {
    const [v, setV] = useState<number | null>(initial);
    return (
      <DurationInput
        aria-label="Estimate"
        value={v}
        onChange={(x) => {
          setV(x);
          onChange(x);
        }}
      />
    );
  }

  it('commits on Enter and on blur, and shows the tidy form', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Estimate' }) as HTMLInputElement;
    expect(input.value).toBe('30m');
    await user.clear(input);
    await user.type(input, '1.5h{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(90);
    expect(input.value).toBe('1h 30m');
    await user.clear(input);
    await user.type(input, '45');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(45);
    expect(input.value).toBe('45m');
  });

  it('puts back the old value for nonsense, and empties to null', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Estimate' }) as HTMLInputElement;
    await user.clear(input);
    await user.type(input, 'later');
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('30m');
    await user.clear(input);
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe('');
  });
});

describe('MoneyInput and parseNumber', () => {
  it('reads grouped digits', () => {
    expect(parseNumber('1,23,456.5')).toBe(123456.5);
    expect(parseNumber('₹ 35,000')).toBe(35000);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
  });

  it('reports a number while typing and groups it on leaving', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function H() {
      const [v, setV] = useState<number | null>(null);
      return (
        <MoneyInput
          aria-label="Value"
          currency="INR"
          value={v}
          onChange={(x) => {
            setV(x);
            onChange(x);
          }}
        />
      );
    }
    render(<H />);
    const input = screen.getByRole('textbox', { name: 'Value' }) as HTMLInputElement;
    await user.type(input, '123456.789');
    expect(onChange).toHaveBeenLastCalledWith(123456.79);
    await user.tab();
    expect(input.value).toBe('1,23,456.79');
  });
});

describe('DateInput', () => {
  function H({ onChange, min, max }: { onChange: (v: ISODate | '') => void; min?: ISODate; max?: ISODate }) {
    const [v, setV] = useState<ISODate | ''>('');
    return (
      <Field label="Due date">
        <DateInput
          today={TODAY}
          value={v}
          min={min}
          max={max}
          clearable
          onChange={(x) => {
            setV(x);
            onChange(x);
          }}
        />
      </Field>
    );
  }

  it('opens on the month of today, marks today, and picks a day', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} />);
    const trigger = screen.getByLabelText('Due date');
    expect(trigger.textContent).toContain('Pick a date');
    await user.click(trigger);
    expect(screen.getByRole('grid', { name: 'November 2026' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Wednesday 18 November 2026, today' }).getAttribute('aria-current')).toBe('date');
    await user.click(screen.getByRole('button', { name: 'Friday 20 November 2026' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-11-20');
    await waitFor(() => expect(screen.queryByRole('grid')).toBeNull());
    expect(screen.getByLabelText('Due date').textContent).toContain('20 Nov 2026');
    await user.click(screen.getByRole('button', { name: 'Clear date' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('starts the week on Monday and turns the month', async () => {
    const user = userEvent.setup();
    render(<H onChange={() => {}} />);
    await user.click(screen.getByLabelText('Due date'));
    const days = within(screen.getByRole('grid')).getAllByRole('button');
    expect(days).toHaveLength(42);
    // 1 November 2026 is a Sunday, so the grid begins on Monday 26 October.
    expect(days[0].getAttribute('data-date')).toBe('2026-10-26');
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
  });

  it('steps a whole year at a time, for a date a long way off', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} />);
    await user.click(screen.getByLabelText('Due date'));
    expect(screen.getByRole('grid', { name: 'November 2026' })).toBeTruthy();
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Previous year' }));
    expect(screen.getByRole('grid', { name: 'November 2023' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next year' }));
    expect(screen.getByRole('grid', { name: 'November 2024' })).toBeTruthy();
    await user.click(document.querySelector<HTMLElement>('[role="grid"] [data-date="2024-11-05"]')!);
    expect(onChange).toHaveBeenLastCalledWith('2024-11-05');
  });

  it('walks the days with the arrow keys and picks with Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} />);
    await user.click(screen.getByLabelText('Due date'));
    await waitFor(() => expect(document.activeElement?.getAttribute('data-date')).toBe(TODAY));
    await user.keyboard('{ArrowRight}{ArrowDown}');
    await waitFor(() => expect(document.activeElement?.getAttribute('data-date')).toBe('2026-11-26'));
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2026-11-26');
  });

  it('will not pick outside min and max', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} min="2026-11-10" max="2026-11-20" />);
    await user.click(screen.getByLabelText('Due date'));
    const early = screen.getByRole('button', { name: 'Monday 9 November 2026' }) as HTMLButtonElement;
    expect(early.disabled).toBe(true);
    await user.click(early);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('MonthPicker', () => {
  function H({ onChange, min, max }: { onChange: (v: MonthKey) => void; min?: MonthKey; max?: MonthKey }) {
    const [v, setV] = useState<MonthKey>('2026-11');
    return (
      <MonthPicker
        today={TODAY}
        value={v}
        min={min}
        max={max}
        onChange={(x) => {
          setV(x);
          onChange(x);
        }}
      />
    );
  }

  it('steps back and forward across a year end, and jumps home', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'This month' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(onChange).toHaveBeenLastCalledWith('2027-01');
    expect(screen.getByRole('button', { name: /Month: January 2027/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'This month' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-11');
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-10');
  });

  it('picks any month from the grid', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<H onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /Month: November 2026/ }));
    expect(screen.getByRole('button', { name: 'November 2026, this month' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Previous year' }));
    await user.click(screen.getByRole('button', { name: 'March 2025' }));
    expect(onChange).toHaveBeenLastCalledWith('2025-03');
  });

  it('stops at min and max', async () => {
    render(<H onChange={() => {}} min="2026-11" max="2026-11" />);
    expect((screen.getByRole('button', { name: 'Previous month' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('DateRangePicker', () => {
  it('applies a preset from today, and a custom range in either click order', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function H() {
      const [v, setV] = useState<RangeValue>({ from: '2026-11-01', to: '2026-11-30', preset: 'this_month' });
      return (
        <DateRangePicker
          today={TODAY}
          label="Created"
          value={v}
          onChange={(x) => {
            setV(x);
            onChange(x);
          }}
        />
      );
    }
    render(<H />);
    await user.click(screen.getByRole('button', { name: 'Created: This month' }));
    await user.click(screen.getByRole('button', { name: 'Last month' }));
    expect(onChange).toHaveBeenLastCalledWith({ from: '2026-10-01', to: '2026-10-31', preset: 'last_month' });
    await user.click(screen.getByRole('button', { name: 'Created: Last month' }));
    await user.click(screen.getByRole('button', { name: 'Tuesday 20 October 2026' }));
    await user.click(screen.getByRole('button', { name: 'Monday 5 October 2026' }));
    expect(onChange).toHaveBeenLastCalledWith({ from: '2026-10-05', to: '2026-10-20' });
    expect(screen.getByRole('button', { name: 'Created: 5 – 20 Oct' })).toBeTruthy();
  });
});

describe('Dialog and Drawer', () => {
  it('a dialog opens, submits its form on Enter, and closes on Escape and on the close button', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    function H() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Open</Button>
          <Dialog open={open} onOpenChange={setOpen} title="New lead" description="Add one" onSubmit={onSubmit} footer={<Button type="submit">Add</Button>}>
            <Input aria-label="Name" autoFocus />
          </Dialog>
        </>
      );
    }
    render(<H />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog', { name: 'New lead' })).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Fathima{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a dialog that is not dismissible stays open on Escape', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange} title="Unsaved" dismissible={false}>
        body
      </Dialog>,
    );
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Unsaved' })).toBeTruthy();
  });

  it('a drawer shows its parts and closes on Escape', async () => {
    const user = userEvent.setup();
    function H() {
      const [open, setOpen] = useState(true);
      return (
        <Drawer open={open} onOpenChange={setOpen} title="Fathima Rasheed" sub="Zaytoon Bakes" headerRight={<span>New</span>} footer={<Button>Mark won</Button>} width={460}>
          <p>Details</p>
        </Drawer>
      );
    }
    render(<H />);
    const drawer = screen.getByRole('dialog', { name: 'Fathima Rasheed' });
    expect(within(drawer).getByText('Zaytoon Bakes')).toBeTruthy();
    expect(within(drawer).getByText('Details')).toBeTruthy();
    expect(within(drawer).getByRole('button', { name: 'Mark won' })).toBeTruthy();
    expect(drawer.style.width).toBe('460px');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('confirm and promptText', () => {
  it('confirm resolves true on the confirm button and false on cancel and Escape', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let p!: Promise<boolean>;
    act(() => {
      p = confirm({ title: 'Delete this lead?', body: 'It cannot be undone.', confirmLabel: 'Delete', danger: true });
    });
    const dialog = await screen.findByRole('dialog', { name: 'Delete this lead?' });
    expect(within(dialog).getByText('It cannot be undone.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await expect(p).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    act(() => {
      p = confirm({ title: 'Again?' });
    });
    await user.click(within(await screen.findByRole('dialog', { name: 'Again?' })).getByRole('button', { name: 'Cancel' }));
    await expect(p).resolves.toBe(false);

    act(() => {
      p = confirm({ title: 'Once more?' });
    });
    await screen.findByRole('dialog', { name: 'Once more?' });
    await user.keyboard('{Escape}');
    await expect(p).resolves.toBe(false);
  });

  it('asks one question at a time, in order', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let a!: Promise<boolean>;
    let b!: Promise<boolean>;
    act(() => {
      a = confirm({ title: 'First?' });
      b = confirm({ title: 'Second?' });
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await user.click(within(await screen.findByRole('dialog', { name: 'First?' })).getByRole('button', { name: 'Confirm' }));
    await expect(a).resolves.toBe(true);
    await user.click(within(await screen.findByRole('dialog', { name: 'Second?' })).getByRole('button', { name: 'Cancel' }));
    await expect(b).resolves.toBe(false);
  });

  it('promptText returns the trimmed text, refuses an empty required answer, and null on cancel', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let p!: Promise<string | null>;
    act(() => {
      p = promptText({ title: 'Drop this task', label: 'Why', required: true, confirmLabel: 'Drop task' });
    });
    const dialog = await screen.findByRole('dialog', { name: 'Drop this task' });
    await user.click(within(dialog).getByRole('button', { name: 'Drop task' }));
    expect(within(dialog).getByRole('alert').textContent).toContain('cannot be left empty');
    await user.type(within(dialog).getByLabelText(/Why/), '  Client cancelled  ');
    await user.click(within(dialog).getByRole('button', { name: 'Drop task' }));
    await expect(p).resolves.toBe('Client cancelled');

    act(() => {
      p = promptText({ title: 'Rename', label: 'Name', initial: 'Old' });
    });
    const second = await screen.findByRole('dialog', { name: 'Rename' });
    expect((within(second).getByLabelText('Name') as HTMLInputElement).value).toBe('Old');
    await user.click(within(second).getByRole('button', { name: 'Cancel' }));
    await expect(p).resolves.toBeNull();
  });

  it('falls back to the browser when no host is mounted', async () => {
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await expect(confirm({ title: 'No host' })).resolves.toBe(true);
    expect(spy).toHaveBeenCalledWith('No host');
    spy.mockRestore();
  });
});

describe('useSort and usePaged', () => {
  const rows = [
    { n: 'beta', v: 2 as number | null },
    { n: 'Alpha', v: null },
    { n: 'gamma', v: 10 },
    { n: 'delta', v: 2 },
  ];
  const cols = { n: (r: (typeof rows)[number]) => r.n, v: (r: (typeof rows)[number]) => r.v };

  it('sorts by a key, flips, ignores case, keeps blanks last and ties in order', () => {
    const { result } = renderHook(() => useSort(rows, cols));
    expect(result.current.sorted.map((r) => r.n)).toEqual(['beta', 'Alpha', 'gamma', 'delta']);
    act(() => result.current.onSort('n'));
    expect(result.current.sort).toEqual({ key: 'n', dir: 'asc' });
    expect(result.current.sorted.map((r) => r.n)).toEqual(['Alpha', 'beta', 'delta', 'gamma']);
    act(() => result.current.onSort('n'));
    expect(result.current.sorted.map((r) => r.n)).toEqual(['gamma', 'delta', 'beta', 'Alpha']);
    act(() => result.current.onSort('v'));
    expect(result.current.sorted.map((r) => r.n)).toEqual(['beta', 'delta', 'gamma', 'Alpha']);
    act(() => result.current.onSort('v'));
    expect(result.current.sorted.map((r) => r.n)).toEqual(['gamma', 'beta', 'delta', 'Alpha']);
  });

  it('starts from an initial sort and does not change the rows it was given', () => {
    const before = rows.map((r) => r.n);
    const { result } = renderHook(() => useSort(rows, cols, { key: 'v', dir: 'desc' }));
    expect(result.current.sorted[0].n).toBe('gamma');
    expect(rows.map((r) => r.n)).toEqual(before);
  });

  it('pages, and steps back when the list shrinks', () => {
    const many = Array.from({ length: 12 }, (_, i) => i);
    const { result, rerender } = renderHook(({ list }) => usePaged(list, 5), { initialProps: { list: many } });
    expect(result.current.rows).toEqual([0, 1, 2, 3, 4]);
    act(() => result.current.setPage(3));
    expect(result.current.rows).toEqual([10, 11]);
    rerender({ list: many.slice(0, 6) });
    expect(result.current.page).toBe(2);
    expect(result.current.rows).toEqual([5]);
    expect(result.current.props.total).toBe(6);
  });

  it('Pagination states the span and disables the ends', async () => {
    const user = userEvent.setup();
    const onPage = vi.fn();
    const { rerender } = render(<Pagination page={1} pageSize={25} total={248} onPage={onPage} noun="leads" />);
    expect(screen.getByText('1–25')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPage).toHaveBeenCalledWith(2);
    rerender(<Pagination page={10} pageSize={25} total={248} onPage={onPage} noun="leads" />);
    expect(screen.getByText('226–248')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<Pagination page={1} pageSize={25} total={0} onPage={onPage} noun="leads" />);
    expect(screen.getByText('No leads')).toBeTruthy();
  });
});

describe('the rest', () => {
  it('a Field wires its label, hint and error to the control', () => {
    const { rerender } = render(
      <Field label="Phone" hint="With the country code">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText('Phone');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('With the country code');
    rerender(
      <Field label="Phone" hint="With the country code" error="Already used by another lead.">
        <Input />
      </Field>,
    );
    expect(screen.getByLabelText('Phone').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Already used by another lead.');
    expect(screen.queryByText('With the country code')).toBeNull();
  });

  it('Select reports the chosen value and shows a placeholder', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select
        aria-label="Billing"
        value=""
        onChange={onChange}
        placeholder="Choose"
        options={[
          { value: 'monthly', label: 'Monthly' },
          { value: 'once', label: 'One time' },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Billing' }) as HTMLSelectElement;
    expect(select.value).toBe('');
    await user.selectOptions(select, 'once');
    expect(onChange).toHaveBeenCalledWith('once');
  });

  it('Segmented is a radio group that moves with the arrow keys', async () => {
    const user = userEvent.setup();
    function H() {
      const [v, setV] = useState<'a' | 'b' | 'c'>('a');
      return (
        <Segmented
          aria-label="Period"
          value={v}
          onChange={setV}
          options={[
            { value: 'a', label: 'Today' },
            { value: 'b', label: 'This week', count: 3 },
            { value: 'c', label: 'This month' },
          ]}
        />
      );
    }
    render(<H />);
    const radios = screen.getAllByRole('radio');
    expect(radios[0].getAttribute('aria-checked')).toBe('true');
    radios[0].focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getAllByRole('radio')[1].getAttribute('aria-checked')).toBe('true');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getAllByRole('radio')[2].getAttribute('aria-checked')).toBe('true');
  });

  it('a table row opens on click and on Enter, but not when a button inside it is pressed', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const inner = vi.fn();
    render(
      <Table>
        <TBody>
          <Tr onClick={open}>
            <Td>Fathima</Td>
            <Td>
              <Button onClick={inner}>Call</Button>
            </Td>
          </Tr>
        </TBody>
      </Table>,
    );
    await user.click(screen.getByText('Fathima'));
    expect(open).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Call' }));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    screen.getByRole('row').focus();
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('a Menu runs the chosen item and skips falsy entries', async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    render(<Menu trigger={<Button>More</Button>} items={[{ label: 'Edit', onSelect: edit }, false, 'separator', { label: 'Delete', danger: true, disabled: true, onSelect: () => {} }]} />);
    await user.click(screen.getByRole('button', { name: 'More' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Edit', 'Delete']);
    expect(items[1].getAttribute('aria-disabled')).toBe('true');
    await user.click(items[0]);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it('a FilterChip clears without also firing its own click', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onClear = vi.fn();
    render(<FilterChip label="Source" value="Instagram" onClick={onClick} onClear={onClear} />);
    await user.click(screen.getByRole('button', { name: 'Clear Source' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('PageHeader sends its title and actions into the shell slots when they exist', async () => {
    const { unmount } = render(<PageHeader title="All leads" sub="248 leads" actions={<Button>New lead</Button>} />);
    expect(screen.getByRole('heading', { name: 'All leads' })).toBeTruthy();
    unmount();
    render(
      <div>
        <header>
          <PageHeaderSlot part="title" />
          <PageHeaderSlot part="actions" />
        </header>
        <main>
          <PageHeader title="All leads" sub="248 leads" actions={<Button>New lead</Button>}>
            <p>Toolbar</p>
          </PageHeader>
        </main>
      </div>,
    );
    await waitFor(() => expect(document.querySelector('[data-page-header="title"]')?.textContent).toContain('All leads'));
    expect(document.querySelector('[data-page-header="actions"]')?.textContent).toBe('New lead');
    expect(screen.getAllByRole('heading', { name: 'All leads' })).toHaveLength(1);
    expect(document.querySelector('main')?.textContent).toBe('Toolbar');
  });

  it('a Meter says when it is over capacity', () => {
    const { rerender } = render(<Meter value={240} max={420} label="Load" />);
    expect(screen.getByRole('meter', { name: 'Load' }).getAttribute('aria-valuetext')).toBeNull();
    rerender(<Meter value={570} max={420} label="Load" />);
    expect(screen.getByRole('meter', { name: 'Load' }).getAttribute('aria-valuetext')).toBe('over capacity');
    rerender(<Meter value={60} max={0} label="Load" />);
    expect(screen.getByRole('meter', { name: 'Load' }).getAttribute('aria-valuetext')).toBe('over capacity');
  });

  it('an ErrorBoundary shows a fallback and recovers', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    function Risky() {
      if (broken) throw new Error('Sample failure');
      return <p>Working</p>;
    }
    render(
      <ErrorBoundary>
        <Risky />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Sample failure');
    broken = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Working')).toBeTruthy();
    spy.mockRestore();
  });

  it('applyBrand writes the roles and picks readable text for each', () => {
    const el = document.createElement('div');
    applyBrand({ action: '#1F6FEB', ink: '#14213D', here: '#0B4F6C', focus: '#9BE564', soft: 'not-a-colour' }, el);
    expect(el.style.getPropertyValue('--brand-action')).toBe('#1F6FEB');
    expect(el.style.getPropertyValue('--brand-on-action')).toBe('#ffffff');
    expect(el.style.getPropertyValue('--brand-on-here')).toBe('#ffffff'); // a dark "here" needs white text
    expect(el.style.getPropertyValue('--brand-on-focus')).toBe('#14213D'); // a light "focus" needs the ink
    expect(el.style.getPropertyValue('--brand-soft')).toBe('#A2A2FC'); // not hex: the default stays
    expect(readableOn('#FAE100')).toBe('#261723');
    expect(readableOn('#471E60')).toBe('#ffffff');
    expect(toneFor('Aisha Rahman')).toBe(toneFor('Aisha Rahman'));
  });
});

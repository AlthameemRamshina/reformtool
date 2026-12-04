import { describe, expect, it } from 'vitest';
import { byCurrency, fmtCompact, fmtMoney, fmtNum, fmtPct, fmtPlain, round2, sum, toBase } from './money';

describe('round2', () => {
  it('rounds half a paisa up, whatever the binary float says', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(1.115)).toBe(1.12);
    expect(round2(8.345)).toBe(8.35);
    // 9% of 1,234.50 is 111.105: the CGST on an ordinary invoice.
    expect(round2((1234.5 * 18) / 200)).toBe(111.11);
    expect(round2(1234.565)).toBe(1234.57);
    expect(round2(123456.785)).toBe(123456.79);
    // Values a double stores a hair under the half, too large for an epsilon nudge to reach.
    expect(round2(10.075)).toBe(10.08);
    expect(round2(35.855)).toBe(35.86);
    expect(round2((1119.5 * 18) / 200)).toBe(100.76); // CGST on ₹1,119.50
    expect(round2((104.5 * 18) / 200)).toBe(9.41); // CGST on ₹104.50 is 9.405
    expect(round2((26.5 * 18) / 200)).toBe(2.39);
    expect(round2((92.5 * 18) / 200)).toBe(8.33);
    expect(round2(4.35 * 100)).toBe(435);
    expect(round2(1.45 * 3)).toBe(4.35);
  });

  it('leaves what is already two decimals alone, and sheds float noise', () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(1.004)).toBe(1);
    expect(round2(1.0049)).toBe(1);
    expect(round2(2834.9991)).toBe(2835);
    expect(round2(100)).toBe(100);
    expect(round2(0)).toBe(0);
    expect(round2(19.99)).toBe(19.99);
    expect(round2(1e9 + 0.004)).toBe(1e9);
  });

  it('rounds a negative amount the same distance from zero', () => {
    expect(round2(-0.4)).toBe(-0.4);
    expect(round2(-1.006)).toBe(-1.01);
    expect(round2(-1.004)).toBe(-1);
    expect(Object.is(round2(-0.001), 0)).toBe(true); // never a negative zero
  });

  it('sums without drift', () => {
    expect(sum([0.1, 0.2, 0.3])).toBe(0.6);
    expect(sum([])).toBe(0);
    expect(sum([19.99, 0.01, 80])).toBe(100);
  });
});

describe('fmtMoney', () => {
  it('groups rupees the Indian way: lakhs and crores', () => {
    expect(fmtMoney(123456)).toBe('₹1,23,456');
    expect(fmtMoney(12345678, 'INR')).toBe('₹1,23,45,678');
    expect(fmtMoney(999)).toBe('₹999');
    expect(fmtMoney(0)).toBe('₹0');
  });

  it('groups pounds and dirhams in thousands', () => {
    expect(fmtMoney(1200, 'GBP')).toBe('£1,200');
    expect(fmtMoney(1234567, 'GBP')).toBe('£1,234,567');
    expect(fmtMoney(4500, 'AED')).toBe('AED 4,500');
  });

  it('shows paise only when there are some', () => {
    expect(fmtMoney(1234.5)).toBe('₹1,234.50');
    expect(fmtMoney(1234.0)).toBe('₹1,234');
    expect(fmtMoney(0.1 + 0.2, 'GBP')).toBe('£0.30');
    expect(fmtMoney(99.999, 'GBP')).toBe('£100');
  });

  it('writes a negative with a real minus sign before the symbol', () => {
    expect(fmtMoney(-500)).toBe('−₹500');
    expect(fmtMoney(-0.4)).toBe('−₹0.40');
  });
});

describe('fmtCompact', () => {
  it('uses K, L and Cr for rupees', () => {
    expect(fmtCompact(1840000)).toBe('₹18.4L');
    expect(fmtCompact(25000)).toBe('₹25K');
    expect(fmtCompact(12000000)).toBe('₹1.2Cr');
    expect(fmtCompact(100000)).toBe('₹1L');
    expect(fmtCompact(999)).toBe('₹999');
    expect(fmtCompact(0)).toBe('₹0');
    expect(fmtCompact(15000000000)).toBe('₹1500Cr');
    expect(fmtCompact(-250000)).toBe('−₹2.5L');
  });

  it('uses K and M for the others', () => {
    expect(fmtCompact(12500, 'GBP')).toBe('£12.5K');
    expect(fmtCompact(2500000, 'AED')).toBe('AED 2.5M');
    expect(fmtCompact(800, 'GBP')).toBe('£800');
  });

  it('never writes a figure that has rounded up into the next unit in the smaller one', () => {
    expect(fmtCompact(99949)).toBe('₹99.9K');
    expect(fmtCompact(99960)).toBe('₹1L'); // not "₹100K"
    expect(fmtCompact(99999)).toBe('₹1L');
    expect(fmtCompact(9996000)).toBe('₹1Cr'); // not "₹100L"
    expect(fmtCompact(9990000)).toBe('₹99.9L');
    expect(fmtCompact(999960, 'GBP')).toBe('£1M'); // not "£1000K"
    expect(fmtCompact(150000)).toBe('₹1.5L');
    expect(fmtCompact(45000000)).toBe('₹4.5Cr');
    expect(fmtCompact(1000)).toBe('₹1K');
  });
});

describe('plain numbers', () => {
  it('formats for exports and tiles', () => {
    expect(fmtPlain(123456)).toBe('123456.00');
    expect(fmtPlain(1.005)).toBe('1.01');
    expect(fmtNum(1234567)).toBe('12,34,567');
    expect(fmtPct(0.756)).toBe('76%');
    expect(fmtPct(0.756, 1)).toBe('75.6%');
    expect(fmtPct(null)).toBe('—');
    expect(fmtPct(undefined)).toBe('—');
    expect(fmtPct(Number.NaN)).toBe('—');
    expect(fmtPct(1)).toBe('100%');
  });
});

describe('toBase', () => {
  const rates = { GBP: 105.5, AED: 22.5 };
  it('leaves the base currency alone', () => {
    expect(toBase(1000, 'INR', 'INR', rates)).toBe(1000);
    expect(toBase(10.005, 'INR', 'INR', {})).toBe(10.01);
  });
  it('converts with the workspace rate', () => {
    expect(toBase(1200, 'GBP', 'INR', rates)).toBe(126600);
    expect(toBase(99.99, 'AED', 'INR', rates)).toBe(2249.78);
  });
  it('is zero when there is no rate, never a guess', () => {
    expect(toBase(1200, 'GBP', 'INR', {})).toBe(0);
    expect(toBase(1200, 'GBP', 'INR', { GBP: 0 })).toBe(0);
    expect(toBase(1200, 'GBP', 'INR', { GBP: -3 })).toBe(0);
  });
});

describe('byCurrency', () => {
  it('keeps currencies apart, in a fixed order, and drops zeros', () => {
    expect(
      byCurrency([
        { amount: 100, currency: 'AED' },
        { amount: 0.1, currency: 'INR' },
        { amount: 0.2, currency: 'INR' },
        { amount: 50, currency: 'GBP' },
        { amount: -50, currency: 'GBP' },
      ]),
    ).toEqual([
      { currency: 'INR', amount: 0.3 },
      { currency: 'AED', amount: 100 },
    ]);
    expect(byCurrency([])).toEqual([]);
  });
});

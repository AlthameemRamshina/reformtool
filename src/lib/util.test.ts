import { describe, expect, it } from 'vitest';
import { clamp, countBy, escapeRegExp, firstName, fmtPhone, groupBy, indexBy, initials, matches, median, newId, newToken, normalizePhone, slugify, sortBy, sumBy, toCSV, uniq } from './util';

describe('ids and tokens', () => {
  it('makes a prefixed id and never the same one twice', () => {
    const a = newId('ld');
    const b = newId('ld');
    expect(a).toMatch(/^ld_[a-z0-9]{8}$/);
    expect(a).not.toBe(b);
    const seen = new Set(Array.from({ length: 500 }, () => newId('x')));
    expect(seen.size).toBe(500);
  });
  it('makes a long token for a public link', () => {
    expect(newToken()).toMatch(/^[a-z0-9]{18}$/);
    expect(newToken()).not.toBe(newToken());
  });
});

describe('names', () => {
  it('slugifies', () => {
    expect(slugify('Social Media')).toBe('social-media');
    expect(slugify('  Web & SEO  ')).toBe('web-seo');
    expect(slugify('Café Déjà')).toBe('cafe-deja');
    expect(slugify('---')).toBe('');
  });
  it('takes initials and a first name', () => {
    expect(initials('Aisha Rahman')).toBe('AR');
    expect(initials('zaytoon bakes & co')).toBe('ZB');
    expect(initials('Madonna')).toBe('M');
    expect(initials('  ')).toBe('');
    expect(initials('A B C D')).toBe('AB');
    expect(firstName('Aisha Rahman')).toBe('Aisha');
    expect(firstName('  Aisha  ')).toBe('Aisha');
  });
});

describe('collections', () => {
  const rows = [
    { k: 'a', n: 1 },
    { k: 'b', n: 2 },
    { k: 'a', n: 3 },
  ];
  it('groups, counts, sums, indexes and dedupes', () => {
    expect(groupBy(rows, (r) => r.k).get('a')).toEqual([rows[0], rows[2]]);
    expect([...groupBy(rows, (r) => r.k).keys()]).toEqual(['a', 'b']);
    expect(countBy(rows, (r) => r.k).get('a')).toBe(2);
    expect(countBy(rows, (r) => r.k).get('z')).toBeUndefined();
    expect(sumBy(rows, (r) => r.n)).toBe(6);
    expect(indexBy(rows, (r) => r.k).get('a')).toBe(rows[2]); // the last one wins
    expect(uniq([3, 1, 3, 2, 1])).toEqual([3, 1, 2]);
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});

describe('sortBy', () => {
  const people = [
    { name: 'Dev', team: 'b', age: 30 as number | null },
    { name: 'Asha', team: 'a', age: null },
    { name: 'Biju', team: 'b', age: 25 },
    { name: 'Cyril', team: 'a', age: 30 },
    { name: 'Eve', team: 'a', age: 25 },
  ];

  it('does not change the list it is given', () => {
    const before = people.map((p) => p.name);
    sortBy(people, (p) => p.name);
    expect(people.map((p) => p.name)).toEqual(before);
  });

  it('keeps equal rows in the order they came (stable)', () => {
    expect(sortBy(people, (p) => p.team).map((p) => p.name)).toEqual(['Asha', 'Cyril', 'Eve', 'Dev', 'Biju']);
    // Sorting many equal keys must not shuffle them.
    const many = Array.from({ length: 200 }, (_, i) => ({ i, k: i % 3 }));
    const sorted = sortBy(many, (x) => x.k);
    for (let j = 1; j < sorted.length; j++) if (sorted[j - 1].k === sorted[j].k) expect(sorted[j - 1].i).toBeLessThan(sorted[j].i);
  });

  it('sorts by several keys, each in its own direction', () => {
    expect(sortBy(people, (p) => p.team, { by: (p) => p.name, desc: true }).map((p) => p.name)).toEqual(['Eve', 'Cyril', 'Asha', 'Dev', 'Biju']);
    expect(sortBy(people, { by: (p) => p.team, desc: true }, (p) => p.name).map((p) => p.name)).toEqual(['Biju', 'Dev', 'Asha', 'Cyril', 'Eve']);
  });

  it('puts blanks last whichever way it sorts', () => {
    expect(sortBy(people, (p) => p.age).map((p) => p.name)).toEqual(['Biju', 'Eve', 'Dev', 'Cyril', 'Asha']);
    expect(sortBy(people, { by: (p) => p.age, desc: true }).map((p) => p.name)).toEqual(['Dev', 'Cyril', 'Biju', 'Eve', 'Asha']);
    expect(sortBy([{ v: undefined }, { v: 2 }, { v: null }, { v: 1 }] as Array<{ v: number | null | undefined }>, (x) => x.v).map((x) => x.v)).toEqual([1, 2, undefined, null]);
  });
});

describe('median', () => {
  it('is the middle value, or the mean of the middle two', () => {
    expect(median([])).toBeNull();
    expect(median([7])).toBe(7);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([10, 2, 33, 4])).toBe(7); // sorted as numbers, not as text
  });
  it('does not reorder the list it is given', () => {
    const v = [3, 1, 2];
    median(v);
    expect(v).toEqual([3, 1, 2]);
  });
});

describe('phone numbers', () => {
  it('reads every way of writing one Indian mobile as the same number', () => {
    const same = ['+91 98470 12345', '9847012345', '98470-12345', '098470 12345', '+919847012345', '91 98470 12345', '0091 98470 12345', '(+91) 98470 12345', ' 98470 12345 '];
    for (const raw of same) expect(normalizePhone(raw), raw).toBe('919847012345');
  });
  it('keeps another country code when one is given', () => {
    expect(normalizePhone('+971 50 123 4567')).toBe('971501234567');
    expect(normalizePhone('+44 7700 900123')).toBe('447700900123');
    expect(normalizePhone('00971501234567')).toBe('971501234567');
  });
  it('uses the workspace country code for a bare local number', () => {
    expect(normalizePhone('5012345670', '971')).toBe('9715012345670');
  });
  it('returns what digits there are for anything else', () => {
    expect(normalizePhone('')).toBe('');
    expect(normalizePhone('abc')).toBe('');
    expect(normalizePhone('12345')).toBe('12345');
  });
  it('formats for reading', () => {
    expect(fmtPhone('919847012345')).toBe('+91 98470 12345');
    expect(fmtPhone('971501234567')).toBe('+971 50 123 4567');
    expect(fmtPhone('447700900123')).toBe('+44 7700 900123');
    expect(fmtPhone('15551234567')).toBe('+15551234567');
    expect(fmtPhone('')).toBe('');
  });
});

describe('text matching', () => {
  it('ignores case and treats an empty query as a match', () => {
    expect(matches('Zaytoon Bakes', 'bake')).toBe(true);
    expect(matches('Zaytoon Bakes', 'BAKES')).toBe(true);
    expect(matches('Zaytoon Bakes', 'cafe')).toBe(false);
    expect(matches(null, 'x')).toBe(false);
    expect(matches(undefined, '')).toBe(true);
    expect(matches('anything', '')).toBe(true);
    // Accent-blind both ways, as the comment on the function promises.
    expect(matches('Café Noir', 'cafe')).toBe(true);
    expect(matches('Cafe Noir', 'café')).toBe(true);
  });
  it('escapes a string for a regular expression', () => {
    expect(new RegExp(escapeRegExp('a.b*c(d)[e]$')).test('a.b*c(d)[e]$')).toBe(true);
    expect(new RegExp(escapeRegExp('a.b')).test('axb')).toBe(false);
  });
});

describe('toCSV', () => {
  it('writes a header and rows with CRLF between them', () => {
    expect(toCSV([{ name: 'Aisha', n: 2 }, { name: 'Biju', n: 0 }])).toBe('name,n\r\nAisha,2\r\nBiju,0');
  });
  it('quotes commas, quotes and line breaks', () => {
    const csv = toCSV([{ a: 'Kozhikode, Kerala', b: 'He said "yes"', c: 'line one\nline two', d: 'plain' }]);
    expect(csv).toBe('a,b,c,d\r\n"Kozhikode, Kerala","He said ""yes""","line one\nline two",plain');
  });
  it('writes blanks for null and undefined, and keeps zero', () => {
    expect(toCSV([{ a: null, b: undefined, c: 0, d: '' }])).toBe('a,b,c,d\r\n,,0,');
  });
  it('uses the columns it is given, in that order', () => {
    expect(toCSV([{ a: 1, b: 2, c: 3 }], ['c', 'a'])).toBe('c,a\r\n3,1');
    expect(toCSV([], ['a', 'b'])).toBe('a,b');
    expect(toCSV([])).toBe('');
  });
  it('quotes a header that needs it', () => {
    expect(toCSV([{ 'Amount, INR': 5 }])).toBe('"Amount, INR"\r\n5');
  });
});

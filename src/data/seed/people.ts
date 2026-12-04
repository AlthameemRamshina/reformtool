/**
 * The demo sample's team: 27 people at work, one who left last month and one invited who has
 * not started. Every name is invented; phones and emails use ranges that reach nobody.
 * Reform Media's real team is not here: it is in `@/data/reform`.
 */
import { addDays, addMonths, dayInMonth, minDate, monthStart, type ISODate } from '@/lib/dates';
import { onOrAfter, onOrBefore } from '@/domain/plans';
import type { Member, Tone } from '@/domain/types';
import { bid, roleId, SHIFT, uid, type BoardKey } from './config';
import { makeRng, pad, type Kit } from './kit';

interface Person {
  key: string;
  name: string;
  role: 'founder' | 'account_lead' | 'team_lead' | 'creative' | 'pr' | 'sales' | 'hr' | 'accounts';
  title: string;
  boards: BoardKey[];
  desk: string | null;
  mgr: string | null;
  tone: Tone;
  /** Months before this one, and the day of that month, the person joined. */
  joined: [number, number];
  salary: number;
  employment?: Member['hr']['employment'];
  shift?: 'late';
  capacity?: Member['capacity'];
}

export const PEOPLE: Person[] = [
  { key: 'aisha', name: 'Aisha Rahman', role: 'founder', title: 'Founder · Operations head', boards: [], desk: 'Management', mgr: null, tone: 'lilac', joined: [40, 1], salary: 150000 },
  { key: 'nihal', name: 'Nihal Babu', role: 'account_lead', title: 'Account manager', boards: [], desk: 'Client servicing', mgr: 'aisha', tone: 'mint', joined: [30, 12], salary: 55000 },
  { key: 'tara', name: 'Tara Mathew', role: 'account_lead', title: 'Account manager', boards: [], desk: 'Client servicing', mgr: 'aisha', tone: 'peach', joined: [22, 3], salary: 52000 },
  { key: 'kiran', name: 'Kiran George', role: 'account_lead', title: 'Account manager', boards: [], desk: 'Client servicing', mgr: 'aisha', tone: 'sky', joined: [16, 18], salary: 50000 },
  { key: 'meera', name: 'Meera Thomas', role: 'team_lead', title: 'Creative lead', boards: ['design', 'posters'], desk: null, mgr: 'aisha', tone: 'peach', joined: [36, 5], salary: 78000 },
  { key: 'sneha', name: 'Sneha Krishnan', role: 'team_lead', title: 'Senior designer · Posters lead', boards: ['posters', 'design'], desk: null, mgr: 'meera', tone: 'lav', joined: [28, 9], salary: 60000 },
  { key: 'faris', name: 'Faris Ali', role: 'team_lead', title: 'Social media lead', boards: ['social'], desk: null, mgr: 'aisha', tone: 'blush', joined: [26, 14], salary: 58000 },
  { key: 'vishnu', name: 'Vishnu Mohan', role: 'team_lead', title: 'Video lead', boards: ['video'], desk: null, mgr: 'aisha', tone: 'butter', joined: [31, 2], salary: 64000 },
  { key: 'nandita', name: 'Nandita Rao', role: 'team_lead', title: 'PR lead', boards: ['pr'], desk: null, mgr: 'aisha', tone: 'lilac', joined: [19, 21], salary: 56000 },
  { key: 'arjun', name: 'Arjun Suresh', role: 'team_lead', title: 'SEO & ads lead', boards: ['web'], desk: null, mgr: 'aisha', tone: 'peach', joined: [24, 7], salary: 57000 },
  { key: 'joel', name: 'Joel Varkey', role: 'team_lead', title: 'Brand strategist', boards: ['strategy'], desk: null, mgr: 'aisha', tone: 'sky', joined: [14, 11], salary: 62000 },
  { key: 'anjali', name: 'Anjali Nair', role: 'creative', title: 'Designer', boards: ['posters', 'design'], desk: null, mgr: 'sneha', tone: 'mint', joined: [18, 4], salary: 34000 },
  { key: 'liya', name: 'Liya Joseph', role: 'creative', title: 'Designer', boards: ['posters', 'design'], desk: null, mgr: 'sneha', tone: 'lilac', joined: [13, 16], salary: 32000 },
  { key: 'hiba', name: 'Hiba Nazar', role: 'creative', title: 'Copywriter', boards: ['social', 'video'], desk: null, mgr: 'faris', tone: 'blush', joined: [21, 8], salary: 36000 },
  { key: 'dev', name: 'Dev Prakash', role: 'creative', title: 'Video editor', boards: ['video'], desk: null, mgr: 'vishnu', tone: 'butter', joined: [25, 19], salary: 40000 },
  { key: 'shaan', name: 'Shaan Mohammed', role: 'creative', title: 'Videographer', boards: ['video'], desk: null, mgr: 'vishnu', tone: 'sky', joined: [17, 6], salary: 38000 },
  { key: 'amal', name: 'Amal Dev', role: 'creative', title: 'Motion designer', boards: ['video', 'design'], desk: null, mgr: 'vishnu', tone: 'lav', joined: [9, 10], salary: 45000, employment: 'contract', capacity: [0, 300, 300, 300, 300, 300, 0] },
  { key: 'fida', name: 'Fida Sherin', role: 'creative', title: 'Social media executive', boards: ['social'], desk: null, mgr: 'faris', tone: 'mint', joined: [6, 3], salary: 26000 },
  { key: 'gokul', name: 'Gokul Raj', role: 'creative', title: 'Web developer', boards: ['web'], desk: null, mgr: 'arjun', tone: 'lav', joined: [4, 17], salary: 38000, shift: 'late' },
  { key: 'neha', name: 'Neha Balan', role: 'creative', title: 'Content writer', boards: ['social', 'web'], desk: null, mgr: 'faris', tone: 'peach', joined: [0, 1], salary: 28000 },
  { key: 'irene', name: 'Irene Sabu', role: 'pr', title: 'PR executive', boards: ['pr'], desk: null, mgr: 'nandita', tone: 'mint', joined: [15, 20], salary: 33000 },
  { key: 'adil', name: 'Adil Musthafa', role: 'pr', title: 'PR executive', boards: ['pr'], desk: null, mgr: 'nandita', tone: 'sky', joined: [11, 5], salary: 31000 },
  { key: 'rahul', name: 'Rahul Das', role: 'sales', title: 'Sales lead', boards: [], desk: 'Sales', mgr: 'aisha', tone: 'sky', joined: [27, 15], salary: 60000 },
  { key: 'minha', name: 'Minha Ashraf', role: 'sales', title: 'Sales executive', boards: [], desk: 'Sales', mgr: 'rahul', tone: 'blush', joined: [12, 9], salary: 30000 },
  { key: 'akhil', name: 'Akhil Ramesh', role: 'sales', title: 'Sales executive', boards: [], desk: 'Sales', mgr: 'rahul', tone: 'butter', joined: [10, 22], salary: 30000 },
  { key: 'divya', name: 'Divya Menon', role: 'hr', title: 'HR & admin', boards: [], desk: 'HR', mgr: 'aisha', tone: 'lilac', joined: [23, 1], salary: 42000 },
  { key: 'ramesh', name: 'Ramesh Kurup', role: 'accounts', title: 'Accountant', boards: [], desk: 'Accounts', mgr: 'aisha', tone: 'mint', joined: [29, 10], salary: 46000 },
  // Left last month.
  { key: 'sharon', name: 'Sharon Elias', role: 'creative', title: 'Designer', boards: ['posters', 'design'], desk: null, mgr: 'sneha', tone: 'blush', joined: [20, 13], salary: 31000 },
  // Invited; starts next week.
  { key: 'basil', name: 'Basil Navas', role: 'creative', title: 'Video editor', boards: ['video'], desk: null, mgr: 'vishnu', tone: 'butter', joined: [0, 1], salary: 36000 },
];

const RELATIVES = ['Father', 'Mother', 'Spouse', 'Brother', 'Sister'];
const GIVEN = ['Rajan', 'Latha', 'Salim', 'Beena', 'Mathew', 'Sajna', 'Anil', 'Rekha', 'Hamza', 'Jaya'];
const AREAS = ['Mavoor Road', 'Nadakkavu', 'West Hill', 'Chevayur', 'Kallai', 'Pottammal', 'Eranhipalam', 'Feroke', 'Kunnamangalam', 'Beypore'];

/** The day Sharon left: the 20th of last month, moved back to a working day. */
export const sharonLeftOn = (k: Kit): ISODate => onOrBefore(dayInMonth(k.M1, 20), k.cal);

export function seedPeople(k: Kit): void {
  const T = k.t;
  const rng = makeRng('people');
  T.users.push({ id: 'u_platform', email: 'admin@platform.example', name: 'Platform admin', tone: 'sky', platformAdmin: true, createdAt: k.ts(monthStart(addMonths(k.M0, -10)), '09:00'), sample: true });

  PEOPLE.forEach((p, i) => {
    let joinedOn = dayInMonth(addMonths(k.M0, -p.joined[0]), p.joined[1]);
    let leftOn: ISODate | null = null;
    let status: Member['status'] = 'active';
    if (p.key === 'neha') joinedOn = minDate(k.today, onOrAfter(monthStart(k.M0), k.cal));
    if (p.key === 'sharon') {
      leftOn = sharonLeftOn(k);
      status = 'deactivated';
    }
    if (p.key === 'basil') {
      joinedOn = onOrAfter(addDays(k.today, 6), k.cal);
      status = 'invited';
    }
    const surname = p.name.split(' ').slice(-1)[0];
    T.users.push({ id: uid(p.key), email: `${p.key}@reformmedia.example`, name: p.name, tone: p.tone, createdAt: k.past(joinedOn, '09:10'), sample: true });
    T.members.push({
      id: `m_${p.key}`,
      ...k.r,
      userId: uid(p.key),
      roleId: roleId(p.role),
      status,
      title: p.title,
      boardIds: p.boards.map(bid),
      desk: p.desk,
      managerId: p.mgr ? uid(p.mgr) : null,
      joinedOn,
      leftOn,
      shiftId: p.shift === 'late' ? SHIFT.late : SHIFT.day,
      capacity: p.capacity ?? null,
      hr: {
        employeeCode: `RM-${pad(i + 1, 3)}`,
        employment: p.employment ?? 'full_time',
        phone: `91900000${pad(i + 1, 4)}`,
        dob: p.key === 'basil' ? null : `${1986 + rng.int(0, 14)}-${pad(rng.int(1, 12))}-${pad(rng.int(1, 28))}`,
        address: `${rng.pick(AREAS)}, Kozhikode, Kerala`,
        emergency: p.key === 'basil' ? null : { name: `${rng.pick(GIVEN)} ${surname}`, relation: rng.pick(RELATIVES), phone: `91900001${pad(i + 1, 4)}` },
        documents:
          p.key === 'basil'
            ? []
            : [
                { id: `doc_${p.key}_offer`, name: 'Offer letter.pdf', kind: 'Offer letter', url: `https://files.example.com/hr/${p.key}/offer-letter.pdf`, addedOn: joinedOn },
                { id: `doc_${p.key}_id`, name: 'ID proof.pdf', kind: 'ID proof', url: `https://files.example.com/hr/${p.key}/id-proof.pdf`, addedOn: joinedOn },
              ],
        salary: { amount: p.salary, currency: 'INR' },
      },
    });
  });
}

/**
 * Reform Media's own team, from the job descriptions Marketlube shared on 3 December 2026.
 *
 * Real: each name as the document writes it, the job title, the department and who the
 * person reports to. Where a job description names no manager, the operations manager
 * stands in; "the Management" the document refers to is the owner's seat. The document names
 * nobody there; the founder's name was given separately (see `OWNER`).
 *
 * Nothing else about these people is known, so nothing else is made up: no phone, address,
 * date of birth, emergency contact, documents, employee code or salary, and no attendance
 * or leave history. The email is `<name>@reformmedia.co`, the address the founder gave for everyone on 6 December 2026.
 */
import { PERMISSIONS, ROLE_TEMPLATES, type PermissionKey, type PermissionMap, type Scope } from '@/domain/permissions';
import type { Member, Tone } from '@/domain/types';
import type { BoardKey } from '../seed/config';

const template = (key: string): PermissionMap => ROLE_TEMPLATES.find((r) => r.key === key)!.permissions;

/** Everything either role holds: the wider level of each permission. */
function either(...maps: PermissionMap[]): PermissionMap {
  const out: Partial<Record<PermissionKey, Scope | boolean>> = {};
  for (const map of maps) {
    for (const [key, value] of Object.entries(map) as Array<[PermissionKey, Scope | boolean]>) {
      const held = out[key];
      if (typeof value === 'boolean') out[key] = held === true || value;
      else {
        const levels: readonly Scope[] = (PERMISSIONS[key] as { scopes?: readonly Scope[] }).scopes ?? [];
        if (typeof held !== 'string' || levels.indexOf(value) > levels.indexOf(held)) out[key] = value;
      }
    }
  }
  return out;
}

/**
 * Roles only Reform Media's workspace has, written from two job descriptions that give one
 * person what the standard roles split. A new workspace does not get them: they are not in
 * `ROLE_TEMPLATES`. `after` is the standard role each is listed under.
 */
export const REFORM_ROLES: Array<{ key: string; after: string; name: string; description: string; permissions: PermissionMap }> = [
  {
    key: 'ops',
    after: 'founder',
    name: 'Operations manager',
    description: 'Runs the day to day across every department: all the work, who has what, attendance and leave. No money, no salaries, no roles.',
    permissions: {
      ...template('team_lead'),
      'clients.view': 'all',
      'approvals.manage': 'all',
      'tasks.view': 'all',
      'tasks.edit': 'all',
      'tasks.assign': 'all',
      'workload.view': 'all',
      'time.view': 'all',
      'pr.view': true,
      'attendance.view': 'all',
      'leave.view': 'all',
      'leave.approve': 'all',
      'people.view': 'all',
      'hiring.view': true,
      'dash.overview': true,
      'dash.attendance': true,
      'dash.clients': true,
      'settings.boards': true,
      'data.export': true,
    },
  },
  {
    key: 'hr_accounts',
    after: 'hr',
    name: 'HR & accounts',
    description: 'One person doing both desks: people, attendance, leave and hiring, and invoices, receipts and expenses. Sees salaries, for payroll.',
    permissions: { ...either(template('hr'), template('accounts')), 'people.salary': true },
  },
];

export interface TeamMember {
  key: string;
  name: string;
  role: 'founder' | 'team_lead' | 'creative' | 'ops' | 'hr_accounts';
  title: string;
  boards: BoardKey[];
  desk: string | null;
  mgr: string | null;
  tone: Tone;
  employment?: Member['hr']['employment'];
}

/**
 * The owner's seat. The job descriptions call it "the Management" and name nobody; the founder's
 * name, Ramshina Mahmood, was given on 5 December 2026. The key stays `management`, so the ids
 * made from it do not change.
 */
export const OWNER: TeamMember = { key: 'management', name: 'Ramshina Mahmood', role: 'founder', title: 'Founder', boards: [], desk: 'Management', mgr: null, tone: 'lilac' };

export const TEAM: TeamMember[] = [
  { key: 'fasna', name: 'Fasna', role: 'ops', title: 'Operations manager', boards: [], desk: 'Management', mgr: 'management', tone: 'blush' },
  { key: 'aparna', name: 'Aparna', role: 'hr_accounts', title: 'HR & accounts', boards: [], desk: 'HR & accounts', mgr: 'fasna', tone: 'mint' },
  { key: 'shajan', name: 'Shajan', role: 'team_lead', title: 'Video creative director', boards: ['video'], desk: null, mgr: 'management', tone: 'butter' },
  { key: 'shifana', name: 'Shifana', role: 'team_lead', title: 'Production coordinator', boards: ['video'], desk: null, mgr: 'fasna', tone: 'peach' },
  { key: 'adhila', name: 'Adhila', role: 'creative', title: 'Assistant production coordinator', boards: ['video'], desk: null, mgr: 'shifana', tone: 'blush' },
  { key: 'adharsh', name: 'Adharsh', role: 'creative', title: 'Videographer', boards: ['video'], desk: null, mgr: 'shifana', tone: 'sky' },
  { key: 'akshay', name: 'Akshay', role: 'creative', title: 'Video editor', boards: ['video'], desk: null, mgr: 'shifana', tone: 'lav' },
  { key: 'afna', name: 'Afna', role: 'creative', title: 'Video editor', boards: ['video'], desk: null, mgr: 'shifana', tone: 'mint' },
  { key: 'subhash', name: 'Subhash', role: 'team_lead', title: 'Head of designs', boards: ['posters', 'design'], desk: null, mgr: 'shajan', tone: 'lilac' },
  { key: 'vipin', name: 'Vipin', role: 'creative', title: 'Graphic designer', boards: ['posters', 'design'], desk: null, mgr: 'subhash', tone: 'peach' },
  { key: 'hathim', name: 'Hathim', role: 'creative', title: 'Graphic designer', boards: ['posters', 'design'], desk: null, mgr: 'subhash', tone: 'sky' },
  { key: 'dilha', name: 'Dilha', role: 'creative', title: 'Junior graphic designer', boards: ['posters', 'design'], desk: null, mgr: 'subhash', tone: 'blush' },
  { key: 'sreerag', name: 'Sreerag', role: 'team_lead', title: 'Performance marketer', boards: ['web'], desk: null, mgr: 'fasna', tone: 'butter' },
  { key: 'ayishahida', name: 'Ayisha Hida', role: 'creative', title: 'Junior performance marketer', boards: ['web'], desk: null, mgr: 'sreerag', tone: 'lav' },
  { key: 'nazim', name: 'Nazim', role: 'creative', title: 'Digital marketing intern', boards: ['web', 'social'], desk: null, mgr: 'sreerag', tone: 'mint', employment: 'intern' },
  { key: 'ayishashaima', name: 'Ayisha Shaima', role: 'creative', title: 'Social media intern', boards: ['social'], desk: null, mgr: 'fasna', tone: 'peach', employment: 'intern' },
  { key: 'nishana', name: 'Nishana', role: 'team_lead', title: 'Personal branding strategist · Content team lead', boards: ['social', 'strategy'], desk: null, mgr: 'fasna', tone: 'lilac' },
  { key: 'hridhya', name: 'Hridhya', role: 'creative', title: 'Content writer', boards: ['social', 'web'], desk: null, mgr: 'nishana', tone: 'sky' },
];

/** Who leads each board, where a job description says who runs that work. The rest have no lead yet. */
export const BOARD_LEAD: Partial<Record<BoardKey, string>> = {
  design: 'subhash',
  posters: 'subhash',
  video: 'shifana',
  web: 'sreerag',
  social: 'nishana',
  strategy: 'nishana',
};

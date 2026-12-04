import { describe, expect, it } from 'vitest';
import {
  atLeast,
  can,
  everything,
  isScoped,
  normalizePermissions,
  PERMISSION_GROUPS,
  PERMISSION_KEYS,
  permissionDef,
  PERMISSIONS,
  ROLE_TEMPLATES,
  scopeOf,
  scopeRank,
  scopesOf,
  type PermissionKey,
  type PermissionMap,
  type Scope,
} from './permissions';

const role = (permissions: PermissionMap, system: 'owner' | null = null) => ({ system, permissions });

describe('the catalogue', () => {
  it('gives every permission a group, a label and help', () => {
    expect(PERMISSION_KEYS.length).toBeGreaterThan(40);
    for (const key of PERMISSION_KEYS) {
      const d = permissionDef(key);
      expect(PERMISSION_GROUPS, key).toContain(d.group);
      expect(d.label.length, key).toBeGreaterThan(0);
      expect(d.help.length, key).toBeGreaterThan(0);
    }
  });

  it('starts every scope at none and orders its levels from narrow to wide', () => {
    for (const key of PERMISSION_KEYS) {
      const scopes = scopesOf(key);
      expect(scopes[0], key).toBe('none');
      expect(scopes[scopes.length - 1], key).toBe('all');
      for (let i = 1; i < scopes.length; i++) expect(scopeRank(scopes[i]), key).toBeGreaterThan(scopeRank(scopes[i - 1]));
    }
  });

  it('describes every level a scope can take', () => {
    for (const key of PERMISSION_KEYS) {
      if (!isScoped(key)) continue;
      const d = permissionDef(key);
      for (const s of scopesOf(key)) if (s !== 'none') expect(d.levels?.[s], `${key} · ${s}`).toBeTruthy();
    }
  });

  it('reads a flag as none or all', () => {
    expect(isScoped('leads.assign')).toBe(false);
    expect(scopesOf('leads.assign')).toEqual(['none', 'all']);
    expect(isScoped('tasks.view')).toBe(true);
    expect(scopesOf('leave.approve')).toEqual(['none', 'team', 'all']);
    expect(scopesOf('leads.view')).toEqual(['none', 'own', 'all']);
  });

  it('uses every group', () => {
    const used = new Set(PERMISSION_KEYS.map((k) => PERMISSIONS[k].group));
    expect([...used].sort()).toEqual([...PERMISSION_GROUPS].sort());
  });
});

describe('scopeOf', () => {
  it('gives the owner everything, whatever the stored map says', () => {
    const owner = role({}, 'owner');
    const stripped = role(Object.fromEntries(PERMISSION_KEYS.map((k) => [k, isScoped(k) ? 'none' : false])) as PermissionMap, 'owner');
    for (const key of PERMISSION_KEYS) {
      expect(scopeOf(owner, key), key).toBe('all');
      expect(scopeOf(stripped, key), key).toBe('all');
      expect(can(owner, key), key).toBe(true);
    }
  });

  it('gives a role with nothing set nothing', () => {
    for (const key of PERMISSION_KEYS) expect(scopeOf(role({}), key), key).toBe('none');
  });

  it('reads flags and levels', () => {
    const r = role({ 'leads.assign': true, 'leads.delete': false, 'tasks.view': 'team', 'leads.view': 'own' });
    expect(scopeOf(r, 'leads.assign')).toBe('all');
    expect(scopeOf(r, 'leads.delete')).toBe('none');
    expect(scopeOf(r, 'tasks.view')).toBe('team');
    expect(scopeOf(r, 'leads.view')).toBe('own');
    expect(can(r, 'leads.assign')).toBe(true);
    expect(can(r, 'leads.delete')).toBe(false);
    expect(can(r, 'tasks.view')).toBe(true);
    expect(can(r, 'tasks.edit')).toBe(false);
  });

  it('buys nothing with a level the catalogue does not allow', () => {
    // Leads have no "team" level; leave approval has no "own".
    expect(scopeOf(role({ 'leads.view': 'team' }), 'leads.view')).toBe('none');
    expect(scopeOf(role({ 'leave.approve': 'own' }), 'leave.approve')).toBe('none');
    expect(scopeOf(role({ 'leads.assign': 'own' as unknown as boolean }), 'leads.assign')).toBe('none');
  });

  it('compares levels', () => {
    const r = role({ 'tasks.view': 'team' });
    expect(atLeast(r, 'tasks.view', 'own')).toBe(true);
    expect(atLeast(r, 'tasks.view', 'team')).toBe(true);
    expect(atLeast(r, 'tasks.view', 'all')).toBe(false);
    expect(atLeast(r, 'tasks.edit', 'none')).toBe(true);
    expect(atLeast(r, 'tasks.edit', 'own')).toBe(false);
    expect((['none', 'own', 'team', 'all'] as Scope[]).map(scopeRank)).toEqual([0, 1, 2, 3]);
  });
});

describe('normalizePermissions', () => {
  it('writes every permission out, so a stored role has no holes', () => {
    const n = normalizePermissions({ 'tasks.view': 'team', 'leads.assign': true });
    expect(Object.keys(n).sort()).toEqual([...PERMISSION_KEYS].sort());
    expect(n['tasks.view']).toBe('team');
    expect(n['leads.assign']).toBe(true);
    expect(n['tasks.edit']).toBe('none');
    expect(n['leads.delete']).toBe(false);
  });

  it('drops values that are not legal for the permission', () => {
    const n = normalizePermissions({ 'leads.view': 'team', 'leave.approve': 'own', 'tasks.view': true as unknown as Scope, 'leads.assign': 'all' as unknown as boolean });
    expect(n['leads.view']).toBe('none');
    expect(n['leave.approve']).toBe('none');
    expect(n['tasks.view']).toBe('none');
    expect(n['leads.assign']).toBe(false);
  });

  it('holds everything in everything()', () => {
    const all = everything();
    for (const key of PERMISSION_KEYS) {
      expect(all[key], key).toBe(isScoped(key) ? 'all' : true);
      expect(scopeOf(role(all), key), key).toBe('all');
    }
  });
});

describe('the starter roles', () => {
  it('are the eight the proposal names, with one owner', () => {
    expect(ROLE_TEMPLATES.map((t) => t.key)).toEqual(['founder', 'account_lead', 'team_lead', 'creative', 'pr', 'sales', 'hr', 'accounts']);
    expect(ROLE_TEMPLATES.filter((t) => t.system === 'owner').map((t) => t.key)).toEqual(['founder']);
    expect(new Set(ROLE_TEMPLATES.map((t) => t.name)).size).toBe(ROLE_TEMPLATES.length);
  });

  it('use only permissions that exist, at levels the catalogue allows', () => {
    for (const t of ROLE_TEMPLATES) {
      for (const [key, value] of Object.entries(t.permissions) as Array<[PermissionKey, Scope | boolean]>) {
        expect(PERMISSION_KEYS, `${t.key} · ${key}`).toContain(key);
        if (isScoped(key)) expect(scopesOf(key), `${t.key} · ${key} = ${String(value)}`).toContain(value);
        else expect(typeof value, `${t.key} · ${key}`).toBe('boolean');
      }
    }
  });

  it('normalise to a full map that grants exactly what the template wrote', () => {
    for (const t of ROLE_TEMPLATES) {
      const n = normalizePermissions(t.permissions);
      expect(Object.keys(n).length, t.key).toBe(PERMISSION_KEYS.length);
      for (const key of PERMISSION_KEYS) {
        const legal = isScoped(key) ? scopesOf(key).includes(n[key] as Scope) : typeof n[key] === 'boolean';
        expect(legal, `${t.key} · ${key}`).toBe(true);
        // Normalising must not widen or narrow a role.
        expect(scopeOf({ system: null, permissions: n }, key), `${t.key} · ${key}`).toBe(scopeOf({ system: null, permissions: t.permissions }, key));
      }
    }
  });

  it('let everyone see their own attendance, leave, record and expenses', () => {
    for (const t of ROLE_TEMPLATES) {
      for (const key of ['attendance.view', 'leave.view', 'people.view', 'expenses.view'] as PermissionKey[]) {
        expect(can(t, key), `${t.key} · ${key}`).toBe(true);
      }
    }
  });

  it('keep salaries, roles and the audit log with the founder', () => {
    for (const t of ROLE_TEMPLATES) {
      const founder = t.key === 'founder';
      expect(can(t, 'people.salary'), t.key).toBe(founder);
      expect(can(t, 'settings.roles'), t.key).toBe(founder);
      expect(can(t, 'audit.view'), t.key).toBe(founder);
      expect(can(t, 'settings.workspace'), t.key).toBe(founder);
    }
  });

  it('keep each role inside the lines the proposal drew', () => {
    const by = Object.fromEntries(ROLE_TEMPLATES.map((t) => [t.key, t]));
    // Sales: leads and quotations, no delivery, no client money.
    expect(scopeOf(by.sales, 'leads.view')).toBe('own');
    expect(can(by.sales, 'tasks.view')).toBe(false);
    expect(can(by.sales, 'clients.money')).toBe(false);
    expect(can(by.sales, 'invoices.view')).toBe(false);
    // Creative: their cards and boards; no leads, no money, nobody else's records.
    expect(scopeOf(by.creative, 'tasks.view')).toBe('team');
    expect(scopeOf(by.creative, 'tasks.edit')).toBe('own');
    expect(can(by.creative, 'leads.view')).toBe(false);
    expect(can(by.creative, 'clients.money')).toBe(false);
    expect(can(by.creative, 'invoices.view')).toBe(false);
    expect(scopeOf(by.creative, 'people.view')).toBe('own');
    expect(can(by.creative, 'leave.approve')).toBe(false);
    // HR: people, no client money.
    expect(scopeOf(by.hr, 'attendance.view')).toBe('all');
    expect(scopeOf(by.hr, 'leave.approve')).toBe('all');
    expect(can(by.hr, 'clients.money')).toBe(false);
    expect(can(by.hr, 'clients.view')).toBe(false);
    // Accounts: invoices and expenses, no hiring.
    expect(scopeOf(by.accounts, 'invoices.edit')).toBe('all');
    expect(can(by.accounts, 'invoices.approve')).toBe(true);
    expect(can(by.accounts, 'hiring.view')).toBe(false);
    expect(can(by.accounts, 'tasks.view')).toBe(false);
    // Team lead: their board and their people's leave.
    expect(scopeOf(by.team_lead, 'leave.approve')).toBe('team');
    expect(scopeOf(by.team_lead, 'tasks.assign')).toBe('team');
    // PR: the tracker.
    expect(can(by.pr, 'pr.edit')).toBe(true);
    expect(can(by.creative, 'pr.view')).toBe(false);
  });
});

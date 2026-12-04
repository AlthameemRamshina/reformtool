/**
 * Sign-in.
 *
 * A stand-in for Supabase Auth: it identifies a person by email and checks no password.
 * Below the form each workspace lists its people by role, so any seat can be tried with
 * one click. With a real backend this page keeps the form and loses the list.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowRight, Mail, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, signIn, store } from '@/data';
import type { Member, Role, Tenant, User } from '@/domain/types';
import { sortBy } from '@/lib/util';
import { Avatar, Button, Field, Input, Pill } from '@/ui';

interface Seat {
  user: User;
  member: Member;
  role: Role;
}

function useDirectory(): { tenants: Array<{ tenant: Tenant; seats: Seat[] }>; admins: User[] } {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return useMemo(() => {
    const t = state.tables;
    const tenants = sortBy(t.tenants, (x) => x.createdAt).map((tenant) => {
      const seats: Seat[] = [];
      for (const member of t.members) {
        if (member.tenantId !== tenant.id || member.status === 'deactivated') continue;
        const user = t.users.find((u) => u.id === member.userId);
        const role = t.roles.find((r) => r.id === member.roleId && r.tenantId === tenant.id);
        if (user && role) seats.push({ user, member, role });
      }
      return { tenant, seats: sortBy(seats, (s) => s.role.position, (s) => s.user.name) };
    });
    return { tenants, admins: t.users.filter((u) => u.platformAdmin) };
  }, [state.tables]);
}

export function SignIn() {
  const navigate = useNavigate();
  const { tenants, admins } = useDirectory();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');

  const enter = (address: string, tenantId?: string) => {
    try {
      signIn(address, tenantId);
      navigate('/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto grid max-w-[1120px] grid-cols-1 gap-10 px-6 py-12 lg:grid-cols-[400px_1fr]">
        <div className="lg:sticky lg:top-12 lg:self-start">
          <div className="grid size-11 place-items-center rounded-[12px] bg-ink text-[16px] font-bold text-white">
            W<span className="text-here">.</span>
          </div>
          <h1 className="mt-6 text-[26px] leading-tight font-semibold tracking-[-0.02em]">Sign in to your workspace</h1>
          <p className="mt-2 text-md text-ink2">Leads, projects, attendance and dashboards for the whole agency, in one place.</p>
          <form
            className="mt-7 flex flex-col gap-3 rounded-card border border-line bg-white p-[18px] shadow-card"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!email.trim()) return setError('Enter your work email.');
              enter(email);
            }}
          >
            <Field label="Work email" error={error || undefined}>
              <Input
                type="email"
                autoComplete="email"
                autoFocus
                placeholder="you@agency.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError('');
                }}
                left={<Mail size={15} className="text-ink3" />}
              />
            </Field>
            <Button variant="primary" type="submit" iconRight={ArrowRight}>
              Continue
            </Button>
            <p className="text-xs text-ink3">This build has no backend yet, so no password is asked for. An invited person’s first sign-in accepts the invitation.</p>
          </form>
        </div>

        <div className="flex flex-col gap-6">
          <div>
            <h2 className="text-lg font-semibold">{tenants.length > 1 ? 'Workspaces' : 'Who is signing in?'}</h2>
            <p className="mt-1 text-sm text-ink2">
              Pick anyone to see the workspace as their role does.{tenants.length > 1 ? ' Each workspace is a separate tenant: its people, clients and numbers never appear in the other.' : ''}
            </p>
          </div>
          {tenants.map(({ tenant, seats }) => (
            <section key={tenant.id} className="rounded-card border border-line bg-white shadow-card">
              <header className="flex items-center gap-3 border-b border-line px-[18px] py-3.5">
                <span className="grid size-9 place-items-center rounded-[10px] text-[13px] font-bold text-white" style={{ background: tenant.brand.ink }}>
                  {tenant.wordmark[0].slice(0, 1)}
                  <span style={{ color: tenant.brand.here }}>{(tenant.wordmark[1] ?? '').slice(0, 1)}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-md font-semibold">{tenant.name}</div>
                  <div className="text-xs text-ink3">
                    {seats.length} people · {tenant.country}
                  </div>
                </div>
                {tenant.status === 'suspended' ? <Pill tone="bad">Suspended</Pill> : null}
              </header>
              <ul className="grid grid-cols-1 gap-px p-2 sm:grid-cols-2">
                {seats.map((s) => (
                  <li key={s.member.id}>
                    <button type="button" onClick={() => enter(s.user.email, tenant.id)} className="ui-press flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-bg">
                      <Avatar name={s.user.name} tone={s.user.tone} size={32} title="" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{s.user.name}</span>
                        <span className="block truncate text-xs text-ink3">{s.member.title && s.member.title !== s.role.name ? `${s.role.name} · ${s.member.title}` : s.role.name}</span>
                      </span>
                      {s.member.status === 'invited' ? <Pill tone="warn">Invited</Pill> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {admins.length ? (
            <section className="rounded-card border border-line bg-white shadow-card">
              <header className="flex items-center gap-3 border-b border-line px-[18px] py-3.5">
                <span className="grid size-9 place-items-center rounded-[10px] bg-line2 text-ink2">
                  <ShieldCheck size={17} />
                </span>
                <div>
                  <div className="text-md font-semibold">Platform</div>
                  <div className="text-xs text-ink3">Runs the tenants. Sees counts, never a tenant’s data.</div>
                </div>
              </header>
              <ul className="p-2">
                {admins.map((u) => (
                  <li key={u.id}>
                    <button type="button" onClick={() => enter(u.email)} className="ui-press flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-bg">
                      <Avatar name={u.name} tone={u.tone} size={32} title="" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{u.name}</span>
                        <span className="block truncate text-xs text-ink3">{u.email}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

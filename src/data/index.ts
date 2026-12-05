/** The data layer's public face. Screens import from here and from `@/data/actions`. */
export { useAct, useNow, useSessionState, useView, errorMessage, setNotifier, type Ran, type Runner } from './hooks';
export { type View, type Person } from './view';
export { signIn, signOut, switchTenant, viewAs, membershipsOf, type Membership, type SessionState } from './session';
export { now, todayIn, travelTo, isTravelling, clockOffset } from './clock';
export { boot, resetDemo } from './boot';
export { store } from './store';
export { isLive, isRemote } from './remote/config';
export { signInLive, setPasswordLive, setSignInLive, signInsLive } from './remote/live';
export type { SignIn } from './remote/types';
export { subscribeSync, syncStatus, type SyncStatus } from './remote/sync';

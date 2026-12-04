import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from './Button';
import { Icon } from './icons';

export interface ErrorBoundaryProps {
  /** What to show instead. A function is given the error and a way to try again. */
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  onError?: (error: Error, info: ErrorInfo) => void;
  /** When any of these change, the boundary clears itself: pass the route's path. */
  resetKeys?: ReadonlyArray<unknown>;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Keeps one broken screen from taking the whole tool down. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  override componentDidUpdate(prev: ErrorBoundaryProps): void {
    if (!this.state.error) return;
    const a = prev.resetKeys ?? [];
    const b = this.props.resetKeys ?? [];
    if (a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]))) this.reset();
  }

  reset = (): void => this.setState({ error: null });

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { fallback } = this.props;
    if (typeof fallback === 'function') return fallback(error, this.reset);
    if (fallback !== undefined) return fallback;
    return (
      <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
        <span className="mb-1.5 grid size-12 place-items-center rounded-full bg-action-tint text-action-ink">
          <Icon icon={TriangleAlert} size={20} />
        </span>
        <div className="text-md font-semibold">This part of the page stopped working</div>
        <div className="max-w-[420px] text-sm text-ink2">Nothing you entered elsewhere is lost. Try again; if it keeps happening, tell whoever looks after the workspace what you were doing.</div>
        <code className="mt-1 max-w-[520px] truncate rounded-[6px] bg-line2 px-2 py-1 text-xs text-ink2">{error.message || 'Unknown error'}</code>
        <div className="mt-2.5">
          <Button variant="dark" onClick={this.reset}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
}

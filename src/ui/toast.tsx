import { Toaster as SonnerToaster, toast } from 'sonner';

/**
 * toast('Saved') · toast.success('Lead added') · toast.error('Could not save', { description })
 * Mounted once by KitProvider.
 */
export { toast };

export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      gap={10}
      visibleToasts={4}
      duration={4000}
      toastOptions={{ classNames: { toast: 'ui-toast' } }}
    />
  );
}

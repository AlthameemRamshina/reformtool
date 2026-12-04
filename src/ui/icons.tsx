import type { LucideIcon, LucideProps } from 'lucide-react';

/** Any lucide-react icon component: `import { Plus } from 'lucide-react'`. */
export type IconType = LucideIcon;

export interface IconProps extends Omit<LucideProps, 'ref'> {
  icon: IconType;
}

/** A lucide icon at the concept's weight: 16px, stroke 1.8, hidden from screen readers. */
export function Icon({ icon: Cmp, size = 16, strokeWidth = 1.8, ...rest }: IconProps) {
  return <Cmp size={size} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...rest} />;
}

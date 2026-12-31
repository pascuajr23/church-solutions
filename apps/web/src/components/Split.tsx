import type { ReactNode } from 'react';

/**
 * Two panels side by side on wide screens: a list, and what is open from it. Each scrolls by itself.
 * On small screens only one shows: the open one when there is one, otherwise the list.
 */
export const Split = ({
  list,
  children,
  label,
}: {
  list: ReactNode;
  children?: ReactNode;
  label: string;
}) => (
  <div className={children ? 'split has-open' : 'split'}>
    <section className="split-list" aria-label={label}>
      {list}
    </section>
    <div className="split-open">{children}</div>
  </div>
);

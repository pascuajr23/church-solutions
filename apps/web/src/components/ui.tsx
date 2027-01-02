import {
  createContext,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import type { ApiError } from '../api';
import { t } from '../strings';

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  name: string;
  hint?: string;
  error?: ApiError | null;
}
const QUARTER_HOUR = 900; // seconds
/** Shows the server's message for this field, next to the field. */
export function Field({ label, hint, error, name, ...input }: FieldProps) {
  const id = useId();
  const problem = error?.problem.fields?.[name];
  const note = problem ?? hint;
  const check = input.type === 'checkbox';
  const control = (
    <input
      step={/time/.test(input.type ?? '') ? QUARTER_HOUR : undefined}
      id={id}
      name={name}
      aria-invalid={!!problem}
      aria-describedby={note ? `${id}-note` : undefined}
      {...input}
    />
  );
  return (
    <div className={check ? 'field check' : 'field'}>
      {check && control}
      <label htmlFor={id}>{label}</label>
      {!check && control}
      {note && (
        <span
          id={`${id}-note`}
          className={problem ? 'field-error' : 'hint'}
          role={problem ? 'alert' : undefined}
        >
          {note}
        </span>
      )}
    </div>
  );
}

export function Banner({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  const icon = { good: '✓', warn: '!', bad: '✕', info: 'i' }[tone];
  return (
    <div className={`banner ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      <span className="banner-icon" aria-hidden="true">
        {icon}
      </span>
      <div>{children}</div>
    </div>
  );
}

export const ErrorBanner = ({ error }: { error: ApiError | null | undefined }) =>
  error ? <Banner tone="bad">{error.message}</Banner> : null;

export function Loaded<T>({
  of,
  children,
  skeleton,
}: {
  of: UseQueryResult<T, ApiError>;
  children: (data: T) => ReactNode;
  /** The shape of what is coming, in the same boxes, so nothing moves when it arrives. */
  skeleton?: ReactNode;
}) {
  const ready = of.data !== undefined;
  const show = useShown(of);
  if (show) return children(of.data as T);
  if (of.error) return <ErrorBanner error={of.error} />;
  const shape = skeleton ? <Placeholder>{skeleton}</Placeholder> : <Skeleton />;
  // Ready but others are not: drawn out of sight, so what is inside starts loading and its photos download too.
  return ready ? (
    <>
      {shape}
      <div hidden>{children(of.data as T)}</div>
    </>
  ) : (
    shape
  );
}

/** Whether a query's data may be drawn yet: once every loader on the page has its data (see Settle). */
export function useShown(of: { data: unknown; isLoading: boolean }) {
  const page = useContext(PageLoad);
  const [shown, setShown] = useState(false);
  const [late, setLate] = useState(false);
  // Waiting for data holds the whole page on its placeholders. A disabled query never loads, so it holds nothing.
  useLayoutEffect(() => (page && of.isLoading ? page.hold() : undefined), [page, of.isLoading]);
  useEffect(() => {
    if (shown) return;
    const most = setTimeout(() => setLate(true), MOST_WAIT);
    return () => clearTimeout(most);
  }, [shown]);
  // Once the page has appeared, a part drawn afresh (or opened later) shows as soon as it has its data.
  const show = of.data !== undefined && (shown || !page || page.held === 0 || late || page.appeared());
  useEffect(() => {
    if (!show) return;
    setShown(true);
    page?.appear();
  }, [show, page]);
  return show;
}

/** Nobody waits longer than this for the slowest part of a page. */
const MOST_WAIT = 4000;
const PageLoad = createContext<{
  held: number;
  hold: () => () => void;
  appeared: () => boolean;
  appear: () => void;
} | null>(null);

/** Keeps every loader of a page on its placeholder until all have their data, then everything appears at once. */
export function Settle({ children }: { children: ReactNode }) {
  const [held, setHeld] = useState(0);
  const { pathname } = useLocation();
  // The address that has appeared: another address starts waiting again.
  const shownAt = useRef<string | null>(null);
  const hold = useCallback(() => {
    setHeld((n) => n + 1);
    return () => setHeld((n) => n - 1);
  }, []);
  const value = useMemo(
    () => ({
      held,
      hold,
      appeared: () => shownAt.current === pathname,
      appear: () => void (shownAt.current = pathname),
    }),
    [held, hold, pathname],
  );
  return <PageLoad.Provider value={value}>{children}</PageLoad.Provider>;
}

/** Wraps shapes made of the page's own layout, so screen readers hear one word and nothing inside. */
export const Placeholder = ({ children }: { children: ReactNode }) => (
  <div className="placeholder" role="status" aria-label={t.loading}>
    <div aria-hidden="true">{children}</div>
  </div>
);

/** One grey shape. Its size comes from the class of the real thing it stands in for, or from its text. */
export const Bone = ({
  as: Tag = 'span',
  className = '',
  children,
}: {
  as?: 'span' | 'div' | 'button';
  className?: string;
  children?: ReactNode;
}) => (
  <Tag className={`bone ${className}`} tabIndex={-1}>
    {children}
  </Tag>
);

/** Grey shapes in place of a page that is still coming. Screen readers hear one word. */
export const Skeleton = ({ lines = 4 }: { lines?: number }) => (
  <div className="skeleton" role="status" aria-label={t.loading}>
    {Array.from({ length: lines }, (_, i) => (
      <span key={i} />
    ))}
  </div>
);

interface DialogProps {
  title: string;
  children?: ReactNode;
  confirm: string;
  danger?: boolean;
  busy?: boolean;
  error?: ApiError | null;
  onConfirm: (form: FormData) => void;
  onClose: () => void;
}
/** The native dialog keeps focus inside and closes with Escape. */
export function Dialog({ title, children, confirm, danger, busy, error, onConfirm, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onConfirm(new FormData(e.currentTarget));
  };
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={titleId}>
      <form onSubmit={submit}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <ErrorBanner error={error} />
        <div className="actions">
          <button className={danger ? 'danger' : 'primary'} disabled={busy}>
            {confirm}
          </button>
          <button type="button" onClick={onClose}>
            Go back
          </button>
        </div>
      </form>
    </dialog>
  );
}

export const Reason = ({ error }: { error?: ApiError | null }) => (
  <Field label="Reason" name="reason" required maxLength={500} autoFocus error={error} />
);

export function Status({ value, tag }: { value: string; tag?: boolean }) {
  const tone =
    {
      published: 'good',
      active: 'good',
      approved: 'good',
      closed: 'info',
      pending: 'warn',
      cancelled: 'bad',
      voided: 'bad',
      rejected: 'bad',
    }[value] ?? 'plain';
  return (
    <span className={`status ${tone}${tag ? ' tag' : ''}`}>{value[0]!.toUpperCase() + value.slice(1)}</span>
  );
}

/** The house headline style: the last word set in gold italic serif. */
export function Headline({ children }: { children: string }) {
  const words = children.trim().split(/\s+/);
  const last = words.pop();
  return (
    <h1 className="headline">
      {words.join(' ')} <em>{last}</em>
    </h1>
  );
}

/** Loading shapes drawn with the boxes the real lists use, so nothing moves when they arrive. */
export const CardBones = ({ n = 4 }: { n?: number }) => (
  <ul className="cards">
    {Array.from({ length: n }, (_, i) => (
      <li key={i} className="panel">
        <h3>
          <Bone>A name of a group</Bone>
        </h3>
        <p>
          <Bone>Some of what it has</Bone>
        </p>
        <p className="hint">
          <Bone>Who leads it, how many</Bone>
        </p>
      </li>
    ))}
  </ul>
);
export const TableBones = ({ cols, rows = 6 }: { cols: string[]; rows?: number }) => (
  <table>
    <thead>
      <tr>
        {cols.map((c) => (
          <th key={c}>{c}</th>
        ))}
      </tr>
    </thead>
    <tbody>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i}>
          {cols.map((c) => (
            <td key={c}>
              <Bone>{c}</Bone>
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);
export const RowBones = ({ n = 4, action }: { n?: number; action?: string }) => (
  <ul className="event-list">
    {Array.from({ length: n }, (_, i) => (
      <li key={i}>
        <div>
          <h3>
            <Bone>A name here</Bone>
          </h3>
          <p className="hint">
            <Bone>Who leads it, and how many</Bone>
          </p>
        </div>
        {action && (
          <div className="actions">
            <Bone as="button">{action}</Bone>
          </div>
        )}
      </li>
    ))}
  </ul>
);

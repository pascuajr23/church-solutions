import { type FormEvent, type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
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
  const check = input.type === 'checkbox';
  const control = (
    <input
      step={/time/.test(input.type ?? '') ? QUARTER_HOUR : undefined}
      id={id}
      name={name}
      aria-invalid={!!problem}
      aria-describedby={`${id}-note`}
      {...input}
    />
  );
  return (
    <div className={check ? 'field check' : 'field'}>
      {check && control}
      <label htmlFor={id}>{label}</label>
      {!check && control}
      <span id={`${id}-note`} className={problem ? 'field-error' : 'hint'}>
        {problem ?? hint}
      </span>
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
}: {
  of: UseQueryResult<T, ApiError>;
  children: (data: T) => ReactNode;
}) {
  if (of.data !== undefined) return children(of.data);
  if (of.error) return <ErrorBanner error={of.error} />;
  return <Skeleton />;
}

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
  useEffect(() => ref.current?.showModal(), []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onConfirm(new FormData(e.currentTarget));
  };
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <form onSubmit={submit}>
        <h2>{title}</h2>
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

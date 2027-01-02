import { useState } from 'react';
import { useAction } from '../api';
import { ErrorBanner } from './ui';

const FIELDS = {
  birthDate: { label: 'Birth date', type: 'date' },
  phone: { label: 'Phone', type: 'tel' },
  email: { label: 'Email', type: 'email' },
  sex: { label: 'Male or female', type: 'select' },
} as const;
export type Fillable = keyof typeof FIELDS;

/** Fills one missing detail where it is seen, without opening the whole record. Never changes what is there. */
export function FillField({ id, field, onDone }: { id: string; field: Fillable; onDone?: () => void }) {
  const [value, setValue] = useState('');
  const fill = useAction('fillAttendee', onDone);
  const { label, type } = FIELDS[field];
  return (
    <form
      className="fill-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) fill.mutate({ params: { id }, body: { [field]: value.trim() } });
      }}
    >
      {type === 'select' ? (
        <select aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} required>
          <option value="">Choose</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
      ) : (
        <input
          aria-label={label}
          type={type}
          value={value}
          max={type === 'date' ? new Date().toISOString().slice(0, 10) : undefined}
          placeholder={type === 'date' ? undefined : label}
          onChange={(e) => setValue(e.target.value)}
          required
        />
      )}
      <button disabled={fill.isPending}>Save</button>
      <ErrorBanner error={fill.error} />
    </form>
  );
}

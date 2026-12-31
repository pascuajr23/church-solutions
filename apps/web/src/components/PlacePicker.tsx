import type { Place } from '@church/api-contract';
import { type ReactNode, useState } from 'react';
import { Check, Chevron } from './icons';
import { Popover } from './Popover';

export interface Option {
  id: string;
  name: string;
  hint?: string | null;
  /** Steps to the right, for places under a hub. */
  depth?: number;
}

/** Every place under the one above it, by name. */
export function inTree<T extends Pick<Place, 'id' | 'name' | 'parentId'>>(places: T[]) {
  const known = new Set(places.map((p) => p.id));
  const walk = (parent: string | null, depth: number): (T & { depth: number })[] =>
    places
      .filter((p) => (p.parentId && known.has(p.parentId) ? p.parentId : null) === parent)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .flatMap((p) => [{ ...p, depth }, ...walk(p.id, depth + 1)]);
  return walk(null, 0);
}

/** Chooses one of many places by typing part of its name. */
export function PlacePicker({
  options,
  value,
  onChange,
  button,
  label,
  search,
  none,
}: {
  options: Option[];
  value: string;
  onChange: (id: string) => void;
  button?: ReactNode;
  /** What the button is for, read out before the chosen name. */
  label: string;
  search: string;
  none: string;
}) {
  const [term, setTerm] = useState('');
  const words = term.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length
    ? options.filter((o) => words.every((w) => `${o.name} ${o.hint ?? ''}`.toLowerCase().includes(w)))
    : options;
  const chosen = options.find((o) => o.id === value);
  return (
    <Popover
      className="place-picker"
      label={`${label}: ${chosen?.name ?? 'none'}`}
      button={
        button ?? (
          <>
            <span className="place-name">{chosen?.name ?? label}</span>
            <Chevron />
          </>
        )
      }
    >
      {(close) => {
        const pick = (id: string) => {
          setTerm('');
          onChange(id);
          close();
        };
        return (
          <>
            {options.length > 7 && (
              <input
                type="search"
                autoFocus
                autoComplete="off"
                aria-label={search}
                placeholder={search}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (words.length && found[0]) pick(found[0].id);
                }}
              />
            )}
            <ul>
              {found.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    aria-current={o.id === value || undefined}
                    style={{ paddingLeft: `${0.9 + (words.length ? 0 : (o.depth ?? 0) * 1.1)}rem` }}
                    onClick={() => pick(o.id)}
                  >
                    <span>
                      {o.name}
                      {o.hint && <small>{o.hint}</small>}
                    </span>
                    {o.id === value && <Check />}
                  </button>
                </li>
              ))}
            </ul>
            {!found.length && <p role="status">{none}</p>}
          </>
        );
      }}
    </Popover>
  );
}

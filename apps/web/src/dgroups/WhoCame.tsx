/** Big ticks for who came. People who are no longer listed stay counted. */
export function WhoCame({
  people,
  came,
  onChange,
}: {
  people: { id: string; name: string; note?: string | null }[];
  came: string[];
  onChange: (ids: string[]) => void;
}) {
  const others = came.filter((id) => !people.some((p) => p.id === id));
  const count = came.length - others.length;
  const all = people.length > 0 && count === people.length;
  return (
    <fieldset className="who-came">
      <legend>
        Who came{' '}
        <span className="hint" aria-live="polite">
          {count} of {people.length}
        </span>
      </legend>
      <button type="button" onClick={() => onChange(all ? others : [...others, ...people.map((p) => p.id)])}>
        {all ? 'Clear all' : 'Everyone came'}
      </button>
      <ul>
        {people.map((p) => (
          <li key={p.id}>
            <label className="tick">
              <input
                type="checkbox"
                checked={came.includes(p.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...came, p.id] : came.filter((id) => id !== p.id))
                }
              />
              <span>
                {p.name}
                {p.note && <small>{p.note}</small>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <p className="hint">
          And {others.length} {others.length === 1 ? 'person who has' : 'people who have'} left since.
        </p>
      )}
    </fieldset>
  );
}

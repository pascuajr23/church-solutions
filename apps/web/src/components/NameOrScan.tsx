import { useState } from 'react';
import { useCan } from '../session';
import { CameraIcon } from './icons';
import { PersonPicker } from './PersonPicker';
import { readPicture, Scanner } from './Scanner';

export interface Chosen {
  /** A Church ID from the search, or the QR code from the card: what the server resolves. */
  credential: string;
  name: string;
}

/** Who may look people up by name. Everyone else scans the card, since nobody remembers or types an ID. */
export const useSearchesPeople = () =>
  useCan()(
    'attendee.search_limited',
    'attendee.read',
    'user.manage',
    'dgroup.manage',
    'ministry.manage',
    'event.manage',
    'volunteer.manage',
  );

/** One person, found by name or by scanning their ID card (or a photo of it). No ID numbers to type. */
export function NameOrScan({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Chosen | null;
  onChange: (chosen: Chosen | null) => void;
}) {
  const search = useSearchesPeople();
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState('');
  if (value)
    return (
      <div className="chosen">
        <span>
          <span className="hint">{label}</span>
          <strong>{value.name}</strong>
        </span>
        <button type="button" className="link" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    );
  return (
    <div className="name-or-scan">
      {search ? (
        <PersonPicker
          label={`${label}: search by name`}
          onPick={(p) => onChange({ credential: p.churchId, name: `${p.firstName} ${p.lastName}` })}
        />
      ) : (
        <p className="field-label">{label}</p>
      )}
      <div className="actions">
        <button type="button" aria-expanded={scanning} onClick={() => setScanning(!scanning)}>
          <CameraIcon />
          {scanning ? 'Close the camera' : 'Scan their ID card'}
        </button>
        <label className="button">
          Use a photo of the card
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const text = await readPicture(file).catch(() => null);
              if (text) onChange({ credential: text, name: 'The person on the scanned card' });
              else setProblem('No QR code was found in that picture.');
            }}
          />
        </label>
      </div>
      {scanning && (
        <Scanner
          onScan={(text) => {
            setScanning(false);
            onChange({ credential: text, name: 'The person on the scanned card' });
          }}
        />
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

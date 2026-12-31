import type { Body, ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { Dialog } from '../components/ui';

type Action = Body<'eventAction'>['action'];
const ACTIONS: Record<Action, { label: string; from: string[]; explain: string }> = {
  publish: {
    label: 'Publish',
    from: ['draft'],
    explain: 'The registration page goes live and people can register during the registration period.',
  },
  close: {
    label: 'Close registration',
    from: ['published'],
    explain: 'Nobody can register online any more. Check-in keeps working. You can open it again.',
  },
  reopen: {
    label: 'Open registration again',
    from: ['closed'],
    explain: 'People can register again until the closing time.',
  },
  archive: {
    label: 'Archive',
    from: ['closed'],
    explain:
      'The event can no longer be changed and check-in stops. All records are kept. This cannot be undone.',
  },
  cancel: {
    label: 'Cancel event',
    from: ['draft', 'published'],
    explain:
      'Registration and check-in stop, and the public page says the event was cancelled. Volunteers do not get a notice, so tell them yourself. This cannot be undone.',
  },
};
const STOP_WEEKLY = {
  label: 'Stop this service',
  from: ['published'],
  explain:
    'No more dates are planned and volunteers can no longer be changed. Volunteers do not get a notice, so tell them yourself. This cannot be undone.',
};

export function EventActions({ event, only }: { event: ChurchEvent; only: Action[] }) {
  const [asking, setAsking] = useState<Action | null>(null);
  const act = useAction('eventAction', () => setAsking(null));
  const actions: Partial<typeof ACTIONS> = event.recurring ? { cancel: STOP_WEEKLY } : ACTIONS;
  const available = only.filter((a) => actions[a]?.from.includes(event.status));
  return (
    <>
      {available.map((a) => (
        <button key={a} className={a === 'publish' ? 'primary' : ''} onClick={() => setAsking(a)}>
          {actions[a]!.label}
        </button>
      ))}
      {asking && (
        <Dialog
          title={actions[asking]!.label}
          confirm={actions[asking]!.label}
          danger={asking === 'cancel'}
          busy={act.isPending}
          error={act.error}
          onClose={() => {
            setAsking(null);
            act.reset();
          }}
          onConfirm={() => act.mutate({ params: { id: event.id }, body: { action: asking } })}
        >
          <p>{actions[asking]!.explain}</p>
        </Dialog>
      )}
    </>
  );
}

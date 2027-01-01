import { useState } from 'react';
import { useAction } from '../api';
import { Dialog, Field } from '../components/ui';
import { endFor, fieldText, fromInput } from '../lib';

/** A leader plans a private event for their group. It waits for approval, then the members are invited. */
export function PlanEvent({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [sent, setSent] = useState(false);
  const propose = useAction('proposeDgroupEvent', () => setSent(true));
  if (sent)
    return (
      <Dialog title="Sent for approval" confirm="Done" onConfirm={onClose} onClose={onClose}>
        <p>Whoever looks after D-groups at your satellite will approve it. Your members are invited then.</p>
      </Dialog>
    );
  return (
    <Dialog
      title="Plan a D-group event"
      confirm="Send for approval"
      busy={propose.isPending}
      error={propose.error}
      onClose={onClose}
      onConfirm={(form) =>
        propose.mutate({
          params: { id: groupId },
          body: {
            name: fieldText(form, 'name'),
            description: fieldText(form, 'description'),
            locationText: fieldText(form, 'locationText'),
            startsAt: fromInput(start),
            endsAt: fromInput(end),
          },
        })
      }
    >
      <p className="hint">Only your group sees it. It is not on the public page.</p>
      <Field label="Name" name="name" required maxLength={150} error={propose.error} />
      <div className="pair">
        <Field
          label="Starts"
          name="startsAt"
          type="datetime-local"
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            setEnd(endFor(e.target.value, end));
          }}
          required
        />
        <Field
          label="Ends"
          name="endsAt"
          type="datetime-local"
          value={end}
          min={start}
          onChange={(e) => setEnd(e.target.value)}
          required
          error={propose.error}
        />
      </div>
      <Field
        label="Where"
        name="locationText"
        maxLength={300}
        hint="A home, or a room you would like to use"
      />
      <div className="field">
        <label htmlFor="plan-details">Details</label>
        <textarea id="plan-details" name="description" maxLength={5000} rows={3} />
      </div>
    </Dialog>
  );
}

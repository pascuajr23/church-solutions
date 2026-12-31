import type { Location } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useCan } from '../session';
import { LocationCalendar } from './LocationCalendar';

export function LocationsPage() {
  const can = useCan();
  const locations = useApi<Location[]>('listLocations');
  const [editing, setEditing] = useState<Location | 'new' | null>(null);
  return (
    <>
      <div className="title-row">
        <h1>Locations</h1>
        {can('location.manage') && (
          <button className="primary" onClick={() => setEditing('new')}>
            Add location
          </button>
        )}
      </div>
      <p>
        Rooms and halls you can choose when you create an event or a regular service. Outside venues do not
        need to be listed.
      </p>
      {!!locations.data?.length && <LocationCalendar locations={locations.data} />}
      <Loaded of={locations}>
        {(list) =>
          list.length ? (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Building or address</th>
                  <th>Seats</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((l) => (
                  <tr key={l.id}>
                    <td data-label="Name">{l.name}</td>
                    <td data-label="Building or address">{l.address ?? 'None'}</td>
                    <td data-label="Seats">{l.seats ?? 'No limit'}</td>
                    <td data-label="Status">{l.isActive ? 'In use' : 'Not in use'}</td>
                    <td>
                      {can('location.manage') && (
                        <button className="link" onClick={() => setEditing(l)}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No locations yet. Add the first one, for example Main Hall 1 or Room 1.</p>
          )
        }
      </Loaded>
      {editing && (
        <EditLocation location={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function EditLocation({ location, onClose }: { location?: Location; onClose: () => void }) {
  const create = useAction('createLocation', onClose);
  const update = useAction('updateLocation', onClose);
  const { error, isPending } = location ? update : create;
  const save = (form: FormData) => {
    const body = {
      name: fieldText(form, 'name'),
      address: fieldText(form, 'address'),
      seats: fieldText(form, 'seats') ? Number(fieldText(form, 'seats')) : null,
      isActive: !location || form.get('isActive') === 'on',
    };
    if (location) update.mutate({ params: { id: location.id }, body });
    else create.mutate({ body });
  };
  return (
    <Dialog
      title={location ? `Edit ${location.name}` : 'Add location'}
      confirm="Save location"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field label="Name" name="name" defaultValue={location?.name} required maxLength={120} error={error} />
      <Field
        label="Building or address (optional)"
        name="address"
        defaultValue={location?.address ?? ''}
        maxLength={170}
        hint="Shown with the name on the public registration page."
        error={error}
      />
      <Field
        label="Seats (optional)"
        name="seats"
        type="number"
        min={1}
        max={100000}
        defaultValue={location?.seats ?? ''}
        hint="The most guests an event here can register. Changing it does not change events already saved."
        error={error}
      />
      {location && (
        <Field
          label="In use"
          name="isActive"
          type="checkbox"
          defaultChecked={location.isActive}
          hint="Turn this off to stop offering it for new events."
        />
      )}
    </Dialog>
  );
}

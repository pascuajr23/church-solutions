import type { Location } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { CardBones, Dialog, ErrorBanner, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { LocationCalendar } from './LocationCalendar';

/** The halls and rooms of one satellite, and when each is used. */
export function Locations({ placeId }: { placeId: string }) {
  const locations = useApi<Location[]>('listLocations');
  const [editing, setEditing] = useState<Location | 'new' | null>(null);
  const addUsual = useAction('createLocation');
  // Halls of the hub or the church can be used for events here too, but they are managed there.
  const own = locations.data?.filter((l) => l.branchId === placeId) ?? [];
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Locations</h2>
          <p>Halls and rooms to choose from when you make an event. Outside venues need no entry here.</p>
        </div>
        <button className="primary" onClick={() => setEditing('new')}>
          Add location
        </button>
      </div>
      <Loaded of={locations} skeleton={<CardBones />}>
        {() =>
          own.length ? (
            <>
              <ul className="cards">
                {own.map((l) => (
                  <li key={l.id} className="panel">
                    <h3>{l.name}</h3>
                    {l.address && <p>{l.address}</p>}
                    <p className="hint">
                      {l.seats ? `${l.seats} seats` : 'No seat limit'}
                      {!l.isActive && ', not in use'}
                    </p>
                    <button aria-label={`Edit ${l.name}`} onClick={() => setEditing(l)}>
                      Edit
                    </button>
                  </li>
                ))}
              </ul>
              <LocationCalendar locations={own} />
            </>
          ) : (
            <div className="panel stack">
              <p>No locations yet. Most satellites start with these two.</p>
              <button
                disabled={addUsual.isPending}
                onClick={() => {
                  for (const name of ['Main Hall', 'Multipurpose Hall'])
                    addUsual.mutate({ body: { name, isActive: true, branchId: placeId } });
                }}
              >
                Add Main Hall and Multipurpose Hall
              </button>
              <ErrorBanner error={addUsual.error} />
            </div>
          )
        }
      </Loaded>
      {editing && (
        <EditLocation
          placeId={placeId}
          location={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function EditLocation({
  placeId,
  location,
  onClose,
}: {
  placeId: string;
  location?: Location;
  onClose: () => void;
}) {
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
    else create.mutate({ body: { ...body, branchId: placeId } });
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

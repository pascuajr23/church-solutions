import type { ChurchEvent } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Loaded } from '../components/ui';

interface Person {
  id: string;
  fullName: string;
  roles: string[];
}

export function StaffTab({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const assigned = useApi<Person[]>('getEventStaff', params);
  const directory = useApi<Person[]>('staffDirectory');
  const save = useAction('setEventStaff');
  return (
    <Loaded of={directory}>
      {(everyone) => (
        <Loaded of={assigned}>
          {(current) => (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate({
                  params,
                  body: { userIds: new FormData(e.currentTarget).getAll('user').map(String) },
                });
              }}
            >
              <p>
                Ministry heads and check-in personnel can only open the events they are assigned to.
                Administrators can open every event.
              </p>
              <fieldset>
                <legend>Assigned to this event</legend>
                {everyone.map((p) => (
                  <label key={p.id} className="tick">
                    <input
                      type="checkbox"
                      name="user"
                      value={p.id}
                      defaultChecked={current.some((c) => c.id === p.id)}
                    />
                    <span>
                      {p.fullName}
                      <small>{p.roles.join(', ')}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <ErrorBanner error={save.error} />
              {save.isSuccess && <Banner tone="good">Event staff saved.</Banner>}
              <button className="primary" disabled={save.isPending}>
                Save event staff
              </button>
            </form>
          )}
        </Loaded>
      )}
    </Loaded>
  );
}

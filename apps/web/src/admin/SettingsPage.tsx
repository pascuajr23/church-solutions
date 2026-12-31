import type { Branch, PublicSettings } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';

export function SettingsPage() {
  const save = useAction('updateSettings');
  return (
    <>
      <h1>Settings</h1>
      <Loaded of={useApi<PublicSettings>('publicSettings')}>
        {(s) => (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              save.mutate({
                body: {
                  churchName: fieldText(form, 'churchName'),
                  about: fieldText(form, 'about'),
                  privacyNotice: fieldText(form, 'privacyNotice'),
                  privacyContact: fieldText(form, 'privacyContact'),
                },
              });
            }}
          >
            <Field
              label="Church name"
              name="churchName"
              defaultValue={s.churchName}
              hint="Shown on public pages and ID cards."
              required
              maxLength={120}
              error={save.error}
            />
            <div className="field">
              <label htmlFor="about">About the church</label>
              <textarea id="about" name="about" rows={5} maxLength={3000} defaultValue={s.about} />
              <span className="hint">
                Shown at the top of the home page. For example who you are, where you meet and who is welcome.
              </span>
            </div>
            <Field
              label="Privacy contact"
              name="privacyContact"
              defaultValue={s.privacyContact}
              hint="Who to ask about personal information: a name, phone or email."
              required
              maxLength={200}
              error={save.error}
            />
            <div className="field">
              <label htmlFor="privacyNotice">Privacy notice</label>
              <textarea
                id="privacyNotice"
                name="privacyNotice"
                rows={12}
                required
                maxLength={10000}
                defaultValue={s.privacyNotice}
              />
              <span className="hint">People agree to this when they register.</span>
            </div>
            <ErrorBanner error={save.error} />
            {save.isSuccess && <Banner tone="good">Settings saved.</Banner>}
            <button className="primary" disabled={save.isPending}>
              Save settings
            </button>
          </form>
        )}
      </Loaded>
      <Satellites />
    </>
  );
}

function Satellites() {
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  return (
    <section>
      <div className="title-row">
        <h2>Satellites</h2>
        <button onClick={() => setEditing('new')}>Add satellite</button>
      </div>
      <p>
        Each satellite has its own letters at the start of new Church IDs, so you can tell where someone first
        registered.
      </p>
      <Loaded of={useApi<Branch[]>('listBranches')}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>New IDs look like</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td data-label="Name">{b.name}</td>
                  <td data-label="New IDs look like">{b.code}-XXXXX-XXXXX-X</td>
                  <td data-label="Status">{b.isActive ? 'Active' : 'Not in use'}</td>
                  <td>
                    <button className="link" onClick={() => setEditing(b)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Loaded>
      {editing && (
        <EditSatellite branch={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function EditSatellite({ branch, onClose }: { branch?: Branch; onClose: () => void }) {
  const create = useAction('createBranch', onClose);
  const update = useAction('updateBranch', onClose);
  const { error, isPending } = branch ? update : create;
  const save = (form: FormData) => {
    const name = fieldText(form, 'name');
    if (branch)
      update.mutate({ params: { id: branch.id }, body: { name, isActive: form.get('isActive') === 'on' } });
    else create.mutate({ body: { name, code: fieldText(form, 'code') } });
  };
  return (
    <Dialog
      title={branch ? `Edit ${branch.name}` : 'Add satellite'}
      confirm="Save satellite"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field label="Name" name="name" defaultValue={branch?.name} required maxLength={120} error={error} />
      {branch ? (
        <Field label="In use" name="isActive" type="checkbox" defaultChecked={branch.isActive} />
      ) : (
        <Field
          label="ID letters"
          name="code"
          required
          pattern="[A-Za-z]{2,5}"
          hint="2 to 5 letters, for example CHN. These cannot be changed later."
          error={error}
        />
      )}
    </Dialog>
  );
}

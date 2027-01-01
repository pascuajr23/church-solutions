import type { BackupDrill, BackupFile } from '@church/api-contract';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { type ApiError, download, useApi } from '../api';
import { Banner, Dialog, Field, Loaded } from '../components/ui';
import { dateTime } from '../lib';

const size = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

export function Backups() {
  const [chosen, setChosen] = useState<BackupFile | null>(null);
  const get = useMutation<Blob, ApiError, { name: string; password: string }>({
    mutationFn: (body) => download('downloadBackup', { body }),
    onSuccess: (blob, { name }) => {
      const href = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      setChosen(null);
    },
  });
  const drill = useApi<BackupDrill | null>('backupDrill').data;
  return (
    <>
      <div>
        <h2>Backups</h2>
        <p>A backup is saved every hour, and a copy goes to Cloudflare R2.</p>
        <p className="hint">
          To restore one, put the file on the server and follow “Restore a backup” in the operations guide.
        </p>
      </div>
      {drill === null && <p className="hint">No restore check has run yet. It runs once a week.</p>}
      {drill && (
        <Banner tone={drill.ok ? 'good' : 'bad'}>
          {drill.ok
            ? `Restore check passed ${dateTime(drill.checkedAt)}: the newest backup was put back in a test copy and held ${drill.people} people.`
            : `Restore check failed ${dateTime(drill.checkedAt)}: the newest backup could not be put back. Tell whoever runs the server.`}
        </Banner>
      )}
      {get.isSuccess && (
        <Banner tone="good">
          The backup was downloaded. It holds everyone's details, so keep it somewhere safe.
        </Banner>
      )}
      <Loaded of={useApi<BackupFile[]>('listBackups')}>
        {(list) =>
          list.length ? (
            <table>
              <thead>
                <tr>
                  <th>Saved</th>
                  <th>File</th>
                  <th>Size</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.name}>
                    <td data-label="Saved">{dateTime(b.savedAt)}</td>
                    <td data-label="File" className="break">
                      {b.name}
                    </td>
                    <td data-label="Size">{size(b.bytes)}</td>
                    <td>
                      <button
                        className="link"
                        aria-label={`Download the backup of ${dateTime(b.savedAt)}`}
                        onClick={() => {
                          get.reset();
                          setChosen(b);
                        }}
                      >
                        Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No backups on this server yet.</p>
          )
        }
      </Loaded>
      {chosen && (
        <Dialog
          title="Download this backup"
          confirm={get.isPending ? 'Downloading' : 'Download'}
          busy={get.isPending}
          error={get.error}
          onClose={() => setChosen(null)}
          onConfirm={(form) =>
            get.mutate({ name: chosen.name, password: String(form.get('password') ?? '') })
          }
        >
          <p>
            It holds the personal details of everyone in every satellite. Download it only to a computer you
            trust.
          </p>
          <Field
            label="Your password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
          />
        </Dialog>
      )}
    </>
  );
}

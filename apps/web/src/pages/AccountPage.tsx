import type { DgroupSummary } from '@church/api-contract';
import QRCode from 'qrcode';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Field, Headline, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useMe } from '../session';

export function AccountPage() {
  const me = useMe();
  const change = useAction('changePassword');
  const setup = useAction<'mfaSetup', { secret: string; uri: string }>(
    'mfaSetup',
    ({ uri }) => void QRCode.toDataURL(uri, { width: 240 }).then(setQr),
  );
  const [qr, setQr] = useState('');
  const [turningOff, setTurningOff] = useState(false);
  const enable = useAction('mfaEnable', () => setQr(''));
  const disable = useAction('mfaDisable', () => setTurningOff(false));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    const form = new FormData(target);
    change.mutate(
      {
        body: {
          currentPassword: String(form.get('currentPassword')),
          password: String(form.get('password')),
        },
      },
      { onSuccess: () => target.reset() },
    );
  };
  return (
    <>
      <Headline>My account</Headline>
      <div className="columns">
        <section className="panel">
          <h2>{me.fullName}</h2>
          <dl>
            <div>
              <dt>Email</dt>
              <dd>{me.email}</dd>
            </div>
            <div>
              <dt>Satellite</dt>
              <dd>{me.home.name}</dd>
            </div>
            <div>
              <dt>Roles</dt>
              <dd>{me.roles.join(', ') || 'None. You can sign up to serve.'}</dd>
            </div>
          </dl>
        </section>
        <section className="panel">
          <h2>D-groups I lead</h2>
          <Loaded of={useApi<DgroupSummary[]>('listDgroups')}>
            {(all) => {
              const mine = all.filter((g) => g.leaderId === me.attendeeId);
              return mine.length ? (
                <ul className="plain">
                  {mine.map((g) => (
                    <li key={g.id}>
                      <Link to={`/dgroups/${g.id}`}>{g.name}</Link>
                      <span className="hint">
                        , {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>You do not lead a D-group yet.</p>
              );
            }}
          </Loaded>
          <Link className="button" to="/dgroups">
            See or start D-groups
          </Link>
        </section>
        <section className="panel">
          <h2>Two-step sign-in</h2>
          {me.mfaEnabled ? (
            <>
              <Banner tone="good">Two-step sign-in is on.</Banner>
              <button onClick={() => setTurningOff(true)}>Turn off</button>
            </>
          ) : qr && setup.data ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                enable.mutate({ body: { code: fieldText(new FormData(e.currentTarget), 'code') } });
              }}
            >
              <p>Scan this with an authenticator app, then enter the code it shows.</p>
              <img src={qr} alt="Authenticator setup QR code" width={240} height={240} />
              <p className="hint">
                Or type this key: <code>{setup.data.secret}</code>
              </p>
              <Field
                label="6-digit code"
                name="code"
                inputMode="numeric"
                pattern="\d{6}"
                required
                autoComplete="one-time-code"
              />
              <ErrorBanner error={enable.error} />
              <button className="primary">Turn on</button>
            </form>
          ) : (
            <>
              <p>Adds a code from your phone when you sign in. Recommended for administrators.</p>
              <button onClick={() => setup.mutate({})}>Set up two-step sign-in</button>
            </>
          )}
        </section>
        <section className="panel">
          <h2>Change password</h2>
          <form onSubmit={submit}>
            <Field
              label="Current password"
              name="currentPassword"
              type="password"
              required
              autoComplete="current-password"
            />
            <Field
              label="New password"
              name="password"
              type="password"
              minLength={12}
              hint="At least 12 characters."
              required
              autoComplete="new-password"
              error={change.error}
            />
            <ErrorBanner error={change.error} />
            {change.isSuccess && (
              <Banner tone="good">Password changed. Other devices were signed out.</Banner>
            )}
            <button className="primary" disabled={change.isPending}>
              Change password
            </button>
          </form>
        </section>
      </div>
      {turningOff && (
        <Dialog
          title="Turn off two-step sign-in"
          confirm="Turn off"
          danger
          busy={disable.isPending}
          error={disable.error}
          onClose={() => setTurningOff(false)}
          onConfirm={(form) => disable.mutate({ body: { password: String(form.get('password')) } })}
        >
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

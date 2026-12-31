import type { Me } from '@church/api-contract';
import QRCode from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { queryClient, useAction } from '../api';
import { Banner, Dialog, ErrorBanner, Field, Headline } from '../components/ui';
import { fieldText } from '../lib';
import { useMe } from '../session';

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/events';
  const login = useAction('login', () => {
    queryClient.clear();
    void navigate(from, { replace: true });
  });
  const [needsCode, setNeedsCode] = useState(false);
  useEffect(() => {
    if (login.error?.code === 'MFA_REQUIRED') setNeedsCode(true);
  }, [login.error]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const code = fieldText(form, 'code');
    login.mutate({
      body: {
        email: fieldText(form, 'email'),
        password: String(form.get('password')),
        ...(code && { code }),
      },
    });
  };
  return (
    <main className="narrow">
      <Link to="/">Home</Link>
      <Headline>Welcome back</Headline>
      <p>One sign-in for everyone who serves: volunteers, leaders, ministry heads and staff.</p>
      <form onSubmit={submit}>
        <Field label="Email" name="email" type="email" required autoComplete="username" autoFocus />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        {needsCode && (
          <Field
            label="6-digit code from your authenticator app"
            name="code"
            inputMode="numeric"
            pattern="\d{6}"
            required
            autoFocus
            autoComplete="one-time-code"
          />
        )}
        {login.error?.code === 'MFA_REQUIRED' ? (
          <Banner tone="info">{login.error.message}</Banner>
        ) : (
          <ErrorBanner error={login.error} />
        )}
        <button className="primary big" disabled={login.isPending}>
          Sign in
        </button>
      </form>
      <p className="hint">Forgot your password? Ask your administrator for a new sign-in link.</p>
      <p className="hint">
        Only joining an event? You do not need to sign in. <Link to="/">Choose it on the home page</Link>.
      </p>
    </main>
  );
}

export function SetPasswordPage() {
  const token = useLocation().hash.slice(1);
  const [mismatch, setMismatch] = useState(false);
  const save = useAction('setPassword');
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const different = form.get('password') !== form.get('again');
    setMismatch(different);
    if (!different) save.mutate({ body: { token, password: String(form.get('password')) } });
  };
  if (save.isSuccess)
    return (
      <main className="narrow">
        <Banner tone="good">Your password is saved.</Banner>
        <Link className="button primary" to="/login">
          Sign in
        </Link>
      </main>
    );
  return (
    <main className="narrow">
      <Headline>Choose your password</Headline>
      <form onSubmit={submit}>
        <Field
          label="New password"
          name="password"
          type="password"
          hint="At least 12 characters. A short sentence works well."
          minLength={12}
          required
          autoComplete="new-password"
          error={save.error}
        />
        <Field
          label="Type it again"
          name="again"
          type="password"
          minLength={12}
          required
          autoComplete="new-password"
        />
        {mismatch && <Banner tone="bad">The two passwords are different.</Banner>}
        <ErrorBanner error={save.error} />
        <button className="primary big" disabled={save.isPending}>
          Save password
        </button>
      </form>
    </main>
  );
}

export function AccountPage() {
  const me: Me = useMe();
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
      <h1>My account</h1>
      <p>
        {me.fullName}, {me.email}
        <br />
        {me.roles.join(', ')}
      </p>
      <section>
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
      <section>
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
          {change.isSuccess && <Banner tone="good">Password changed. Other devices were signed out.</Banner>}
          <button className="primary" disabled={change.isPending}>
            Change password
          </button>
        </form>
      </section>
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

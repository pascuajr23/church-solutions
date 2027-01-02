import type { Me } from '@church/api-contract';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { call, choosePlace, queryClient, useAction } from '../api';
import { Footer } from '../components/Footer';
import { Banner, ErrorBanner, Field, Headline } from '../components/ui';
import { fieldText } from '../lib';

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/events';
  const [entering, setEntering] = useState(false);
  const login = useAction('login', async () => {
    setEntering(true);
    choosePlace('');
    queryClient.clear();
    // People who work with several places start at their own satellite.
    const me = await call<Me>('me').catch(() => null);
    if (me && me.places.length > 1 && me.places.some((p) => p.id === me.home.id)) choosePlace(me.home.id);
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
    <>
      <main className="narrow">
        <Link className="brand" to="/">
          <img className="logo" src="/logo.png" alt="" width={36} height={36} />
          <span>Back to the home page</span>
        </Link>
        <Headline>Welcome back</Headline>
        <p>One sign-in for every satellite. You go straight to your own.</p>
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
          <button className="primary big" disabled={login.isPending || entering}>
            Sign in
          </button>
        </form>
        <details>
          <summary>Forgot password?</summary>
          <ForgotPassword />
        </details>
        <p className="hint">
          Only joining an event? You do not need to sign in. <Link to="/">Choose it on the home page</Link>.
        </p>
      </main>
      <Footer />
    </>
  );
}

function ForgotPassword() {
  const send = useAction('forgotPassword');
  if (send.isSuccess)
    return (
      <Banner tone="good">
        If that email has an account, a link to choose a new password is on its way. It works once, for 1
        hour. Nothing came? Check spam, or ask the administrator of your satellite for a new sign-in link.
      </Banner>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ body: { email: fieldText(new FormData(e.currentTarget), 'email') } });
      }}
    >
      <p>Type the email you sign in with, and we will email you a link to choose a new password.</p>
      <Field label="Email" name="email" type="email" required autoComplete="username" />
      <ErrorBanner error={send.error} />
      <button disabled={send.isPending}>Email me a link</button>
    </form>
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
      <>
        <main className="narrow">
          <Banner tone="good">Your password is saved.</Banner>
          <Link className="button primary" to="/login">
            Sign in
          </Link>
        </main>
        <Footer />
      </>
    );
  return (
    <>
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
      <Footer />
    </>
  );
}

/** From the Stop link in a report email: one button, as mail scanners open links and must not stop anything. */
export function UnsubscribePage() {
  const token = useLocation().hash.slice(1);
  const stop = useAction('unsubscribe');
  return (
    <>
      <main className="narrow">
        <Headline>Stop report emails</Headline>
        {stop.isSuccess ? (
          <Banner tone="good">
            Done: no more report emails. Password emails still come when you ask for one. Turn reports back on
            from My account.
          </Banner>
        ) : (
          <>
            <p>
              You will get no more attendance report emails. Password emails still come when you ask for one.
            </p>
            <ErrorBanner error={stop.error} />
            <button
              className="primary big"
              disabled={stop.isPending || !token}
              onClick={() => stop.mutate({ params: { token } })}
            >
              Stop report emails
            </button>
          </>
        )}
      </main>
      <Footer />
    </>
  );
}

import { useState } from 'react';
import { useAction } from '../api';
import { Banner, ErrorBanner } from './ui';

export interface NewLink {
  /** The account's id, so the server can email the link. */
  id: string;
  token: string;
  name: string;
  email: string;
  url: string;
  emailed?: boolean;
}
/** The one-time link, and the ways to get it to the person. */
export function SignInLink({ link, onClose }: { link: NewLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const email = useAction('emailUserLink');
  const sent = !!link.emailed || email.isSuccess;
  const text = `Hello ${link.name},\n\nYour sign-in email is ${link.email}.\n\nUse this link to choose your password and sign in. It works once, for 3 days. Please do not forward it.\n\n${link.url}\n`;
  const mail = `mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent('Your sign-in link')}&body=${encodeURIComponent(text)}`;
  return (
    <Banner tone="good">
      <strong>{sent ? `Sign-in info emailed to ${link.name}` : `Send this link to ${link.name}`}</strong>
      <p>
        {sent
          ? `Sent to ${link.email}. They use it to choose a password — it works once, for 3 days, and is only shown now.`
          : 'They use it to choose a password. It works once, for 3 days, and is only shown now.'}
      </p>
      <p className="break">
        <code>{link.url}</code>
      </p>
      <div className="actions">
        <button
          type="button"
          onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        {'share' in navigator && (
          <button type="button" onClick={() => void navigator.share({ text }).catch(() => {})}>
            Share
          </button>
        )}
        <button
          type="button"
          disabled={email.isPending || sent}
          onClick={() => email.mutate({ params: { id: link.id }, body: { token: link.token } })}
        >
          {sent ? `Emailed to ${link.email}` : 'Email it'}
        </button>
        <a className="button" href={mail}>
          Open in my email
        </a>
        <button type="button" className="link" onClick={onClose}>
          Done
        </button>
      </div>
      <ErrorBanner error={email.error} />
    </Banner>
  );
}

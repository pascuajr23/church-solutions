import { useState } from 'react';
import { Banner } from './ui';

export interface NewLink {
  name: string;
  email: string;
  url: string;
}
/** The one-time link, and the ways to get it to the person. The site itself sends no e-mail. */
export function SignInLink({ link, onClose }: { link: NewLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `Hello ${link.name},\n\nUse this link to choose your password and sign in. It works once, for 3 days. Please do not forward it.\n\n${link.url}\n`;
  const mail = `mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent('Your sign-in link')}&body=${encodeURIComponent(text)}`;
  return (
    <Banner tone="good">
      <strong>Send this link to {link.name}</strong>
      <p>They use it to choose a password. It works once, for 3 days, and is only shown now.</p>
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
        <a className="button" href={mail}>
          Email it
        </a>
        <button type="button" className="link" onClick={onClose}>
          Done
        </button>
      </div>
    </Banner>
  );
}

import { type ReactNode, useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { Headline } from '../components/ui';
import { useSettings } from '../session';
import { t } from '../strings';
import { type Block, LEGAL, type LegalKey, UPDATED } from './legal';
import { PublicLayout } from './PublicLayout';

/** What the church wrote itself comes first. The standard text follows it. */
export function LegalPage({ page }: { page: LegalKey }) {
  const settings = useSettings();
  const doc = LEGAL[page];
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  const own = page === 'privacy' ? settings.privacyNotice : page === 'terms' ? settings.terms : '';
  const contact = settings.privacyContact || t.churchOffice;
  const fill = (text: string) =>
    text.replaceAll('{church}', settings.churchName || t.ccf).replaceAll('{contact}', contact);
  const block = (b: Block, i: number): ReactNode =>
    typeof b === 'string' ? (
      <p key={i}>{fill(b)}</p>
    ) : (
      <ul key={i} className="dots">
        {b.map((item) => (
          <li key={item}>{fill(item)}</li>
        ))}
      </ul>
    );
  return (
    <PublicLayout>
      <div className="legal">
        <header>
          <Headline>{doc.title}</Headline>
          <p>{fill(doc.intro)}</p>
          <p className="hint">
            {UPDATED}
            {page === 'privacy' && settings.noticeVersion > 0 && `, version ${settings.noticeVersion}`}
          </p>
        </header>
        <nav aria-label={t.onThisPage}>
          <ol>
            {doc.sections.map(([title], i) => (
              <li key={title}>
                <a href={`#s${i + 1}`}>{title}</a>
              </li>
            ))}
          </ol>
        </nav>
        <article className="panel">
          {own && (
            <section className="own">
              <h2>{t.fromTheChurch}</h2>
              <p className="prose">{own}</p>
            </section>
          )}
          {doc.sections.map(([title, blocks], i) => (
            <section key={title} id={`s${i + 1}`}>
              <h2>{title}</h2>
              {blocks.map(block)}
            </section>
          ))}
          <p className="hint">
            {t.seeAlso}{' '}
            {t.legal
              .filter(([to]) => to !== `/${page}`)
              .map(([to, label], i) => (
                <span key={to}>
                  {i > 0 && ', '}
                  <Link to={to}>{label}</Link>
                </span>
              ))}
          </p>
        </article>
      </div>
    </PublicLayout>
  );
}

import type { PublicEvents } from '@church/api-contract';
import { Link } from 'react-router';
import { useApi } from '../api';
import { Window } from '../components/IdCard';
import { Headline, Loaded } from '../components/ui';
import { bannerUrl } from '../events/BannerPhoto';
import { longDate, time, weeklyLabel } from '../lib';
import { useSettings } from '../session';
import { t } from '../strings';
import { PublicLayout } from './PublicLayout';

type Event = PublicEvents['events'][number];

export function HomePage() {
  const { churchName, about } = useSettings();
  return (
    <PublicLayout>
      <div className="hero">
        <div className="hero-text">
          <p className="pill">{t.satelliteOf}</p>
          <Headline>{`${t.welcome} ${churchName || t.ourChurch}`}</Headline>
          <p>{about || t.aboutDefault}</p>
          <div className="actions">
            <Link className="button primary" to="/events">
              {t.signIn}
            </Link>
            <a className="button" href="#events">
              {t.seeEvents}
            </a>
          </div>
        </div>
        <img className="logo" src="/logo.png" alt="" width={512} height={512} />
      </div>
      <Loaded of={useApi<PublicEvents>('publicEvents')}>
        {({ events, weekly }) => (
          <>
            <section id="events">
              <h2>{t.events}</h2>
              <p>{events.length ? t.eventsHint : t.noEvents}</p>
              {events.length > 0 && (
                <ul className="event-cards">
                  {events.map((e) => (
                    <li key={e.eventCode}>
                      <EventCard event={e} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {weekly.length > 0 && (
              <section>
                <h2>{t.weekly}</h2>
                <p>{t.weeklyHint}</p>
                <ul className="weekly-list">
                  {weekly.map((w) => (
                    <li key={w.id}>
                      <h3>{w.name}</h3>
                      {w.times.map((x) => (
                        <p key={weeklyLabel(x)}>
                          {weeklyLabel(x)}
                          {x.nextAt && <span className="hint">{t.next(longDate(x.nextAt))}</span>}
                        </p>
                      ))}
                      {w.locationText && <p>{w.locationText}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </Loaded>
      <section className="who">
        <h2>{t.whoWeAre}</h2>
        <p>{t.whoWeAreText}</p>
        <a className="button" href="https://www.ccf.org.ph/who-we-are/">
          {t.mainSite}
        </a>
      </section>
      <section>
        <h2>{t.dgroups}</h2>
        <p>{t.dgroupsText}</p>
        <p>{t.dgroupsHow}</p>
      </section>
      <section>
        <h2>{t.communities}</h2>
        <p>{t.communitiesHint}</p>
        <dl className="communities">
          {t.communityList.map(([name, who]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{who}</dd>
            </div>
          ))}
        </dl>
      </section>
    </PublicLayout>
  );
}

const EventCard = ({ event: e }: { event: Event }) => (
  <Link className="event-card" to={`/register/${e.eventCode}`}>
    {e.bannerVersion ? <img src={bannerUrl(e)} alt="" loading="lazy" /> : <Window churchId={e.eventCode} />}
    <div>
      <span className={e.availability === 'open' ? 'status good' : 'status plain'}>
        {t.availability[e.availability]}
      </span>
      <h3>{e.name}</h3>
      <p>
        {Date.parse(e.startsAt) <= Date.now() ? t.onNow : `${longDate(e.startsAt)}, ${time(e.startsAt)}`}
        {e.sessionCount > 1 && `, ${t.more(e.sessionCount)}`}
      </p>
      {e.locationText && <p>{e.locationText}</p>}
      {e.availability === 'open' && <span className="go">{t.register}</span>}
    </div>
  </Link>
);

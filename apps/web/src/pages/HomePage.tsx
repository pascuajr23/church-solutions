import type { PublicEvents, PublicSatellite } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { type ApiError, call, useApi } from '../api';
import { Window } from '../components/IdCard';
import { MapPin } from '../components/icons';
import { PlacePicker } from '../components/PlacePicker';
import { ErrorBanner, Headline, Skeleton } from '../components/ui';
import { When } from '../components/When';
import { bannerUrl } from '../events/BannerPhoto';
import { longDate, weeklyLabel } from '../lib';
import { useSettings } from '../session';
import { t } from '../strings';
import { PublicLayout } from './PublicLayout';

type Event = PublicEvents['events'][number];
const REMEMBERED = 'satellite';

/** The satellite in the address, or the one chosen here last time. */
function useSatellite() {
  const [params, setParams] = useSearchParams();
  const all = useApi<PublicSatellite[]>('publicSatellites').data ?? [];
  const id = params.get(REMEMBERED) ?? localStorage.getItem(REMEMBERED) ?? '';
  const choose = (next: string) => {
    localStorage.setItem(REMEMBERED, next);
    setParams(next ? { [REMEMBERED]: next } : {}, { replace: true, preventScrollReset: true });
  };
  // With one satellite there is nothing to choose.
  const chosen = all.length === 1 ? all[0] : all.find((s) => s.id === id);
  return { all, chosen, id: all.length ? (chosen?.id ?? '') : id, choose };
}

export function HomePage() {
  const { churchName, about } = useSettings();
  const { all, chosen, id, choose } = useSatellite();
  const events = useInfiniteQuery<PublicEvents, ApiError, PublicEvents[], string[], string | undefined>({
    queryKey: ['publicEvents', id],
    queryFn: ({ pageParam }) => call('publicEvents', { query: { satellite: id, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages,
  });
  const list = events.data?.flatMap((p) => p.events) ?? [];
  const weekly = events.data?.[0]?.weekly ?? [];
  return (
    <PublicLayout>
      <div className="hero">
        <div className="hero-text">
          <p className="pill">{t.tagline}</p>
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
      <section id="events">
        <div className="events-head">
          <div>
            <h2>{chosen ? t.satelliteEvents(chosen.name) : t.events}</h2>
            <p>{chosen && all.length > 1 ? t.satelliteEventsHint : t.eventsHint}</p>
            {!chosen && all.length > 1 && <p className="hint">{t.weeklyChoose}</p>}
          </div>
          {all.length > 1 && (
            <PlacePicker
              label={t.chooseSatellite}
              search={t.searchSatellites}
              none={t.noSatellite}
              options={[
                { id: '', name: t.allSatellites },
                ...all.map((s) => ({ id: s.id, name: s.name, hint: s.address })),
              ]}
              value={chosen?.id ?? ''}
              onChange={choose}
              button={
                <>
                  <MapPin />
                  <span className="place-name">{chosen?.name ?? t.chooseSatellite}</span>
                </>
              }
            />
          )}
        </div>
        <ErrorBanner error={events.error} />
        {events.isPending && <Skeleton lines={3} />}
        {events.data && !list.length && <p className="panel">{t.noEvents}</p>}
        {list.length > 0 && (
          <ul className="event-cards">
            {list.map((e) => (
              <li key={e.eventCode}>
                <EventCard event={e} place={chosen?.id} />
              </li>
            ))}
          </ul>
        )}
        {events.hasNextPage && (
          <button
            className="more"
            disabled={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
          >
            {t.showMore}
          </button>
        )}
      </section>
      {chosen && weekly.length > 0 && (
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
                {w.locationText && (
                  <p className="when-place">
                    <MapPin />
                    <span>{w.locationText}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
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

/** Says who an event is for, unless it belongs to the satellite that is chosen anyway. */
const EventFor = ({ event: e, place }: { event: Event; place?: string }) =>
  e.branchKind === 'church' ? (
    <span className="status info">{t.wholeChurch}</span>
  ) : e.branchKind === 'hub' ? (
    <span className="status info">{t.hubWide(e.branchName)}</span>
  ) : e.branchId !== place ? (
    <span className="status plain">{e.branchName}</span>
  ) : null;

const EventCard = ({ event: e, place }: { event: Event; place?: string }) => (
  // The title is the link, stretched over the card, so a screen reader names it by the event alone.
  <article className="event-card">
    {e.bannerVersion ? <img src={bannerUrl(e)} alt="" loading="lazy" /> : <Window churchId={e.eventCode} />}
    <div>
      <p className="tags">
        <EventFor event={e} place={place} />
        {e.availability !== 'open' && <span className="status">{t.availability[e.availability]}</span>}
        {Date.parse(e.startsAt) <= Date.now() && <span className="status good">{t.onNow}</span>}
      </p>
      <h3>
        <Link to={`/register/${e.eventCode}`}>{e.name}</Link>
      </h3>
      <When startsAt={e.startsAt} endsAt={e.endsAt} place={e.locationText} sessionCount={e.sessionCount} />
      {e.availability === 'open' && (
        <span className="go" aria-hidden="true">
          {t.register}
        </span>
      )}
    </div>
  </article>
);

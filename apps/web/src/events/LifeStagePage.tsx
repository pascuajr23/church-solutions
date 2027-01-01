import type { LifeStage, MinistrySummary } from '@church/api-contract';
import { Link, useParams } from 'react-router';
import { useApi } from '../api';
import { StageLogo } from '../components/LifeStageLogo';
import { Loaded } from '../components/ui';
import { useCan } from '../session';
import { EventList } from './EventList';

/** One life stage (NXTGEN, B1G…): its coming events, its ministries and heads, and a way to its trends. */
export function LifeStagePage() {
  const { id = '' } = useParams();
  const can = useCan();
  const ministries = useApi<MinistrySummary[]>('listMinistries').data?.filter((m) => m.lifeStageId === id);
  return (
    <Loaded of={useApi<LifeStage[]>('listLifeStages')}>
      {(stages) => {
        const stage = stages.find((s) => s.id === id);
        if (!stage) return <p>This life stage was removed.</p>;
        return (
          <div className="life-stage-page">
            <div className="title-row">
              <div className="stage-title">
                <StageLogo stage={stage} size={64} />
                <h1>{stage.name}</h1>
              </div>
              <div className="actions">
                {can('analytics.view') && (
                  <Link className="button" to={`/analytics?lifeStage=${id}`}>
                    Trends
                  </Link>
                )}
                <Link className="button" to={`/events?stage=${id}`}>
                  Calendar
                </Link>
              </div>
            </div>
            {!!ministries?.length && (
              <section className="panel">
                <h2>Ministries and leaders</h2>
                <ul className="plain">
                  {ministries.map((m) => (
                    <li key={m.id}>
                      <strong>{m.name}</strong>, {m.branchName}
                      <span className="hint">
                        {' '}
                        · {m.heads.length ? `Led by ${m.heads.join(', ')}` : 'No head yet'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <EventList when="upcoming" q="" lifeStage={id} empty={`No coming ${stage.name} events.`} />
          </div>
        );
      }}
    </Loaded>
  );
}

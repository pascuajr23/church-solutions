import { FillField, type Fillable } from '../components/FillField';
import type {
  Attendee,
  AttendeeDetail,
  Branch,
  Candidate,
  DgroupSummary,
  IssuedId,
  MinistrySummary,
  MyMinistry,
  Page,
} from '@church/api-contract';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { type ApiError, call, queryClient, useAction, useApi } from '../api';
import { CardWithActions, IssuedCard } from '../components/IdCard';
import { NewAttendeeForm } from '../components/NewAttendeeForm';
import { Split } from '../components/Split';
import { Bone, Dialog, ErrorBanner, Field, Headline, Placeholder, useShown } from '../components/ui';
import { fieldText, shortDate } from '../lib';
import { useCan, useMe, useSettings } from '../session';
import { AttendeePage } from './AttendeePage';
import { ImportPeople } from './ImportPeople';
import '../people.css';

export const ministryText = (m: MyMinistry) =>
  m.name + (m.isHead ? ' (head)' : '') + (m.roles.length ? `: ${m.roles.join(', ')}` : '');

interface Row {
  id: string;
  name: string;
  churchId: string;
  hint: string;
  badges: [tone: string, text: string][];
  /** The colour of the dot before the name: where they are in church life, at a glance. */
  stage: keyof typeof STAGES;
}
/** The key beside an open person, where there is room for a word each. */
const SHORT = { none: 'Not in D-group', dgroup: 'Not volunteering', serving: 'Active', inactive: 'Inactive' };
const STAGES = SHORT;
/** The choices about D-groups, which open that part of a person and show when they last came. */
const DGROUP = [
  'leaders',
  'leaders-late',
  'at-dgroup',
  'dgroup-late',
  'no-dgroup',
  'missed-services',
  'missed-dgroup',
];
function rowOf(a: Attendee, dgroups: boolean): Row {
  const badges: Row['badges'] = [];
  if (a.status !== 'active') badges.push(['bad', a.status === 'erased' ? 'Erased' : 'Inactive']);
  if (a.isMinor && a.guardian && !a.guardian.verifiedAt) badges.push(['warn', 'Consent to confirm']);
  const serving = a.ministries.length > 0;
  return {
    id: a.id,
    name: `${a.firstName} ${a.lastName}`,
    stage:
      a.status !== 'active'
        ? 'inactive'
        : // Volunteering needs a D-group, so someone serving without one still shows as not in a D-group.
          a.dgroup
          ? serving
            ? 'serving'
            : 'dgroup'
          : 'none',
    churchId: a.churchId,
    hint: [
      a.otherSatellite,
      dgroups && (a.dgroup?.name ?? 'in no D-group'),
      dgroups && (a.lastDgroupAt ? `last came ${shortDate(a.lastDgroupAt)}` : 'never came'),
    ]
      .filter(Boolean)
      .join(', '),
    badges,
  };
}
/** Everyone on the left, and the person who is open on the right. /attendees/new adds someone. */
export function AttendeesPage() {
  const { id } = useParams();
  if (!useCan()('attendee.read')) return <Navigate to="/events" replace />;
  return (
    <div className="people">
      <Split label="People" list={<PeopleList openId={id} />}>
        {id === 'new' ? (
          <NewPerson />
        ) : id === 'import' ? (
          <ImportPeople />
        ) : id ? (
          <AttendeePage />
        ) : undefined}
      </Split>
    </div>
  );
}

function PeopleList({ openId }: { openId?: string }) {
  const can = useCan();
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  // The data quality page links here with one gap chosen.
  const [show, setShow] = useState(() => new URLSearchParams(location.search).get('show') ?? '');
  const dgroups = DGROUP.includes(show);
  const list = useInfiniteQuery<Page<Attendee>, ApiError, Attendee[], string[], string | undefined>({
    queryKey: ['listAttendees', q, show],
    queryFn: ({ pageParam: cursor }) => call('listAttendees', { query: { q, show, cursor } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
    placeholderData: keepPreviousData,
  });
  const shown = useShown(list);
  const navigate = useNavigate();
  // Several at once: tick people, then act on all of them.
  const [picked, setPicked] = useState<Map<string, Attendee> | null>(null);
  const first = list.data?.[0]?.id;
  // With room for both panes, there is no list-only view: the first person opens beside it.
  useEffect(() => {
    if (!openId && first && matchMedia('(min-width: 1024px)').matches)
      void navigate(`/attendees/${first}`, { replace: true });
  }, [openId, first, navigate]);
  return (
    <>
      <div className="title-row">
        <Headline>Our people</Headline>
        {can('attendee.create') && (
          <div className="actions">
            {can('attendee.write') && (
              <button aria-pressed={!!picked} onClick={() => setPicked(picked ? null : new Map())}>
                {picked ? 'Done' : 'Select'}
              </button>
            )}
            {can('attendee.write') && (
              <Link className="button" to="/data-quality">
                Data quality
              </Link>
            )}
            <Link className="button" to="/attendees/import">
              Import
            </Link>
            <Link className="button primary" to="/attendees/new">
              Add person
            </Link>
          </div>
        )}
      </div>
      <div className="filters">
        <label className="search">
          <span className="label-text">Search by name, phone or Church ID</span>
          <input
            type="search"
            placeholder="Name, phone or Church ID"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </label>
        <label>
          <span className="label-text">Show</span>
          <select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="">Everyone</option>
            <option value="volunteers">Volunteers</option>
            <option value="staff">With a sign-in</option>
            <option value="glc-done">Finished a GLC course</option>
            <optgroup label="Details to fix">
              <option value="no-sex">Male or female not recorded</option>
              <option value="no-birth">Birth date not recorded</option>
              <option value="no-phone">No phone to reach them</option>
              <option value="no-email">No email</option>
              <option value="no-guardian">Children without a guardian</option>
              <option value="no-pickup">Children nobody may pick up by card</option>
              <option value="guardian-no-contact">Guardians with no phone or email</option>
              <option value="bad-contact">Phone or email that is not valid</option>
              <option value="duplicates">Possible duplicates to merge</option>
            </optgroup>
            <optgroup label="D-groups">
              <option value="leaders">D-group leaders</option>
              <option value="leaders-late">Leaders without a recent meeting</option>
              <option value="at-dgroup">At a D-group lately</option>
              <option value="dgroup-late">Not at a D-group lately</option>
              <option value="no-dgroup">Without a D-group</option>
            </optgroup>
            <optgroup label="Missing lately">
              <option value="missed-services">Regulars away from services for 3 weeks</option>
              <option value="missed-dgroup">Missed their D-group's last 3 meetings</option>
            </optgroup>
          </select>
        </label>
      </div>
      <ul className="stages" aria-label="What the dots mean">
        {/* Grey needs no key: it is plainly someone who stopped coming. */}
        {Object.entries(STAGES)
          .filter(([key]) => key !== 'inactive')
          .map(([key, text]) => (
            <li key={key}>
              <span className={`dot ${key}`} aria-hidden="true" />
              <span className="long">{text}</span>
              <span className="short">{SHORT[key as keyof typeof STAGES]}</span>
            </li>
          ))}
      </ul>
      <ErrorBanner error={list.error} />
      {!shown && !list.error && (
        <Placeholder>
          <ul className="people-list">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i}>
                <a>
                  <span className="dot bone" />
                  <span className="who">
                    <strong>
                      <Bone>{i % 2 ? 'Firstname Lastname' : 'First Middle Lastname'}</Bone>
                    </strong>
                    {!openId && (
                      <span className="hint">
                        <Bone>CH-XXXXX-XXXXX-X · Satellite</Bone>
                      </span>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Placeholder>
      )}
      {shown && list.data?.length === 0 && (
        <p>
          {q || show
            ? 'Nobody matches that search.'
            : 'Nobody is registered yet. Add the first person, or share an event registration link.'}
        </p>
      )}
      {picked && shown && list.data && list.data.length > 0 && (
        <div className="pick-bar">
          <button
            type="button"
            onClick={() => {
              const allSelected = list.data!.every((a) => picked.has(a.id));
              if (allSelected) setPicked(new Map());
              else setPicked(new Map(list.data!.map((a) => [a.id, a])));
            }}
          >
            {list.data.every((a) => picked.has(a.id)) ? 'Deselect all' : 'Select all'}
          </button>
          {picked.size > 0 && <span className="hint">{picked.size} selected</span>}
        </div>
      )}
      <ul className="people-list">
        {(shown ? list.data : undefined)
          ?.map((a) => rowOf(a, dgroups))
          .map((p) => (
            <li key={p.id} className={picked ? 'picking' : undefined}>
              {picked && (
                <input
                  type="checkbox"
                  aria-label={`Select ${p.name}`}
                  checked={picked.has(p.id)}
                  onChange={(e) => {
                    const next = new Map(picked);
                    if (e.target.checked)
                      next.set(
                        p.id,
                        list.data!.find((a) => a.id === p.id)!,
                      );
                    else next.delete(p.id);
                    setPicked(next);
                  }}
                />
              )}
              <Link
                to={`/attendees/${p.id}`}
                state={dgroups ? { tab: 'D-group' } : undefined}
                aria-current={p.id === openId ? 'page' : undefined}
              >
                <span
                  className={`dot ${p.stage}`}
                  title={STAGES[p.stage]}
                  aria-label={STAGES[p.stage]}
                  role="img"
                />
                <span className="who">
                  <strong>{p.name}</strong>
                  {/* Beside an open record the list is names only, so it stays easy to scan. */}
                  {!openId && (
                    <span className="hint">
                      <span className="id-code">{p.churchId}</span>
                      {p.hint && `, ${p.hint}`}
                    </span>
                  )}
                </span>
                {p.badges.map(([tone, text]) => (
                  <span key={text} className={`status ${tone}`}>
                    {text}
                  </span>
                ))}
              </Link>
              {show === 'no-sex' && can('attendee.write') && (
                <SetSex id={p.id} onDone={() => void list.refetch()} />
              )}
              {FILL[show] && can('attendee.write') && (
                <span className="set-sex">
                  <FillField id={p.id} field={FILL[show]} onDone={() => void list.refetch()} />
                </span>
              )}
            </li>
          ))}
      </ul>
      {picked && picked.size > 0 && (
        <BulkBar
          people={[...picked.values()]}
          openId={openId}
          onClear={() => setPicked(new Map())}
          onDone={() => (setPicked(new Map()), void list.refetch())}
        />
      )}
      {list.hasNextPage && (
        <button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </button>
      )}
    </>
  );
}

/** Gaps that can be filled in straight from the list. */
const FILL: Record<string, Fillable> = { 'no-birth': 'birthDate', 'no-phone': 'phone', 'no-email': 'email' };

/** One tap each, so older records can be filled in while going down the list. */
function SetSex({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const set = async (sex: 'male' | 'female') => {
    setBusy(true);
    try {
      await call('setSex', { params: { id }, body: { sex } });
      void queryClient.invalidateQueries({ queryKey: ['getAttendee'] });
      onDone();
    } catch {
      // Unauthenticated errors are handled globally by call(); other failures leave the button retryable.
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="set-sex">
      <button disabled={busy} onClick={() => void set('male')}>
        Male
      </button>
      <button disabled={busy} onClick={() => void set('female')}>
        Female
      </button>
    </span>
  );
}

function NewPerson() {
  const navigate = useNavigate();
  const { churchName } = useSettings();
  const [issued, setIssued] = useState<IssuedId | null>(null);
  const [parent, setParent] = useState<'no' | 'adding' | IssuedId | Candidate>('no');
  const child = useApi<AttendeeDetail>(
    'getAttendee',
    { id: issued?.id ?? '' },
    undefined,
    undefined,
    !!issued,
  );
  const link = useAction('linkGuardian');
  // A first-time family at NxtGen: the parent gets a card too, linked to the child, so they can pick them up later.
  const linkTo = (p: IssuedId | Candidate) => {
    setParent(p);
    if (p.churchId) link.mutate({ params: { id: issued!.id }, body: { churchId: p.churchId } });
  };
  if (issued && parent === 'adding')
    return (
      <div className="person">
        <h1>{issued.displayName}'s parent or guardian</h1>
        <p>They get their own card, and may pick up {issued.displayName} with it.</p>
        <NewAttendeeForm onCancel={() => setParent('no')} onCreated={linkTo} onExisting={linkTo} />
      </div>
    );
  if (issued)
    return (
      <div className="person">
        <h1 className="no-print">{issued.displayName} is registered</h1>
        <p className="no-print">
          Print or save this card now. Later, only staff who may reprint ID cards can show it again.
        </p>
        <IssuedCard card={issued} churchName={churchName}>
          <button onClick={() => void navigate(`/attendees/${issued.id}`)}>Open their record</button>
        </IssuedCard>
        {child.data?.isMinor && parent === 'no' && (
          <section className="panel no-print">
            <h2>Register their parent too?</h2>
            <p>The parent gets a card of their own, on their phone, to pick up {issued.displayName} later.</p>
            <button className="primary" onClick={() => setParent('adding')}>
              Register the parent or guardian
            </button>
          </section>
        )}
        {typeof parent === 'object' && (
          <section className="panel">
            <ErrorBanner error={link.error} />
            {link.isSuccess && (
              <p className="no-print">
                {parent.displayName} is {issued.displayName}'s guardian now, and may pick them up.
              </p>
            )}
            {'token' in parent ? (
              <CardWithActions card={parent} churchName={churchName} />
            ) : (
              <p className="no-print">
                {parent.displayName} already has a card. Show or resend it from their record.
              </p>
            )}
          </section>
        )}
      </div>
    );
  return (
    <div className="person">
      <h1>Add person</h1>
      <NewAttendeeForm
        onCancel={() => void navigate('/attendees')}
        onCreated={setIssued}
        onExisting={(c) => void navigate(c.id ? `/attendees/${c.id}` : '/attendees')}
      />
    </div>
  );
}

type Bulk = 'dgroup' | 'ministry' | 'branch' | 'inactive' | 'delete';
/** One action for everyone ticked. Each person is still checked against what the user may do for them. */
function BulkBar({
  people,
  openId,
  onClear,
  onDone,
}: {
  people: Attendee[];
  openId?: string;
  onClear: () => void;
  onDone: () => void;
}) {
  const can = useCan();
  const me = useMe();
  const navigate = useNavigate();
  const isSysAdmin = !!me.debug && (!me.viewingAs || me.viewingAs.role === 'System Administrator');
  const canBulkDelete = isSysAdmin && can('attendee.erase');
  const [open, setOpen] = useState<Bulk | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const dgroups = useApi<DgroupSummary[]>('listDgroups').data;
  const ministries = useApi<MinistrySummary[]>('listMinistries').data;
  const branches = useApi<Branch[]>('listBranches').data;
  const satellites = branches?.filter((b) => b.kind === 'satellite' && b.isActive) ?? [];
  const run = async (form: FormData) => {
    const to = String(form.get('to') ?? '');
    const reason = fieldText(form, 'reason');
    setBusy(true);
    const missed: string[] = [];
    let deletedOpen = false;
    for (const a of people) {
      try {
        if (open === 'dgroup')
          await call('addDgroupMember', { params: { id: to }, body: { attendeeId: a.id, move: true } });
        else if (open === 'ministry')
          await call('setMinistryMember', { params: { id: to }, body: { attendeeId: a.id, roles: [] } });
        else if (open === 'branch')
          await call('setAttendeeBranch', { params: { id: a.id }, body: { branchId: to } });
        else if (open === 'delete') {
          await call('eraseAttendee', { params: { id: a.id }, body: { churchId: a.churchId, reason } });
          if (a.id === openId) deletedOpen = true;
        } else await call('setAttendeeStatus', { params: { id: a.id }, body: { status: 'inactive' } });
      } catch (e) {
        missed.push(`${a.firstName} ${a.lastName}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    setFailed(missed);
    void queryClient.invalidateQueries();
    if (!missed.length) setOpen(null);
    if (deletedOpen) void navigate('/attendees', { replace: true });
    onDone();
  };
  const download = () => {
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      ['Church ID', 'First name', 'Last name'],
      ...people.map((a) => [a.churchId, a.firstName, a.lastName]),
    ];
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }),
    );
    link.download = 'people.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const choices =
    open === 'dgroup' ? dgroups?.filter((g) => g.canEdit) : open === 'ministry' ? ministries : satellites;
  const dialogTitle =
    open === 'delete'
      ? `Delete ${people.length} ${people.length === 1 ? 'person' : 'people'}?`
      : open === 'inactive'
        ? `Mark ${people.length} inactive?`
        : open === 'branch'
          ? `Move ${people.length} to another satellite`
          : `Add ${people.length} to ${open === 'dgroup' ? 'a D-group' : 'a ministry'}`;
  const dialogConfirm =
    open === 'delete'
      ? 'Delete permanently'
      : open === 'inactive'
        ? 'Mark inactive'
        : open === 'branch'
          ? 'Move satellite'
          : 'Add them';
  return (
    <div className="bulk-bar" role="region" aria-label="Selected people">
      <div className="bulk-head">
        <strong>{people.length} selected</strong>
        <button type="button" className="link" onClick={onClear}>
          Clear
        </button>
      </div>
      <div className="bulk-actions">
        <button type="button" onClick={() => setOpen('dgroup')}>
          Add to D-group
        </button>
        <button type="button" onClick={() => setOpen('ministry')}>
          Add to ministry
        </button>
        {satellites.length > 1 && (
          <button type="button" onClick={() => setOpen('branch')}>
            Move satellite
          </button>
        )}
        <button type="button" onClick={download}>
          Download list
        </button>
        <button
          type="button"
          className={canBulkDelete ? undefined : 'danger'}
          onClick={() => setOpen('inactive')}
        >
          Mark inactive
        </button>
        {canBulkDelete && (
          <button type="button" className="danger" onClick={() => setOpen('delete')}>
            Delete
          </button>
        )}
      </div>
      {open && (
        <Dialog
          title={dialogTitle}
          confirm={dialogConfirm}
          danger={open === 'inactive' || open === 'delete'}
          busy={busy}
          onConfirm={(form) => void run(form)}
          onClose={() => (setOpen(null), setFailed([]))}
        >
          {open === 'delete' ? (
            <>
              <p>
                This cannot be undone. Their sign-ins, names, birth dates, contact and guardian details are
                removed here, in the audit log and in saved reports. Their IDs stop working and upcoming
                registrations are cancelled.
              </p>
              <p>Past attendance stays under "Removed person", so event totals do not change.</p>
              <Field
                label="Reason"
                name="reason"
                required
                maxLength={500}
                hint="Kept in the audit log. Do not write people's names."
              />
            </>
          ) : open === 'inactive' ? (
            <p>They stay on record and can be made active again from their page.</p>
          ) : (
            <label>
              <span className="label-text">
                {open === 'dgroup' ? 'D-group' : open === 'ministry' ? 'Ministry' : 'Satellite'}
              </span>
              <select name="to" required>
                {choices?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {'branchName' in c ? `, ${c.branchName}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {open === 'dgroup' && (
            <p className="hint">Anyone already in another D-group is moved to this one.</p>
          )}
          {open === 'branch' && <p className="hint">Their Church IDs are permanent and stay the same.</p>}
          {failed.length > 0 && (
            <div className="banner bad" role="alert">
              <p>Not done for:</p>
              <ul>
                {failed.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

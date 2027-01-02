import type { Branch, MinistrySummary } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { Sections } from '../components/Sections';
import { Banner, ErrorBanner, Field, Loaded, Skeleton } from '../components/ui';
import { fieldText } from '../lib';
import { Ministries } from '../ministries/MinistriesPage';
import { useBranches, useCan, useHere } from '../session';
import { AuditLog } from './AuditPage';
import { Locations } from './LocationsPage';
import { MessageLog } from './MessageLogPage';
import { Accounts } from './UsersPage';

/** Everything about the one place someone works in. The menu at the top changes which one. */
export function SatellitePage() {
  const can = useCan();
  const here = useHere();
  const ministries = useApi<MinistrySummary[]>('listMinistries');
  const mayMinistries =
    can('ministry.manage') || ministries.data?.some((m) => m.canEdit && m.branchId === here?.id);
  if (!here)
    return (
      <Banner tone="info">
        <strong>Choose a satellite first</strong>
        <p>Pick one in the menu at the top of the page. Settings are for one satellite at a time.</p>
      </Banner>
    );
  const sections = [
    can('branch.settings', 'branch.manage') && {
      key: 'details',
      label: 'Details',
      content: <Details key={here.id} id={here.id} />,
    },
    can('location.manage') && {
      key: 'locations',
      label: 'Locations',
      content: <Locations key={here.id} placeId={here.id} />,
    },
    mayMinistries && {
      key: 'ministries',
      label: 'Ministries',
      content: <Ministries key={here.id} placeId={here.id} />,
    },
    can('user.manage') && {
      key: 'accounts',
      label: 'Accounts and roles',
      content: (
        <>
          <div>
            <h2>Accounts and roles</h2>
            <p>Everyone listed can sign in. People who only come to events do not need an account.</p>
          </div>
          <Accounts show={() => true} searchable />
        </>
      ),
    },
    can('audit.read') && { key: 'audit', label: 'Audit log', content: <AuditLog /> },
    can('audit.read') && { key: 'messages', label: 'Message log', content: <MessageLog /> },
  ].filter((s) => !!s);
  // Ministry heads have nothing else here, and that is only known once the ministries are.
  if (!sections.length && ministries.isPending) return <Skeleton />;
  return <Sections title={`${here.name} settings`} base="/satellite" sections={sections} />;
}

function Details({ id }: { id: string }) {
  const save = useAction('updateBranch');
  return (
    <>
      <h2>Details</h2>
      <Loaded of={useBranches()}>
        {(list) => {
          const branch = list.find((b) => b.id === id);
          return branch ? (
            <DetailsForm branch={branch} save={save} />
          ) : (
            <p>These details are not open to you.</p>
          );
        }}
      </Loaded>
    </>
  );
}

function DetailsForm({
  branch,
  save,
}: {
  branch: Branch;
  save: ReturnType<typeof useAction<'updateBranch'>>;
}) {
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save.mutate({
          params: { id: branch.id },
          body: {
            name: fieldText(form, 'name'),
            address: fieldText(form, 'address'),
            contact: fieldText(form, 'contact'),
            dgroupWarningMonths: Number(fieldText(form, 'dgroupWarningMonths')),
          },
        });
      }}
    >
      <BranchFields branch={branch} error={save.error} />
      <p className="hint">
        New Church IDs here start with <span className="id-code">{branch.code}</span>.
      </p>
      <ErrorBanner error={save.error} />
      {save.isSuccess && <Banner tone="good">Details saved.</Banner>}
      <button className="primary" disabled={save.isPending}>
        Save details
      </button>
    </form>
  );
}

export const BranchFields = ({
  branch,
  error,
}: {
  branch: Branch;
  error: Parameters<typeof ErrorBanner>[0]['error'];
}) => (
  <>
    <Field label="Name" name="name" defaultValue={branch.name} required maxLength={120} error={error} />
    <Field
      label="Address (optional)"
      name="address"
      defaultValue={branch.address ?? ''}
      maxLength={300}
      hint="Helps people find you on the public home page."
      error={error}
    />
    <Field
      label="Contact (optional)"
      name="contact"
      defaultValue={branch.contact ?? ''}
      maxLength={200}
      hint="A phone number, email or page people can ask."
      error={error}
    />
    <Field
      label="Months until the D-group warning"
      name="dgroupWarningMonths"
      type="number"
      min={1}
      max={24}
      required
      defaultValue={branch.dgroupWarningMonths}
      hint="Someone who has not been to a D-group for this long is marked before you give them a ministry. It never blocks."
      error={error}
    />
  </>
);

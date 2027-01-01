import type { PublicSettings } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';

export function ChurchSettings() {
  const save = useAction('updateSettings');
  const area = (name: 'about' | 'privacyNotice' | 'terms', label: string, hint: string, value: string) => {
    const problem = save.error?.problem.fields?.[name];
    return (
      <div className="field">
        <label htmlFor={name}>{label}</label>
        <textarea
          id={name}
          name={name}
          rows={name === 'about' ? 5 : 12}
          maxLength={name === 'about' ? 3000 : 20000}
          required={name === 'privacyNotice'}
          defaultValue={value}
          aria-describedby={`${name}-note`}
        />
        <span id={`${name}-note`} className={problem ? 'field-error' : 'hint'}>
          {problem ?? hint}
        </span>
      </div>
    );
  };
  return (
    <>
      <h2>Church and legal</h2>
      <Loaded of={useApi<PublicSettings>('publicSettings')}>
        {(s) => (
          <form
            className="wide-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              save.mutate({
                body: {
                  churchName: fieldText(form, 'churchName'),
                  about: fieldText(form, 'about'),
                  privacyNotice: fieldText(form, 'privacyNotice'),
                  privacyContact: fieldText(form, 'privacyContact'),
                  terms: fieldText(form, 'terms'),
                  pickupMinAge: Number(fieldText(form, 'pickupMinAge')),
                },
              });
            }}
          >
            <div className="columns">
              <div className="panel stack">
                <h3>Church details</h3>
                <Field
                  label="Church name"
                  name="churchName"
                  defaultValue={s.churchName}
                  hint="Shown on public pages and ID cards."
                  required
                  maxLength={120}
                  error={save.error}
                />
                {area('about', 'About the church', 'Shown at the top of the home page.', s.about)}
                <Field
                  label="Privacy contact"
                  name="privacyContact"
                  defaultValue={s.privacyContact}
                  hint="Who to ask about personal information, such as your Data Protection Officer: a name, phone or email."
                  required
                  maxLength={200}
                  error={save.error}
                />
                <Field
                  label="Youngest age to check children out"
                  name="pickupMinAge"
                  type="number"
                  min={0}
                  max={18}
                  defaultValue={s.pickupMinAge}
                  hint="Checked when a parent authorizes someone, such as an older brother. People already authorized stay."
                  required
                  error={save.error}
                />
              </div>
              <div className="panel stack">
                <h3>Privacy notice and terms</h3>
                {area(
                  'privacyNotice',
                  'Privacy notice',
                  `Shown first on the privacy page, and people agree to it when they register. Changing it starts a new version. Now version ${s.noticeVersion || 1}.`,
                  s.privacyNotice,
                )}
                {area(
                  'terms',
                  'Extra terms of use (optional)',
                  'Shown first on the terms page, above the standard terms.',
                  s.terms ?? '',
                )}
              </div>
            </div>
            <ErrorBanner error={save.error} />
            {save.isSuccess && <Banner tone="good">Settings saved.</Banner>}
            <button className="primary" disabled={save.isPending}>
              Save settings
            </button>
          </form>
        )}
      </Loaded>
    </>
  );
}

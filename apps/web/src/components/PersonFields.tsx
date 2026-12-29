import type { Attendee } from '@church/api-contract';
import { useState } from 'react';
import type { ApiError } from '../api';
import { isMinor } from '../lib';
import { t } from '../strings';
import { Field } from './ui';

export function PersonFields({
  person,
  error,
  phoneRequired,
}: {
  person?: Attendee;
  error?: ApiError | null;
  phoneRequired?: boolean;
}) {
  const [birthDate, setBirthDate] = useState(person?.birthDate ?? '');
  return (
    <>
      <div className="pair">
        <Field
          label={t.firstName}
          name="firstName"
          defaultValue={person?.firstName}
          required
          maxLength={80}
          autoComplete="given-name"
          error={error}
        />
        <Field
          label={t.lastName}
          name="lastName"
          defaultValue={person?.lastName}
          required
          maxLength={80}
          autoComplete="family-name"
          error={error}
        />
      </div>
      <Field
        label={t.birthDate}
        name="birthDate"
        type="date"
        hint={t.birthDateHint}
        required
        min="1900-01-01"
        value={birthDate}
        onChange={(e) => setBirthDate(e.target.value)}
        autoComplete="bday"
        error={error}
      />
      <Field
        label={phoneRequired ? t.phone : `${t.phone} (optional)`}
        name="phone"
        type="tel"
        defaultValue={person?.phone ?? ''}
        required={phoneRequired}
        autoComplete="tel"
        error={error}
      />
      <Field
        label={t.email}
        name="email"
        type="email"
        defaultValue={person?.email ?? ''}
        autoComplete="email"
        error={error}
      />
      {isMinor(birthDate) && (
        <fieldset>
          <legend>{t.guardianTitle}</legend>
          <p className="hint">{t.guardianHint}</p>
          <Field
            label={t.guardianName}
            name="guardian.name"
            defaultValue={person?.guardian?.name}
            required
            maxLength={120}
            error={error}
          />
          <Field
            label={t.guardianPhone}
            name="guardian.phone"
            type="tel"
            defaultValue={person?.guardian?.phone}
            required
            error={error}
          />
          <Field
            label={t.guardianConsent}
            name="guardian.consent"
            type="checkbox"
            defaultChecked={!!person?.guardian}
            required
            error={error}
          />
        </fieldset>
      )}
    </>
  );
}

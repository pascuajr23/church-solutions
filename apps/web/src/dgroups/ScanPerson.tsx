import type { AttendeeSummary, IssuedId } from '@church/api-contract';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, call } from '../api';
import { readPicture, Scanner } from '../components/Scanner';
import { Banner, ErrorBanner } from '../components/ui';

/** Finds the person whose ID card is held in front of the camera. */
export function ScanPerson({ onPick }: { onPick: (p: AttendeeSummary, credential: string) => void }) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const find = useMutation<AttendeeSummary, ApiError, { text: string; isQr: boolean }>({
    mutationFn: async ({ text, isQr }) => {
      // The QR code is a secret token, and only the lookup of a digital ID turns it into a Church ID.
      const q = isQr
        ? (await call<IssuedId, 'digitalId'>('digitalId', { body: { token: text } })).churchId
        : text;
      const [person] = await call<AttendeeSummary[]>('lookupAttendees', { query: { q } });
      if (!person) throw new ApiError({ code: 'ID_NOT_FOUND', title: "We couldn't find that ID." });
      return person;
    },
    onSuccess: (person, { text }) => {
      setOpen(false);
      onPick(person, text);
    },
  });
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close the camera' : 'Scan an ID card'}
      </button>
      <label className="button upload">
        Upload a picture of an ID
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            setUnread(false);
            if (file)
              void readPicture(file)
                .catch(() => null)
                .then((text) => (text ? find.mutate({ text, isQr: true }) : setUnread(true)));
          }}
        />
      </label>
      {unread && <Banner tone="bad">We could not find a QR code in that picture. Try a clearer one.</Banner>}
      {open && <Scanner onScan={(text, isQr) => !find.isPending && find.mutate({ text, isQr })} />}
      <ErrorBanner error={find.error} />
    </>
  );
}

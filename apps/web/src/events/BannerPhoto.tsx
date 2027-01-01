import type { ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { ErrorBanner } from '../components/ui';

export const bannerUrl = (e: { eventCode: string; bannerVersion: string | null }) =>
  `/api/v1/public/events/${e.eventCode}/banner?v=${e.bannerVersion}`;

/** Makes a phone photo small enough to load quickly. Drawing it again also drops where it was taken. */
export async function shrink(file: File) {
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(photo.width, photo.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.round(photo.width * scale),
    height: Math.round(photo.height * scale),
  });
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(photo, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.5]) {
    const data = canvas.toDataURL('image/jpeg', quality).split(',')[1]!;
    if (data.length < 1_400_000) return data;
  }
  throw new Error('too large');
}

export function BannerPhoto({ event }: { event: ChurchEvent }) {
  const save = useAction('setEventBanner');
  const [unreadable, setUnreadable] = useState(false);
  const params = { id: event.id };
  const choose = async (file?: File) => {
    if (!file) return;
    setUnreadable(false);
    const image = await shrink(file).catch(() => null);
    if (image) save.mutate({ params, body: { image } });
    else setUnreadable(true);
  };
  return (
    <section className="panel">
      <h2>Sign-up page photo</h2>
      {event.bannerVersion ? (
        <img className="banner-photo" src={bannerUrl(event)} alt="The photo now on the sign-up page" />
      ) : (
        <p>Add a banner photo to show at the top of this event's sign-up page.</p>
      )}
      <div className="field">
        <label htmlFor="banner-photo">{event.bannerVersion ? 'Replace the photo' : 'Choose a photo'}</label>
        <input
          id="banner-photo"
          type="file"
          accept="image/*"
          disabled={save.isPending}
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <span className={unreadable ? 'field-error' : 'hint'} role={unreadable ? 'alert' : undefined}>
          {unreadable
            ? 'This file cannot be used. Choose a JPEG or PNG picture.'
            : 'A wide photo works best. It is saved as soon as you choose it.'}
        </span>
      </div>
      {event.bannerVersion && (
        <button disabled={save.isPending} onClick={() => save.mutate({ params, body: { image: null } })}>
          Remove photo
        </button>
      )}
      <ErrorBanner error={save.error} />
    </section>
  );
}

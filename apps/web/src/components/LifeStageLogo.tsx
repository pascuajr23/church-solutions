import type { LifeStageRef } from '@church/api-contract';

export const logoUrl = (s: LifeStageRef) => `/api/v1/public/life-stages/${s.id}/logo?v=${s.logoVersion}`;

/** The life stage's logo, or the church's own when it has none. */
export function StageLogo({ stage, size }: { stage: LifeStageRef | null; size: number }) {
  const own = stage?.logoVersion ? stage : null;
  return (
    <img
      className={own ? 'logo stage-logo' : 'logo'}
      src={own ? logoUrl(own) : '/logo.png'}
      alt={own ? own.name : ''}
      height={size}
      width={own ? undefined : size}
    />
  );
}

/** Keeps a logo's see-through parts: PNG, no wider or taller than 600 pixels. */
export async function shrinkLogo(file: File) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 600 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.round(picture.width * scale),
    height: Math.round(picture.height * scale),
  });
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL('image/png').split(',')[1]!;
  if (data.length > 1_400_000) throw new Error('too large');
  return data;
}

/** The event's short note for everyone, such as a change of time. */
export function EventNotice({ notice }: { notice: string | null }) {
  if (!notice) return null;
  return (
    <p className="event-notice" role="note">
      <strong>Notice:</strong> <span>{notice}</span>
    </p>
  );
}

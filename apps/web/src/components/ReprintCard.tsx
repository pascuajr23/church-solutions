import type { IssuedId } from '@church/api-contract';
import { useAction } from '../api';
import { useCan } from '../session';
import { ErrorBanner } from './ui';

/** Opens the ID card someone already has, without changing its QR code. */
export function ReprintButton({
  attendeeId,
  onCard,
}: {
  attendeeId: string;
  onCard: (card: IssuedId) => void;
}) {
  const can = useCan();
  const show = useAction<'showCard', IssuedId>('showCard', onCard);
  if (!can('attendee.reprint')) return null;
  return (
    <>
      <button disabled={show.isPending} onClick={() => show.mutate({ params: { id: attendeeId } })}>
        Show ID card
      </button>
      <ErrorBanner error={show.error} />
    </>
  );
}

import { streakTier } from '../lib';

const CHEER = ['', 'in a row! Keep it going!', 'in a row! You’re on fire!', 'in a row! Unstoppable!'];

/** The hype screen for whoever checked themselves in: from 3 sessions in a row, bigger as it grows. */
export function StreakHype({ streak = 0 }: { streak?: number }) {
  if (streak < 3) return null;
  const tier = streakTier(streak);
  return (
    <div className={`self-streak tier-${tier}`}>
      <span className="self-streak-count">
        {'🔥'.repeat(tier)} {streak}
      </span>
      <strong>{CHEER[tier]}</strong>
    </div>
  );
}

/** For staff at the scanner: a line to congratulate them by. */
export function StreakNote({ streak = 0 }: { streak?: number }) {
  if (streak < 3) return null;
  return (
    <p className="streak">
      {'🔥'.repeat(streakTier(streak))} {streak} in a row. Congratulate them!
    </p>
  );
}

export const servingAs = (role?: string | null) =>
  role ? `Thank you for serving as ${role} today!` : undefined;

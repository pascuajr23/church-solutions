import { useMemo, type CSSProperties } from 'react';
import { streakTier } from '../lib';
import './streak.css';

const CHEER = ['', 'in a row! Keep it going!', 'in a row! You’re on fire!', 'in a row! Unstoppable!'];
/** Confetti pieces per tier: a burst at 3, bigger at 5, a shower from 10. */
const PIECES = [0, 28, 56, 90];
const COLORS = ['#f5b942', '#ff6b4a', '#ffd9a0', '#ff9ec4', '#7fd4ff', '#b5f09a'];

/**
 * The hype screen for whoever checked themselves in. A quiet hint at 2 in a row,
 * a burst of confetti from 3, bigger at 5, and from 10 a shower that keeps falling.
 */
export function StreakHype({ streak = 0 }: { streak?: number }) {
  const tier = streak >= 3 ? streakTier(streak) : 0;
  const pieces = useMemo(
    () =>
      Array.from({ length: PIECES[tier] }, (_, i) => {
        const angle = (i / PIECES[tier]) * Math.PI * 2 + Math.random() * 0.4;
        const reach = 30 + Math.random() * (20 + tier * 12);
        return {
          '--x': `${Math.cos(angle) * reach}vmin`,
          '--y': `${Math.sin(angle) * reach - 10}vmin`,
          '--r': `${Math.round(Math.random() * 720 - 360)}deg`,
          '--d': `${Math.round(Math.random() * 250)}ms`,
          '--fall': `${(2 + Math.random() * 3).toFixed(2)}s`,
          background: COLORS[i % COLORS.length],
        } as CSSProperties;
      }),
    [tier],
  );
  if (streak === 2)
    return (
      <p className="streak-hint">
        <span aria-hidden="true">🔥</span> 2 in a row. Come back next time to start a streak!
      </p>
    );
  if (!tier) return null;
  return (
    <div className={`streak-hype tier-${tier}`}>
      <div className="streak-burst" aria-hidden="true">
        <span className="streak-ring" />
        {tier >= 2 && <span className="streak-ring late" />}
        {pieces.map((style, i) => (
          <i key={i} style={style} />
        ))}
      </div>
      <span className="streak-count">
        <span aria-hidden="true">{'🔥'.repeat(tier)}</span> {streak}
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

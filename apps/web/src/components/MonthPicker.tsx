import { addMonths, monthAndYear } from '../lib';

/** A month is written like 2027-01. */
export const MonthPicker = ({ month, onChange }: { month: string; onChange: (month: string) => void }) => (
  <div className="stepper">
    <button aria-label="Previous month" onClick={() => onChange(addMonths(month, -1))}>
      ‹
    </button>
    <strong aria-live="polite">{monthAndYear(`${month}-15T00:00:00Z`)}</strong>
    <button aria-label="Next month" onClick={() => onChange(addMonths(month, 1))}>
      ›
    </button>
  </div>
);

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';

/** A button that opens a small panel. Closes with Escape, a click outside, or when focus leaves it. */
export function Popover({
  label,
  button,
  className = '',
  children,
}: {
  /** Read out for the button when it only shows an icon. */
  label?: string;
  button: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      // Otherwise a dialog around it closes too.
      e.preventDefault();
      e.stopPropagation();
      close();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [
      ...root.current!.querySelectorAll<HTMLElement>('.popover :is(a, button, input):not(:disabled)'),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
    items[(at + items.length) % items.length]?.focus();
  };
  return (
    <div
      ref={root}
      className={`popover-root ${className}`}
      onKeyDown={onKeyDown}
      onBlur={(e) => e.relatedTarget && !root.current?.contains(e.relatedTarget) && setOpen(false)}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && <div className="popover">{children(close)}</div>}
    </div>
  );
}

import { useLayoutEffect, type RefObject } from 'react';

/**
 * Safari on a phone colours its status bar and toolbar from the page behind them, not from an overlay,
 * so a full-screen colour showed gaps at both edges. While the element shows, the page takes its colour.
 */
export function useEdgeColor(ref: RefObject<HTMLElement | null>, key: unknown) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const color = getComputedStyle(box).backgroundColor;
    const { documentElement: root, body } = document;
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = [root.style.backgroundColor, body.style.backgroundColor, meta?.getAttribute('content')];
    root.style.backgroundColor = body.style.backgroundColor = color;
    meta?.setAttribute('content', color);
    return () => {
      root.style.backgroundColor = before[0]!;
      body.style.backgroundColor = before[1]!;
      if (before[2]) meta?.setAttribute('content', before[2]);
    };
  }, [ref, key]);
}

// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { UseQueryResult } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';
import type { ApiError } from '../api';
import { ErrorBoundary, isStaleCode } from './ErrorBoundary';
import { Loaded, Settle } from './ui';

afterEach(cleanup);

const loading = { data: undefined, isLoading: true, error: null } as unknown as UseQueryResult<
  string,
  ApiError
>;
const done = (data: string) =>
  ({ data, isLoading: false, error: null }) as unknown as UseQueryResult<string, ApiError>;

const Page = ({ a, b }: { a: UseQueryResult<string, ApiError>; b: UseQueryResult<string, ApiError> }) => (
  <MemoryRouter>
    <Settle>
      <Loaded of={a}>{(v) => <p>{v}</p>}</Loaded>
      <Loaded of={b}>{(v) => <p>{v}</p>}</Loaded>
    </Settle>
  </MemoryRouter>
);

test('a page shows nothing until every part has its data, then all at once', () => {
  const { rerender } = render(<Page a={loading} b={loading} />);
  rerender(<Page a={done('first')} b={loading} />);
  // Drawn out of sight so it can start loading its own parts, but not shown.
  expect(screen.queryByText('first')?.closest('[hidden]')).not.toBeNull();
  rerender(<Page a={done('first')} b={done('second')} />);
  expect(screen.getByText('first').closest('[hidden]')).toBeNull();
  expect(screen.getByText('second')).toBeTruthy();
});

test('a part that is slow past the wait limit does not hold the rest back', () => {
  vi.useFakeTimers();
  const { rerender } = render(<Page a={loading} b={loading} />);
  rerender(<Page a={done('first')} b={loading} />);
  act(() => void vi.advanceTimersByTime(4000));
  expect(screen.getByText('first').closest('[hidden]')).toBeNull();
  vi.useRealTimers();
});

test('a broken screen shows a way back instead of a blank page', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('reportError', vi.fn());
  const Broken = () => {
    throw new Error('bad data');
  };
  render(
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>,
  );
  expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a part drawn after the page appeared shows at once, without waiting for the rest', () => {
  const Late = ({ late }: { late: boolean }) => (
    <MemoryRouter>
      <Settle>
        <Loaded of={done('first')}>{(v) => <p>{v}</p>}</Loaded>
        {late && <Loaded of={done('buttons')}>{(v) => <p>{v}</p>}</Loaded>}
        <Loaded of={loading}>{(v) => <p>{v}</p>}</Loaded>
      </Settle>
    </MemoryRouter>
  );
  vi.useFakeTimers();
  const { rerender } = render(<Late late={false} />);
  act(() => void vi.advanceTimersByTime(4000));
  rerender(<Late late />);
  expect(screen.getByText('buttons').closest('[hidden]')).toBeNull();
  vi.useRealTimers();
});

test('code gone after a release is told apart from other errors', () => {
  expect(isStaleCode(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(true);
  expect(isStaleCode(new TypeError('Importing a module script failed.'))).toBe(true);
  expect(isStaleCode(new Error('bad data'))).toBe(false);
});

import {
  type Body,
  type ErrorCode,
  type Problem,
  type RouteDef,
  type RouteName,
  routes,
  type SchemaName,
} from '@church/api-contract';
import { MutationCache, QueryCache, QueryClient, useMutation, useQuery } from '@tanstack/react-query';

export class ApiError extends Error {
  readonly code: ErrorCode | 'NETWORK';
  constructor(readonly problem: Partial<Problem>) {
    super(problem.title ?? 'Not saved. Check the connection and try again.');
    this.code = (problem.code as ErrorCode | undefined) ?? 'NETWORK';
  }
}

type BodyOf<N extends RouteName> = (typeof routes)[N] extends { body: infer S extends SchemaName }
  ? Body<S>
  : undefined;
interface Options<N extends RouteName> {
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
  body?: BodyOf<N>;
  idempotencyKey?: string;
  /** Milliseconds. Default 15 seconds. */
  timeout?: number;
}

/** The satellite or hub the person is working in. The server narrows every list to it. Only people with more than one choose. */
const PLACE = 'place';
export const chosenPlace = () => localStorage.getItem(PLACE) ?? '';
export function choosePlace(id: string) {
  if (id) localStorage.setItem(PLACE, id);
  else localStorage.removeItem(PLACE);
  void queryClient.resetQueries();
}
if (typeof addEventListener === 'function')
  addEventListener('storage', (e) => {
    if (e.key === PLACE) void queryClient.resetQueries();
  });

let csrfToken = '';
export const setCsrfToken = (token: string) => (csrfToken = token);

export function urlFor(
  name: RouteName,
  params: Record<string, string> = {},
  query: Record<string, string | undefined> = {},
) {
  const path = routes[name].path.replace(/:(\w+)/g, (_, key: string) =>
    encodeURIComponent(params[key] ?? ''),
  );
  const search = new URLSearchParams(
    Object.entries(query).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  return `/api/v1${path}${search && '?' + search}`;
}

async function send<N extends RouteName>(name: N, options: Options<N>, timeout: number): Promise<Response> {
  const route: RouteDef = routes[name];
  const res = await fetch(urlFor(name, options.params, options.query), {
    method: route.method,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      ...(chosenPlace() && { 'X-Place': chosenPlace() }),
      ...(options.idempotencyKey && { 'Idempotency-Key': options.idempotencyKey }),
    },
    body: route.method === 'GET' ? undefined : JSON.stringify(options.body ?? {}),
    signal: AbortSignal.timeout(timeout),
  }).catch(() => {
    throw new ApiError({});
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (body && typeof body === 'object' && 'code' in body) throw new ApiError(body as Partial<Problem>);
    const code: ErrorCode =
      res.status === 401
        ? 'UNAUTHENTICATED'
        : res.status === 403
          ? 'FORBIDDEN'
          : res.status === 429
            ? 'RATE_LIMITED'
            : 'INTERNAL';
    throw new ApiError({
      code,
      title:
        res.status >= 500
          ? 'The server could not complete that right now. Try again.'
          : 'Something went wrong. Try again.',
    });
  }
  return res;
}

export async function call<T, N extends RouteName = RouteName>(
  name: N,
  options: Options<N> = {},
): Promise<T> {
  try {
    const res = await send(name, options, options.timeout ?? 15_000);
    return (await res.json().catch(() => ({}))) as T;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'UNAUTHENTICATED' && name !== 'me')
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    throw e;
  }
}

/** A backup can be large, so it gets an hour. */
export const download = async <N extends RouteName>(name: N, options: Options<N>) =>
  (await send(name, options, 3_600_000)).blob().catch(() => {
    throw new ApiError({ title: 'The download stopped. Try again.' });
  });

/** When a session ends, checking who is signed in again sends the person to the sign-in page. */
const onError = (e: Error, key?: unknown) => {
  if (e instanceof ApiError && e.code === 'UNAUTHENTICATED' && key !== 'me')
    void queryClient.invalidateQueries({ queryKey: ['me'] });
};

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (e, query) => onError(e, query.queryKey[0]) }),
  mutationCache: new MutationCache({ onError: (e) => onError(e) }),
  defaultOptions: {
    queries: { staleTime: 10_000, retry: (n, e) => n < 2 && e instanceof ApiError && e.code === 'NETWORK' },
  },
});

export function useApi<T>(
  name: RouteName,
  params?: Record<string, string>,
  query?: Record<string, string | undefined>,
  refetchInterval?: number,
  enabled = true,
) {
  return useQuery<T, ApiError>({
    queryKey: [name, chosenPlace(), params, query],
    queryFn: () => call<T>(name, { params, query }),
    refetchInterval,
    enabled,
  });
}

/** A change to the server. Everything on screen is refreshed afterwards. */
export function useAction<N extends RouteName, T = unknown>(name: N, onDone?: (result: T) => unknown) {
  return useMutation<T, ApiError, Options<N>>({
    mutationFn: (options) => call<T, N>(name, options),
    onSuccess: async (result) => {
      await onDone?.(result);
      await queryClient.invalidateQueries();
    },
  });
}

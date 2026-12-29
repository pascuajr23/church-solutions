import { z } from 'zod';
import { ERRORS, routes, schemas, type ErrorCode, type RouteDef } from './index.js';
// Written at build time. The routes table is the source of truth; the API and web client both read it.
// @ts-expect-error no Node types in this package, which the browser also uses
import { writeFileSync } from 'node:fs';

const paths: Record<string, Record<string, unknown>> = {};
for (const [name, r] of Object.entries(routes) as [string, RouteDef][]) {
  const path = '/api/v1' + r.path.replace(/:(\w+)/g, '{$1}');
  const byStatus = Map.groupBy(
    [
      'VALIDATION_FAILED',
      ...(r.access === 'public' ? [] : ['UNAUTHENTICATED', 'FORBIDDEN']),
      ...(r.errors ?? []),
    ] as ErrorCode[],
    (c) => ERRORS[c][0],
  );
  (paths[path] ??= {})[r.method.toLowerCase()] = {
    operationId: name,
    summary: r.summary,
    'x-permission': r.access,
    'x-event-scoped': r.eventScoped ?? false,
    parameters: [...r.path.matchAll(/:(\w+)/g)].map(([, p]) => ({
      name: p,
      in: 'path',
      required: true,
      schema: { type: 'string' },
    })),
    ...(r.body && {
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: z.toJSONSchema(schemas[r.body], { io: 'input', unrepresentable: 'any' }),
          },
        },
      },
    }),
    responses: {
      200: { description: 'OK' },
      ...Object.fromEntries(
        [...byStatus].map(([s, codes]) => [s, { description: [...new Set(codes)].join(', ') }]),
      ),
    },
  };
}
writeFileSync(
  new URL('../openapi.json', import.meta.url),
  JSON.stringify(
    { openapi: '3.1.0', info: { title: 'Church check-in API', version: '1.0.0' }, paths },
    null,
    2,
  ) + '\n',
);

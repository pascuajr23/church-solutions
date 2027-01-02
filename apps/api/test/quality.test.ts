import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const main = async () =>
  ok(await w.admin.get('/data-quality')).places.find((p: { branchId: string }) => p.branchId === w.main.id);

test('the data quality page counts gaps, pairs duplicates until told they differ, and fills only what is missing', async () => {
  const twin = { firstName: 'Maria', lastName: 'Clara', birthDate: '1991-03-04' };
  const a = ok(await w.admin.post('/attendees', person({ ...twin, email: null })));
  const b = ok(
    await w.admin.post('/attendees', person({ ...twin, forceReason: 'Testing a likely duplicate' })),
  );
  const before = await main();
  assert.ok(before.gaps.duplicates >= 2);
  assert.ok(before.gaps['no-email'] >= 1);
  assert.ok(before.complete < before.people);

  const pairs = ok(await w.admin.get('/data-quality/duplicates'));
  const ours = (list: { first: { id: string }; second: { id: string } }[]) =>
    list.filter((p) => [p.first.id, p.second.id].sort().join() === [a.id, b.id].sort().join());
  assert.equal(ours(pairs).length, 1);
  ok(await w.admin.post('/data-quality/not-duplicates', { firstId: b.id, secondId: a.id }));
  assert.equal(ours(ok(await w.admin.get('/data-quality/duplicates'))).length, 0);
  assert.equal((await main()).gaps.duplicates, before.gaps.duplicates - 2);
  expectError(
    await w.admin.post('/data-quality/not-duplicates', { firstId: a.id, secondId: a.id }),
    'NOT_FOUND',
  );

  // Filling leaves what is there alone.
  const phone = ok(await w.admin.get(`/attendees/${a.id}`)).phone;
  ok(
    await w.admin.send('PATCH', `/attendees/${a.id}/fill`, {
      email: 'maria@example.test',
      phone: '09175550000',
      sex: 'female',
    }),
  );
  const filled = ok(await w.admin.get(`/attendees/${a.id}`));
  assert.deepEqual([filled.email, filled.phone, filled.sex], ['maria@example.test', phone, 'female']);

  const volunteer = await w.staff('Volunteer');
  assert.equal((await volunteer.client.get('/data-quality')).status, 403);
});

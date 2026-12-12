import { randomBytes, randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { test as base, expect } from '../fixtures/test.fixture.js';
import { bearer, login } from '../fixtures/session.js';
import { createSessions } from '../app/access.js';

const key = () => randomBytes(32).toString('hex');
const orderFor = (id: number) => ({
  customer_id: id,
  items: [{ product_name: 'Lamp', quantity: 2, unit_price_cents: 1999 }],
});
async function issue(admin: APIRequestContext, id: number) {
  const result = await admin.post('/customers/' + id + '/key');
  expect(result.status()).toBe(201);
  expect(result.headers()['cache-control']).toBe('no-store');
  return (await result.json()).key as string;
}
type Customer = { id: number; email: string; name: string };
type Pair = { alice: Customer; bob: Customer; aliceKey: string; token: string };
const test = base.extend<{ pair: Pair }>({
  pair: async ({ adminRequest, request, customerData, database }, use) => {
    const other = {
      name: 'Second customer',
      email: randomUUID() + '@example.test',
    };
    async function create(data: typeof other) {
      const res = await adminRequest.post('/customers', { data });
      expect(res.status()).toBe(201);
      return (await res.json()) as Customer;
    }
    try {
      const alice = await create(customerData);
      const bob = await create(other);
      const aliceKey = await issue(adminRequest, alice.id);
      const token = await login(request, aliceKey, 'customer');
      await use({ alice, bob, aliceKey, token });
    } finally {
      await database.query(
        'DELETE FROM orders WHERE customer_id IN (SELECT id FROM customers WHERE email=$1)',
        [other.email],
      );
      await database.query('DELETE FROM customers WHERE email=$1', [
        other.email,
      ]);
    }
  },
});

test('reject absent or malformed administrator configuration', () => {
  expect(() => createSessions(undefined)).toThrow('ORDERS_ADMIN_KEY');
  expect(() => createSessions('short')).toThrow('ORDERS_ADMIN_KEY');
});
test('sessions expire at exactly fifteen minutes', () => {
  let time = 0;
  const secret = key();
  const auth = createSessions(secret, () => time);
  const session = auth.login(secret)!;
  time = 899999;
  expect(auth.lookup(session.token)?.role).toBe('admin');
  time++;
  expect(auth.lookup(session.token)).toBeUndefined();
});

for (const [method, path] of [
  ['GET', '/customers/1'],
  ['GET', '/orders/1'],
  ['POST', '/customers'],
  ['POST', '/customers/1/key'],
  ['POST', '/orders'],
  ['DELETE', '/sessions/current'],
]) {
  test(
    'reject anonymous ' + method + ' ' + path + ' @api @negative',
    async ({ request }) => {
      const result = await request.fetch(path, { method });
      expect(result.status()).toBe(401);
      expect(result.headers()['www-authenticate']).toBe('Bearer');
      expect(await result.json()).toEqual({ error: 'Unauthorized' });
    },
  );
}
test('reject invalid credentials and role claims @api @negative', async ({
  request,
}) => {
  const result = await request.post('/sessions', {
    headers: bearer(key()),
    data: { role: 'admin' },
  });
  expect(result.status()).toBe(401);
});
test('credentials and sessions are not interchangeable @api @negative', async ({
  request,
  pair,
}) => {
  expect(
    (
      await request.get('/customers/' + pair.alice.id, {
        headers: bearer(pair.aliceKey),
      })
    ).status(),
  ).toBe(401);
  expect(
    (await request.post('/sessions', { headers: bearer(pair.token) })).status(),
  ).toBe(401);
});
test('logout leaves a second session valid @api', async ({ request, pair }) => {
  const second = await login(request, pair.aliceKey, 'customer');
  const headers = bearer(pair.token);
  const path = '/customers/' + pair.alice.id;
  expect(
    (await request.delete('/sessions/current', { headers })).status(),
  ).toBe(204);
  expect((await request.get(path, { headers })).status()).toBe(401);
  expect((await request.get(path, { headers: bearer(second) })).status()).toBe(
    200,
  );
});
test('rotating a customer key revokes old sessions and credentials @api', async ({
  adminRequest,
  request,
  pair,
}) => {
  const replacement = await issue(adminRequest, pair.alice.id);
  const path = '/customers/' + pair.alice.id;
  expect(
    (await request.get(path, { headers: bearer(pair.token) })).status(),
  ).toBe(401);
  expect(
    (
      await request.post('/sessions', { headers: bearer(pair.aliceKey) })
    ).status(),
  ).toBe(401);
  const token = await login(request, replacement, 'customer');
  expect((await request.get(path, { headers: bearer(token) })).status()).toBe(
    200,
  );
});
test('customer reads own profile and administrator reads both @api', async ({
  pair,
  adminRequest,
  request,
}) => {
  const res = await request.get('/customers/' + pair.alice.id, {
    headers: bearer(pair.token),
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual(pair.alice);
  for (const person of [pair.alice, pair.bob]) {
    const adminRead = await adminRequest.get('/customers/' + person.id);
    expect(await adminRead.json()).toEqual(person);
  }
});
test('foreign and missing profiles have identical responses @api @negative', async ({
  request,
  pair,
}) => {
  for (const id of [pair.bob.id, 0]) {
    const res = await request.get('/customers/' + id, {
      headers: bearer(pair.token),
    });
    expect(res.status()).toBe(404);
    expect(await res.json()).toEqual({ error: 'Customer not found' });
  }
});
test('customers cannot issue credentials for either account @api @negative', async ({
  request,
  pair,
}) => {
  for (const person of [pair.alice, pair.bob]) {
    const res = await request.post('/customers/' + person.id + '/key', {
      headers: bearer(pair.token),
    });
    expect(res.status()).toBe(403);
  }
});
test('a customer cannot register another profile @api @database @negative', async ({
  request,
  pair,
  database,
}) => {
  const email = randomUUID() + '@example.test';
  try {
    const response = await request.post('/customers', {
      headers: { ...bearer(pair.token), 'X-Role': 'admin' },
      data: { name: 'Forbidden', email },
    });
    expect(response.status()).toBe(403);
    expect(
      (await database.query('SELECT id FROM customers WHERE email=$1', [email]))
        .rows,
    ).toEqual([]);
  } finally {
    await database.query('DELETE FROM customers WHERE email=$1', [email]);
  }
});
test('owner can create and read an order with its items @api @database', async ({
  pair,
  request,
  adminRequest,
  database,
}) => {
  const headers = bearer(pair.token);
  const created = await request.post('/orders', {
    headers,
    data: orderFor(pair.alice.id),
  });
  expect(created.status()).toBe(201);
  const order = await created.json();
  expect(order.total_cents).toBe(3998);
  const path = '/orders/' + order.id;
  expect(await (await request.get(path, { headers })).json()).toEqual(order);
  expect(await (await adminRequest.get(path)).json()).toEqual(order);
  expect(
    (
      await database.query('SELECT customer_id FROM orders WHERE id=$1', [
        order.id,
      ])
    ).rows,
  ).toEqual([{ customer_id: pair.alice.id }]);
});
test('foreign order and missing order look identical @api @negative', async ({
  pair,
  request,
  adminRequest,
}) => {
  const created = await adminRequest.post('/orders', {
    data: orderFor(pair.bob.id),
  });
  expect(created.status()).toBe(201);
  const order = await created.json();
  for (const id of [order.id, 0]) {
    const response = await request.get('/orders/' + id, {
      headers: bearer(pair.token),
    });
    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: 'Order not found' });
  }
});
test('cross-customer order is denied without changing either account @api @negative @database', async ({
  pair,
  request,
  adminRequest,
  database,
}) => {
  const original = await adminRequest.post('/orders', {
    data: orderFor(pair.bob.id),
  });
  expect(original.status()).toBe(201);
  const snapshot = async () =>
    (
      await database.query(
        'SELECT to_jsonb(o) AS order_data, to_jsonb(i) AS item_data FROM orders o LEFT JOIN order_items i ON i.order_id=o.id WHERE o.customer_id IN ($1,$2) ORDER BY o.id,i.id',
        [pair.alice.id, pair.bob.id],
      )
    ).rows;
  const before = await snapshot();
  expect(before).toHaveLength(1);
  const result = await request.post('/orders', {
    headers: bearer(pair.token),
    data: orderFor(pair.bob.id),
  });
  expect(result.status()).toBe(403);
  expect(await snapshot()).toEqual(before);
});

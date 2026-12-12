import { bearer, login } from './session.js';
import type { APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { Pool } from 'pg';

type CustomerData = {
  name: string;
  email: string;
};

type TestFixtures = {
  adminRequest: APIRequestContext;
  database: Pool;
  customerData: CustomerData;
};

export const test = base.extend<TestFixtures>({
  adminRequest: async ({ request, playwright, baseURL }, use) => {
    const key = process.env.ORDERS_ADMIN_KEY;
    if (!key) throw new Error('Missing test credential');
    const token = await login(request, key, 'admin');
    const admin = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: bearer(token),
    });
    try {
      await use(admin);
    } finally {
      try {
        await admin.delete('/sessions/current');
      } finally {
        await admin.dispose();
      }
    }
  },
  database: async ({}, use) => {
    const database = new Pool({
      max: 1,
      connectionTimeoutMillis: 5_000,
      query_timeout: 5_000,
    });

    try {
      await use(database);
    } finally {
      await database.end();
    }
  },

  customerData: async ({ database }, use) => {
    const customerData = {
      name: 'Test Customer',
      email: `customer-${randomUUID()}@example.test`,
    };

    try {
      await use(customerData);
    } finally {
      await database.query(
        `
          DELETE FROM orders
          WHERE customer_id IN (
            SELECT id FROM customers WHERE email = $1
          )
        `,
        [customerData.email],
      );

      await database.query('DELETE FROM customers WHERE email = $1', [
        customerData.email,
      ]);
    }
  },
});

export { expect };

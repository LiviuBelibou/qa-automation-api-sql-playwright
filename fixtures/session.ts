import { expect, type APIRequestContext } from '@playwright/test';

export const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
export async function login(
  request: APIRequestContext,
  key: string,
  role: 'admin' | 'customer',
) {
  const response = await request.post('/sessions', { headers: bearer(key) });
  expect(response.status()).toBe(201);
  expect(response.headers()['cache-control']).toBe('no-store');
  const result = await response.json();
  expect(result.role).toBe(role);
  expect(result.expiresIn).toBe(900);
  return result.token as string;
}

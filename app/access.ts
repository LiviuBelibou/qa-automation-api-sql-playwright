import { createHash, randomBytes } from 'node:crypto';
import type { RequestHandler, Response } from 'express';

type Principal = { role: 'admin' } | { role: 'customer'; id: number };
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const generate = () => randomBytes(32).toString('hex');
const ttl = 900;

export function createSessions(adminKey: string | undefined, now = Date.now) {
  if (!adminKey || !/^[a-f0-9]{64}$/.test(adminKey))
    throw new Error(
      'ORDERS_ADMIN_KEY must be 32 random bytes encoded as lowercase hex',
    );
  const adminHash = digest(adminKey);
  const credentials = new Map<string, number>();
  const current = new Map<number, string>();
  const sessions = new Map<string, { principal: Principal; expires: number }>();

  function issueCustomerKey(id: number) {
    const previous = current.get(id);
    if (previous) {
      credentials.delete(previous);
      for (const [hash, { principal }] of sessions) {
        if (principal.role === 'customer' && principal.id === id)
          sessions.delete(hash);
      }
    }
    const key = generate();
    const hash = digest(key);
    current.set(id, hash);
    credentials.set(hash, id);
    return key;
  }

  function login(key: string) {
    const hash = digest(key);
    const id = credentials.get(hash);
    if (hash !== adminHash && id === undefined) return;
    const principal: Principal =
      id === undefined ? { role: 'admin' } : { role: 'customer', id };
    const time = now();
    for (const [token, s] of sessions)
      if (s.expires <= time) sessions.delete(token);
    const token = generate();
    sessions.set(digest(token), { principal, expires: time + ttl * 1000 });
    return { token, role: principal.role, expiresIn: ttl };
  }

  function lookup(token: string) {
    const hash = digest(token);
    const session = sessions.get(hash);
    if (!session) return;
    if (now() >= session.expires) {
      sessions.delete(hash);
      return;
    }
    return session.principal;
  }
  return {
    login,
    lookup,
    issueCustomerKey,
    revoke: (token: string) => sessions.delete(digest(token)),
  };
}

function bearer(header?: string) {
  return /^Bearer ([a-f0-9]{64})$/i.exec(header ?? '')?.[1] ?? '';
}
function unauthorized(response: Response) {
  response
    .set('WWW-Authenticate', 'Bearer')
    .status(401)
    .json({ error: 'Unauthorized' });
}
export function access(adminKey: string | undefined) {
  const store = createSessions(adminKey);
  const login: RequestHandler = (req, res) => {
    res.set('Cache-Control', 'no-store');
    const result = store.login(bearer(req.get('Authorization')));
    if (!result) {
      unauthorized(res);
      return;
    }
    res.status(201).json(result);
  };
  const authenticate: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const principal = store.lookup(bearer(req.get('Authorization')));
    if (!principal) {
      unauthorized(res);
      return;
    }
    res.locals.principal = principal;
    next();
  };
  const logout: RequestHandler = (req, res) => {
    store.revoke(bearer(req.get('Authorization')));
    res.sendStatus(204);
  };
  return {
    login,
    authenticate,
    logout,
    issueCustomerKey: store.issueCustomerKey,
  };
}

// A null SQL scope is reserved for an authenticated administrator.
export function customerScope(res: Response): number | null {
  const principal: Principal = res.locals.principal;
  if (principal.role === 'admin') return null;
  if (principal.role === 'customer' && Number.isSafeInteger(principal.id))
    return principal.id;
  throw new Error('Missing customer scope');
}
export const adminOnly: RequestHandler = (_req, res, next) => {
  if (customerScope(res) !== null) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  next();
};

export function resourceId(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value))
    return null;
  const id = Number(value);
  return id <= 2147483647 ? id : null;
}

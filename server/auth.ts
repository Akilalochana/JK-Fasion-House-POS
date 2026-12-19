import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response, NextFunction } from 'express';
import { type DB, get, run, now } from './db.ts';
import { HttpError, forbidden } from './http.ts';

export type Role = 'admin' | 'manager' | 'cashier';
export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  counter: string;
  must_change_password: number;
}

declare module 'express-serve-static-core' {
  interface Request {
    user: AuthUser;
  }
}

const RANK: Record<Role, number> = { cashier: 1, manager: 2, admin: 3 };
export const atLeast = (role: Role, min: Role) => RANK[role] >= RANK[min];

const SESSION_HOURS = 16;

export function hashPassword(pw: string) {
  return bcrypt.hashSync(pw, 10);
}

/** Returns the user if username/password are valid and the account is active, else null. */
export function verifyCredentials(db: DB, username: string, password: string) {
  const u = get(db, 'SELECT * FROM users WHERE username = ? AND active = 1', String(username ?? '').trim());
  if (!u || !password || !bcrypt.compareSync(password, u.password_hash)) return null;
  return u;
}

export function createSession(db: DB, userId: number, counter: string) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_HOURS * 3600_000);
  run(db, 'DELETE FROM sessions WHERE expires_at < ?', now());
  run(db, 'INSERT INTO sessions(token, user_id, counter, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', token, userId, counter, now(), now(exp));
  return token;
}

export function authMiddleware(db: DB) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const row = token
      ? get(
          db,
          `SELECT u.id, u.username, u.full_name, u.role, u.must_change_password, s.counter
             FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
          token,
          now(),
        )
      : undefined;
    if (!row) return next(new HttpError(401, 'Please log in again', 'AUTH'));
    req.user = row as AuthUser;
    next();
  };
}

export function requireRole(min: Role) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!atLeast(req.user.role, min)) return next(forbidden(`Only a ${min} or above can do this`));
    next();
  };
}

/**
 * Manager approval for actions a cashier may not do alone (big discounts, price changes, credit over limit).
 * Returns the approving user id, or throws APPROVAL_REQUIRED so the UI can ask a manager to enter their password.
 */
export function requireApproval(db: DB, user: AuthUser, approval: { username: string; password: string } | undefined | null, reason: string): number {
  if (atLeast(user.role, 'manager')) return user.id;
  if (approval) {
    const m = verifyCredentials(db, approval.username, approval.password);
    if (m && atLeast(m.role, 'manager')) return m.id;
    throw forbidden('Manager approval failed: wrong username or password, or the user is not a manager', 'APPROVAL_REQUIRED');
  }
  throw forbidden(`Manager approval needed: ${reason}`, 'APPROVAL_REQUIRED');
}

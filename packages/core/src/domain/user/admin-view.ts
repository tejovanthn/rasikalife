import { CHANGE_ENTITY_TYPE } from '../change-history/types';
import type { User } from './entity';

/**
 * What an API may say about a user record. `unsubscribeToken` is a bearer secret (anyone with it
 * can sign a valid unsubscribe link for that user), so it never leaves the server in a response;
 * only the unsubscribe flow reads it. WhatsApp numbers are masked in lists, and shown in full
 * only on the admin detail call, which writes an audit row.
 */

/** `9845012345` becomes `+91 ••••• •2345`. A value that is not 10 digits shows only dots. */
export function maskWhatsapp(number: string | null | undefined): string | null {
  if (!number) return null;
  const digits = number.replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) return '+91 ••••• ••••';
  return `+91 ••••• •${digits.slice(-4)}`;
}

/** The record with secrets removed. For a signed-in user's own `user.me`. */
export function withoutSecrets<T extends { unsubscribeToken?: unknown }>(
  user: T
): Omit<T, 'unsubscribeToken'> {
  const { unsubscribeToken: _token, ...rest } = user;
  return rest;
}

/** One row of the admin user list. An explicit shape: nothing is passed through by default. */
export function toAdminListRow(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    picture: user.picture,
    role: user.role,
    createdAt: user.createdAt,
    lastSignedInAt: user.lastSignedInAt,
    whatsappMasked: maskWhatsapp(user.whatsappNumber),
    whatsappVerified: Boolean(user.whatsappVerifiedAt),
  };
}

export const ADMIN_USER_PAGE_SIZE = 50;

/**
 * One page of the admin user list. Users are filtered by `q` (a name or email fragment, case
 * ignored), sorted by last sign-in with the newest first (never-signed-in last, then by name),
 * and cut into pages of `ADMIN_USER_PAGE_SIZE`. A page past the end is clamped to the last one.
 * Pure: the caller loads the users.
 */
export function pageAdminUsers(
  users: User[],
  params: { q?: string; page?: number; pageSize?: number } = {}
) {
  const pageSize = params.pageSize ?? ADMIN_USER_PAGE_SIZE;
  const q = params.q?.trim().toLowerCase();
  const matched = q
    ? users.filter(u => `${u.name} ${u.email}`.toLowerCase().includes(q))
    : [...users];
  matched.sort((a, b) => {
    const byLogin = (b.lastSignedInAt ?? '').localeCompare(a.lastSignedInAt ?? '');
    return byLogin !== 0 ? byLogin : a.name.localeCompare(b.name);
  });
  const pageCount = Math.max(1, Math.ceil(matched.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(params.page ?? 1)), pageCount);
  const start = (page - 1) * pageSize;
  return {
    rows: matched.slice(start, start + pageSize).map(toAdminListRow),
    total: matched.length,
    page,
    pageCount,
    pageSize,
  };
}

/** The admin detail view: the list row plus the full WhatsApp number. */
export function toAdminDetail(user: User) {
  return { ...toAdminListRow(user), whatsappNumber: user.whatsappNumber ?? null };
}

/**
 * Audit store: the existing `ChangeHistory` entity (`entityType: 'user'`, `action: 'view'`,
 * the viewing admin as `userId`). Written before the number is returned, so a view that cannot
 * be recorded is not served.
 */
export async function recordAdminUserView(adminId: string, viewedUserId: string): Promise<void> {
  const { createChangeHistory } = await import('../change-history/service');
  await createChangeHistory({
    entityType: CHANGE_ENTITY_TYPE.USER,
    entityId: viewedUserId,
    userId: adminId,
    action: 'view',
    // The entity stores `diff` as a list. `{}` passed the type cast in createChangeHistory and then
    // failed in ElectroDB, so every user detail page showed "Something went wrong".
    diff: [] as unknown as Record<string, unknown>,
    comment: 'Admin viewed the full WhatsApp number',
  });
}

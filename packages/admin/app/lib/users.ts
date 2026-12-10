/** Pure helpers for the Users screens. */

export const USER_ROLES = ['editor', 'moderator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

/** The badge tone for a role: admin stands out, moderator is the working role, editor is plain. */
export function roleTone(role: string): 'destructive' | 'primary' | 'neutral' {
  if (role === 'admin') return 'destructive';
  if (role === 'moderator') return 'primary';
  return 'neutral';
}

/** "10 Dec 2026, 8:15 pm" in India time, or "-" when the user never signed in. */
export function formatSignIn(iso: string | null | undefined): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

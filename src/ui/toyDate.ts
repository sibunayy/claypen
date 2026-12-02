const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * A short, human date for a gallery card: "Just now", "12 min ago", "3 h ago", "Yesterday",
 * "4 days ago", then "12 Oct" (and "12 Oct 2025" once it is from a previous year).
 */
export function formatToyDate(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp)) return '';
  const diff = now - timestamp;
  if (diff < MINUTE) return 'Just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;

  const then = new Date(timestamp);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (timestamp >= startOfToday) return `${Math.floor(diff / HOUR)} h ago`;
  const startOfYesterday = startOfToday - DAY;
  if (timestamp >= startOfYesterday) return 'Yesterday';
  const daysAgo = Math.floor((startOfToday - timestamp) / DAY) + 1;
  if (daysAgo < 7) return `${daysAgo} days ago`;

  const label = `${then.getDate()} ${MONTHS[then.getMonth()] ?? ''}`;
  return then.getFullYear() === today.getFullYear() ? label : `${label} ${then.getFullYear()}`;
}

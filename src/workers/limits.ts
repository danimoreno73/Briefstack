/**
 * When a free worker's limit resets (BRIEF-phase-13 §2.7; decisions.md,
 * "Phase 13: H0", 7 and 10). Pure: the callers give the text and the time.
 *
 * - A reserve provider (OpenRouter): a reset time the error carries wins
 *   (`X-RateLimit-Reset`, in milliseconds or seconds since the epoch, or a
 *   `resets_at`); otherwise the next UTC midnight, since OpenRouter counts
 *   its free models' requests "in the current UTC day". That reset is a
 *   documented guess, not a measurement: the real check of M6 measures it.
 * - Codex: its "limit reached" answer, with the time it gives ("try again at
 *   …", in the server's own time zone, where briefstack and Codex both run),
 *   or one hour when it gives none.
 */

/** A reset further ahead than this is not believed: a week's limit and a day of margin. */
export const MAX_RESET_AHEAD_MS = 8 * 24 * 60 * 60_000;
/** Codex's limit with no time in its answer: exhausted for an hour (BRIEF-phase-13 §2.7). */
export const CODEX_DEFAULT_RESET_MS = 60 * 60_000;

/** The next UTC midnight after `now`: OpenRouter's documented day. */
export function nextUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** `value` when it is a real time after `now` and not too far ahead; otherwise `undefined`. */
function believable(value: Date, now: Date): Date | undefined {
  const ms = value.getTime();
  return Number.isFinite(ms) && ms > now.getTime() && ms - now.getTime() <= MAX_RESET_AHEAD_MS ? value : undefined;
}

/** A time since the epoch, in milliseconds (13 digits) or seconds (10 digits). */
function fromEpoch(digits: string): Date {
  const n = Number(digits);
  return new Date(digits.length >= 13 ? n : n * 1000);
}

/**
 * The reset a provider's rate-limit error carries, if any: `X-RateLimit-Reset`
 * or `resets_at` / `reset_at` / `resetsAt`, as a time since the epoch or an
 * ISO time. `undefined` when there is none, or it is not after `now`.
 */
export function resetInText(text: string, now: Date): Date | undefined {
  const header = /x-ratelimit-reset["'\s:=]+(\d{10,13})(?!\d)/i.exec(text);
  if (header?.[1] !== undefined) return believable(fromEpoch(header[1]), now);
  const field = /\bresets?_?at["'\s:=]+(?:(\d{10,13})(?!\d)|"?(\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2})))/i.exec(text);
  if (field?.[1] !== undefined) return believable(fromEpoch(field[1]), now);
  if (field?.[2] !== undefined) return believable(new Date(field[2]), now);
  return undefined;
}

/** Until when a reserve provider that answered 429 twice is exhausted: the error's reset, else the next UTC day. */
export function providerResetAfter(text: string, now: Date): { until: Date; fromError: boolean } {
  const given = resetInText(text, now);
  return given === undefined ? { until: nextUtcDay(now), fromError: false } : { until: given, fromError: true };
}

/** Codex's answers that mean a limit (decisions.md, "Phase 13: H0", 7): its usage limit, and a 429 it gave up on. */
const CODEX_USAGE_LIMIT = /you[’'`]?ve hit your usage limit/i;
const CODEX_RATE_LIMIT = /exceeded retry limit, last status: 429\b|unexpected status 429\b/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const hour24 = (hour: number, half: string): number => (hour % 12) + (half.toUpperCase() === 'PM' ? 12 : 0);

/**
 * The time in Codex's "or try again at {time}." in the server's own time
 * zone: `3:05 PM` (today; a time already past is tomorrow's), or
 * `Dec 14th, 2026 3:05 PM`. `undefined` when it holds no time of those forms.
 */
export function codexTryAgainAt(text: string, now: Date): Date | undefined {
  const at = /try again at ([^\n]+?)\.?\s*$/im.exec(text)?.[1]?.trim();
  if (at === undefined) return undefined;
  const short = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(at);
  if (short !== null) {
    const [, h, m, half] = short;
    if (Number(h) < 1 || Number(h) > 12 || Number(m) > 59) return undefined;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour24(Number(h), half ?? 'AM'), Number(m));
    return believable(day.getTime() > now.getTime() ? day : new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, day.getHours(), day.getMinutes()), now);
  }
  const long = /^([A-Za-z]{3}) (\d{1,2})(?:st|nd|rd|th)?, (\d{4}) (\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(at);
  if (long !== null) {
    const [, mon, d, y, h, m, half] = long;
    const month = MONTHS.indexOf((mon ?? '').toLowerCase());
    if (month === -1 || Number(h) < 1 || Number(h) > 12 || Number(m) > 59) return undefined;
    return believable(new Date(Number(y), month, Number(d), hour24(Number(h), half ?? 'AM'), Number(m)), now);
  }
  return undefined;
}

/**
 * Whether a Codex call's error says a limit was reached, and until when:
 * the time it gives, else one hour. `undefined` for any other failure.
 */
export function codexLimit(text: string, now: Date): { kind: 'usage' | 'rateLimit'; until: Date; fromText: boolean } | undefined {
  const kind = CODEX_USAGE_LIMIT.test(text) ? 'usage' : CODEX_RATE_LIMIT.test(text) ? 'rateLimit' : undefined;
  if (kind === undefined) return undefined;
  const given = kind === 'usage' ? codexTryAgainAt(text, now) : undefined;
  return given === undefined ? { kind, until: new Date(now.getTime() + CODEX_DEFAULT_RESET_MS), fromText: false } : { kind, until: given, fromText: true };
}

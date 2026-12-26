/**
 * Per-visitor question limits, kept in the server's memory. A busy deployment runs
 * several instances, so this is a brake on one visitor flooding the chat, not an
 * exact count; the spending limit on the Anthropic account is the hard ceiling.
 */
const WINDOWS = [
  { ms: 60_000, max: 6 },
  { ms: 60 * 60_000, max: 30 },
  { ms: 24 * 60 * 60_000, max: 80 },
];
const LONGEST = WINDOWS[WINDOWS.length - 1].ms;
const MAX_TRACKED = 5_000;

const seen = new Map<string, number[]>();

export function takeAssistantSlot(visitor: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  const recent = (seen.get(visitor) ?? []).filter((time) => now - time < LONGEST);
  for (const { ms, max } of WINDOWS) {
    const inWindow = recent.filter((time) => now - time < ms);
    if (inWindow.length >= max) {
      seen.set(visitor, recent);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((inWindow[0] + ms - now) / 1000)) };
    }
  }
  recent.push(now);
  seen.delete(visitor);
  seen.set(visitor, recent);
  // Forget the oldest visitors first so memory stays bounded.
  while (seen.size > MAX_TRACKED) seen.delete(seen.keys().next().value as string);
  return { ok: true };
}

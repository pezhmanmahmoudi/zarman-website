// lib/compliance/namescan.ts
// NameScan PEP & sanctions person scan (https://api.namescan.io/doc/index.html, API v3.1).
import type { ScreeningMatch } from "@/lib/compliance/types";

// One client for every paid lookup (customer, beneficiary, recipient).
//
// Rules this client keeps:
//  - Country of residence is never sent. NameScan lowers the match rate (Emerald) or drops the
//    entity (Sapphire) when a sent country differs from the listed one, so sending "Australia" for
//    an Iranian-born customer could hide a real hit. Nationality alone is never a reason to reject.
//  - Any hit means "review by an admin"; nothing here rejects a customer automatically.
//  - A response we cannot read is a failure, never a clear result.

export type NameScanPerson = {
  uid: string | null;
  name: string;
  category: string | null;
  matchRate: number | null;
  datesOfBirth: string[];
  nationality: string | null;
  citizenship: string | null;
  program: string | null;
  deceased: string | null;
};

export type NameScanResult =
  | {
      ok: true;
      scanId: string | null;
      numberOfMatches: number;
      numberOfPepMatches: number;
      numberOfSipMatches: number;
      persons: NameScanPerson[];
      product: string;
      raw: unknown;
    }
  | { ok: false; error: string; raw: unknown };

export type NameScanSubject = {
  firstName?: string | null;
  lastName?: string | null;
  /** Full name, used when the name cannot be split into first and last. */
  fullName?: string | null;
  /** YYYY-MM-DD */
  dob?: string | null;
};

const DEFAULT_ENDPOINT = "https://api.namescan.io/v3.1/person-scans/emerald";
const TIMEOUT_MS = 25_000;

export function namescanConfigured(): boolean {
  return Boolean(process.env.NAMESCAN_API_KEY);
}

function endpoint(): string {
  // An older NAMESCAN_API_URL (set in July 2026 for a guessed v3 endpoint) is ignored unless it
  // points at a v3.1 person-scan endpoint on api.namescan.io.
  const configured = process.env.NAMESCAN_API_URL?.trim().replace(/\/$/, "");
  if (configured && /^https:\/\/api\.namescan\.io\/v3\.1\/person-scans\/(emerald|sapphire)$/i.test(configured)) return configured;
  return DEFAULT_ENDPOINT;
}

/** "emerald" or "sapphire", read from the endpoint path. */
export function namescanProduct(): string {
  return /sapphire/i.test(endpoint()) ? "sapphire" : "emerald";
}

/** YYYY-MM-DD → DD/MM/YYYY, which is what NameScan expects. */
function toNamescanDate(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : undefined;
}

function matchRate(): number | undefined {
  const value = Number(process.env.NAMESCAN_MATCH_RATE);
  return Number.isFinite(value) && value >= 1 && value <= 100 ? Math.round(value) : undefined;
}

function buildBody(subject: NameScanSubject): Record<string, unknown> {
  const product = namescanProduct();
  const first = subject.firstName?.trim();
  const last = subject.lastName?.trim();
  const full = (subject.fullName ?? [first, last].filter(Boolean).join(" ")).trim();
  const body: Record<string, unknown> = {};

  if (first && last) {
    body.firstName = first;
    body.lastName = last;
  } else if (full) {
    const parts = full.split(/\s+/);
    if (parts.length >= 2) {
      body.firstName = parts[0];
      body.lastName = parts.slice(1).join(" ");
    } else if (product === "sapphire") {
      body.originalName = full;
    } else {
      body.name = full;
    }
  }

  const dob = toNamescanDate(subject.dob);
  if (dob) body.dob = dob;
  const rate = matchRate();
  if (rate) body.matchRate = rate;
  return body;
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

function readPerson(entry: unknown): NameScanPerson {
  // Emerald returns the person's fields at the top level; Sapphire nests them under `person`.
  const e = (entry ?? {}) as Record<string, unknown>;
  const p = (e.person && typeof e.person === "object" ? e.person : e) as Record<string, unknown>;
  const name = str(p.name) ?? ([str(p.firstName), str(p.middleName), str(p.lastName)].filter(Boolean).join(" ") || "Unnamed");
  const dobs = Array.isArray(p.datesOfBirth) ? p.datesOfBirth : Array.isArray(p.dates) ? p.dates : [];
  const rate = typeof e.matchRate === "number" ? e.matchRate : typeof p.matchRate === "number" ? p.matchRate : null;
  return {
    uid: str(e.uid) ?? str(p.uid) ?? str(e.resultId),
    name,
    category: str(e.category) ?? str(p.category),
    matchRate: rate,
    datesOfBirth: dobs.map(d => (typeof d === "string" ? d : str((d as Record<string, unknown>)?.date) ?? "")).filter(Boolean),
    nationality: str(p.nationality),
    citizenship: str(p.citizenship),
    program: str(p.program),
    deceased: str(p.deceased),
  };
}

export async function runNameScan(subject: NameScanSubject): Promise<NameScanResult> {
  const result = await callNameScan(subject);
  if (!result.ok) {
    const detail = typeof result.raw === "string" ? result.raw.slice(0, 300) : JSON.stringify(result.raw ?? null).slice(0, 300);
    let where = endpoint();
    try { const u = new URL(where); where = `${u.host}${u.pathname}`; } catch { /* keep as is */ }
    console.error(`[compliance] NameScan call to ${where} failed: ${result.error} ${detail}`);
  }
  return result;
}

async function callNameScan(subject: NameScanSubject): Promise<NameScanResult> {
  const apiKey = process.env.NAMESCAN_API_KEY;
  if (!apiKey) return { ok: false, error: "NameScan is not configured. Set NAMESCAN_API_KEY in the server environment.", raw: null };

  const body = buildBody(subject);
  if (!body.firstName && !body.name && !body.originalName) return { ok: false, error: "No name available to screen.", raw: null };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(endpoint(), {
      method: "POST",
      cache: "no-store",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", "api-key": apiKey },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    let raw: unknown = text;
    try { raw = JSON.parse(text); } catch { /* keep the text */ }

    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? " Check the NameScan API key." : response.status === 402 ? " The NameScan account may be out of credits." : "";
      return { ok: false, error: `NameScan returned HTTP ${response.status}.${hint}`, raw };
    }

    const r = (raw ?? {}) as Record<string, unknown>;
    const result = (r.scanResult && typeof r.scanResult === "object" ? r.scanResult : r) as Record<string, unknown>;
    const hasShape = typeof result.numberOfMatches === "number" || Array.isArray(result.persons);
    if (!hasShape) return { ok: false, error: "NameScan sent a response this site could not read. Check the scan in the NameScan portal.", raw };

    const persons = Array.isArray(result.persons) ? result.persons.map(readPerson) : [];
    return {
      ok: true,
      scanId: str(result.scanId) ?? (typeof result.scanId === "number" ? String(result.scanId) : null),
      numberOfMatches: Math.max(num(result.numberOfMatches), persons.length),
      numberOfPepMatches: num(result.numberOfPepMatches),
      numberOfSipMatches: num(result.numberOfSipMatches),
      persons,
      product: namescanProduct(),
      raw,
    };
  } catch (error) {
    const aborted = (error as { name?: string })?.name === "AbortError";
    return { ok: false, error: aborted ? "NameScan did not answer within 25 seconds." : error instanceof Error ? error.message : "NameScan request failed.", raw: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Short label for one matched profile, for admin tables and audit details. */
export function describePerson(person: NameScanPerson): Record<string, string | null> {
  return {
    Category: person.category,
    "Match rate": person.matchRate != null ? `${person.matchRate}%` : null,
    "Dates of birth": person.datesOfBirth.join(", ") || null,
    Nationality: person.nationality,
    Citizenship: person.citizenship,
    Program: person.program,
    Deceased: person.deceased,
    "NameScan id": person.uid,
  };
}

/**
 * One screening-log row per profile NameScan matched, so admins see who matched without
 * opening the NameScan portal. Falls back to a single summary row when NameScan only sent counts.
 */
export function namescanScreeningMatches(
  result: { persons?: NameScanPerson[]; referenceId: string | null; matchCount: number; possibleMatchCount: number; listsScreened: string[] },
  subjectName: string,
): ScreeningMatch[] {
  const persons = result.persons ?? [];
  if (!persons.length) {
    return [{
      source: "pep", reference: result.referenceId ?? "namescan", listedName: subjectName, matchedName: subjectName, entryType: "NameScan result",
      percent: 0, strength: "possible", dob: "unknown", listedDob: null,
      details: { Matches: String(result.matchCount), "Possible matches": String(result.possibleMatchCount), Lists: result.listsScreened.join(", "), Note: "Open the NameScan portal with the scan id to review the profile." },
    }];
  }
  return persons.slice(0, 20).map(person => ({
    source: /sanction/i.test(person.category ?? "") ? "dfat" : "pep",
    reference: person.uid ?? result.referenceId ?? "namescan",
    listedName: person.name,
    matchedName: subjectName,
    entryType: person.category ? `NameScan: ${person.category}` : "NameScan result",
    percent: person.matchRate ?? 0,
    strength: (person.matchRate ?? 0) >= 90 ? "strong" : "possible",
    dob: "unknown",
    listedDob: person.datesOfBirth.join(", ") || null,
    details: { ...describePerson(person), "Scan id": result.referenceId, Note: "Nationality or country alone is not a match. Compare name and date of birth before deciding." },
  }));
}

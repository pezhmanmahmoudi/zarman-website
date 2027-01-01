import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import type { ChartDataPoint, RateSnapshot } from "@/lib/rates-types";

type HistoricalRateRow = {
  id: number | null;
  created_at: string | null;
  updated_at: string | null;
  date: string | null;
  buy_aud: number | null;
  sell_aud: number | null;
};

const HISTORY_WINDOW_DAYS = 365 * 4;
const MAX_HISTORY_ROWS = 1500;

const emptySnapshot: RateSnapshot = {
  currentRates: {
    sellAUD: null,
    buyAUD: null,
    lastUpdated: null,
  },
  chartDataDaily: [],
};

function toSafePositiveNumber(value: number | null | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeRows(rows: HistoricalRateRow[]): ChartDataPoint[] {
  return rows
    .filter((item) => Boolean(item?.date))
    .map((item) => {
      const buyAud = toSafePositiveNumber(item.buy_aud);
      const sellAud = toSafePositiveNumber(item.sell_aud);
      if (buyAud === null || sellAud === null) return null;
      return {
        id: Number(item.id ?? 0),
        created_at: item.created_at ?? null,
        date: item.date as string,
        buy_aud: buyAud,
        sell_aud: sellAud,
        mid_aud: (buyAud + sellAud) / 2,
      } satisfies ChartDataPoint;
    })
    .filter((item): item is ChartDataPoint => item !== null)
    .filter((item) => {
      const dateMs = new Date(`${item.date}T12:00:00`).getTime();
      return Number.isFinite(dateMs);
    });
}

async function fetchRatesSnapshot(): Promise<RateSnapshot> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return emptySnapshot;
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const fromDate = new Date();
    fromDate.setUTCDate(fromDate.getUTCDate() - HISTORY_WINDOW_DAYS);
    const fromDateISO = fromDate.toISOString().slice(0, 10);

    // Fetch historical chart data — single source of truth for rates.
    const [{ data, error }, latest] = await Promise.all([
      supabase
        .from("rates_history")
        .select("id, created_at, updated_at, date, buy_aud, sell_aud")
        .gte("date", fromDateISO)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .limit(MAX_HISTORY_ROWS),
      // Read apart and with "*", so the rates still show where the special-rate columns are not installed yet.
      supabase.from("rates_history").select("*").order("date", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
    ]);

    if (error) {
      return emptySnapshot;
    }

    const rawRows = (data ?? []) as HistoricalRateRow[];
    if (rawRows.length === 0) {
      return emptySnapshot;
    }

    const latestRawRow = rawRows[0];
    const normalizedData = normalizeRows([...rawRows].reverse());
    if (normalizedData.length === 0) {
      return emptySnapshot;
    }

    return {
      currentRates: {
        sellAUD: toSafePositiveNumber(latestRawRow.sell_aud),
        buyAUD: toSafePositiveNumber(latestRawRow.buy_aud),
        // Prefer updated_at (changes on every admin save) over created_at (immutable after INSERT)
        lastUpdated: latestRawRow.updated_at ?? latestRawRow.created_at ?? latestRawRow.date,
        specialSellAUD: toSafePositiveNumber(latest.data?.special_sell_aud),
        specialBuyAUD: toSafePositiveNumber(latest.data?.special_buy_aud),
      },
      chartDataDaily: normalizedData,
    };
  } catch {
    return emptySnapshot;
  }
}

export const getRatesSnapshot = unstable_cache(fetchRatesSnapshot, ["rates-snapshot-v2"], {
  revalidate: 300,
  tags: ["rates-snapshot-v1"],
});

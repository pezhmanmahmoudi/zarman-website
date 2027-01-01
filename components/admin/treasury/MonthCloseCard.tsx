"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, Lock } from "lucide-react";
import { useAdminTransition as useTransition } from "@/components/admin/ui/useAdminTransition";
import { closeProfitMonth, reopenProfitMonth } from "@/app/actions/treasury.actions";
import { fmtAUD, fmtRate } from "@/lib/accounting-engine";
import { MONTH_CLOSE_DRIFT_AUD, type MonthCloseState } from "@/lib/profit-statement";
import { profitPeriodHref } from "@/lib/treasury-navigation";
import s from "@/styles/admin/ProfitStatement.module.css";

const SUGGESTION_SOURCE = { trades: "the average of that day's AUD purchases", settings: "the Settings rate of that day" } as const;

const closedAtLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", dateStyle: "short" }).format(new Date(iso));

/**
 * The month-end close of a finished month: confirm the buy rate its last day is
 * valued at, or see the close and reopen it. A close keeps the profit of that
 * moment, so any later change to the month is shown against it.
 */
export default function MonthCloseCard({ state, netAUD }: { state: MonthCloseState; netAUD: number }) {
  const id = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rate, setRate] = useState(state.status === "open" && state.suggestedRate > 0 ? String(Math.round(state.suggestedRate)) : "");
  const [note, setNote] = useState("");
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state.status === "unavailable") {
    return (
      <section className={s.card} aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>Close the month</h3>
        <p className={s.note}>To close months, first run this file in the Supabase SQL editor:</p>
        <code className={s.closeCode}>supabase/migrations/20261204_74_profit_month_closes.APPLY_MANUALLY.sql</code>
      </section>
    );
  }

  const run = (action: () => Promise<{ success: true } | { error: string }>, after?: () => void) => {
    setError(null);
    start(async () => {
      const result = await action();
      if ("error" in result) { setError(result.error); return; }
      after?.();
      router.refresh();
    });
  };

  if (state.status === "closed") {
    const { close, driftAUD } = state;
    const drifted = Math.abs(driftAUD) >= MONTH_CLOSE_DRIFT_AUD;
    return (
      <section className={s.card} aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`} className={s.closeTitle}><Lock size={15} aria-hidden="true" /> This month is closed</h3>
        <p className={s.note}>
          Closed on {closedAtLabel(close.closedAt)}{close.closedByEmail && <> by <bdi>{close.closedByEmail}</bdi></>} at a month-end rate of {fmtRate(close.rate)}.
          {" "}Net profit at the close was {fmtAUD(close.netAUD)} AUD. The next month starts from the same rate.
        </p>
        {close.note && <p className={s.note}>Note: <bdi>{close.note}</bdi></p>}
        {drifted && (
          <div className={s.alert} role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <p>
              Net profit for this month has moved from {fmtAUD(close.netAUD)} to {fmtAUD(netAUD)} AUD since it was closed.
              {" "}Usually a row dated in this month or earlier was edited, added or deleted after the close, or the way profit is calculated changed.
              {" "}If that is right, reopen the month and close it again to keep the new figure.
            </p>
          </div>
        )}
        {error && <p className={s.closeError} role="alert">{error}</p>}
        {state.reopenFirst ? (
          <p className={s.note}>
            Months reopen from the latest back. To reopen this month, first reopen{" "}
            <Link href={profitPeriodHref(state.reopenFirst.month)} prefetch={false} className={s.link}>{state.reopenFirst.label}</Link>.
          </p>
        ) : confirmReopen ? (
          <div className={s.closeActions}>
            <span className={s.note}>Once reopened, the month end is valued again at that day&apos;s AUD purchases.</span>
            <button type="button" className={s.closeButton} disabled={pending}
              onClick={() => run(() => reopenProfitMonth(close.month), () => setConfirmReopen(false))}>
              {pending ? "Reopening…" : "Yes, reopen"}
            </button>
            <button type="button" className={s.closeGhostButton} disabled={pending} onClick={() => setConfirmReopen(false)}>Cancel</button>
          </div>
        ) : (
          <div className={s.closeActions}>
            <button type="button" className={s.closeGhostButton} onClick={() => setConfirmReopen(true)}>Reopen month</button>
          </div>
        )}
      </section>
    );
  }

  if (state.closeFirst) {
    return (
      <section className={s.card} aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>Close the month</h3>
        <p className={s.note}>
          This month has ended but is not closed yet. Months close in order, because each month starts from the closing rate of the one before.
          {" "}Close <Link href={profitPeriodHref(state.closeFirst.month)} prefetch={false} className={s.link}>{state.closeFirst.label}</Link> first.
        </p>
      </section>
    );
  }

  const parsed = Number(rate.replace(/[,\s]/g, ""));
  const valid = Number.isFinite(parsed) && parsed > 0;
  return (
    <section className={s.card} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Close the month</h3>
      <p className={s.note}>
        This month has ended but is not closed yet. Confirm the AUD buy rate at the end of {state.closingDate}.
        {" "}The Toman held at month end is valued at this rate, and the next month starts from it.
        {state.suggestedRate > 0 && <> Suggested: {fmtRate(state.suggestedRate)}, from {SUGGESTION_SOURCE[state.suggestedSource]}. If you know the rate at the end of the day, enter that instead.</>}
      </p>
      <form className={s.closeForm} onSubmit={event => {
        event.preventDefault();
        if (!valid) { setError("The month-end rate must be a positive number."); return; }
        run(() => closeProfitMonth({ month: state.month, rate: parsed, note }), () => setNote(""));
      }}>
        <label className={s.closeField}>
          <span>Month-end rate (Toman per AUD)</span>
          <input className={s.closeInput} inputMode="numeric" value={rate} disabled={pending}
            aria-invalid={rate !== "" && !valid} onChange={event => { setRate(event.target.value); setError(null); }} />
        </label>
        <label className={s.closeField}>
          <span>Note (optional)</span>
          <input className={s.closeInput} value={note} maxLength={500} disabled={pending} onChange={event => setNote(event.target.value)} />
        </label>
        <button type="submit" className={s.closeButton} disabled={pending || !valid}>
          {pending ? "Closing…" : "Close month"}
        </button>
      </form>
      {error && <p className={s.closeError} role="alert">{error}</p>}
    </section>
  );
}

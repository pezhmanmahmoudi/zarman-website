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

const SUGGESTION_SOURCE_FA = { trades: "میانگین خریدهای دلار در همان روز", settings: "نرخ تنظیمات در همان روز" } as const;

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
        <h3 id={`${id}-title`}>بستن ماه</h3>
        <p className={s.note}>برای بستن ماه، اول این فایل را در بخش اس‌کیو‌ال سوپابیس اجرا کنید:</p>
        <code className={s.closeCode} dir="ltr">supabase/migrations/20261204_74_profit_month_closes.APPLY_MANUALLY.sql</code>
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
        <h3 id={`${id}-title`} className={s.closeTitle}><Lock size={15} aria-hidden="true" /> این ماه بسته شده است</h3>
        <p className={s.note}>
          در <bdi dir="ltr">{closedAtLabel(close.closedAt)}</bdi>{close.closedByEmail && <> توسط <bdi dir="ltr">{close.closedByEmail}</bdi></>} با نرخ پایان ماه {fmtRate(close.rate)} بسته شد.
          {" "}سود ثبت‌شده در لحظه‌ی بستن {fmtAUD(close.netAUD)} دلار بود. این نرخ برای شروع ماه بعد هم به کار می‌رود.
        </p>
        {close.note && <p className={s.note}>یادداشت: {close.note}</p>}
        {drifted && (
          <div className={s.alert} role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <p>
              سود این ماه بعد از بستن از {fmtAUD(close.netAUD)} به {fmtAUD(netAUD)} دلار رسیده است.
              {" "}معمولاً یعنی سطری با تاریخ این ماه یا قبل از آن بعد از بستن ویرایش، اضافه یا حذف شده، یا روش محاسبهٔ سود عوض شده است.
              {" "}اگر آن تغییر درست است، ماه را باز کنید و دوباره ببندید تا عدد جدید ثبت شود.
            </p>
          </div>
        )}
        {error && <p className={s.closeError} role="alert">{error}</p>}
        {state.reopenFirst ? (
          <p className={s.note}>
            ماه‌ها از آخر به اول باز می‌شوند. برای باز کردن این ماه، اول{" "}
            <Link href={profitPeriodHref(state.reopenFirst.month)} prefetch={false} className={s.link}>{state.reopenFirst.label}</Link> را باز کنید.
          </p>
        ) : confirmReopen ? (
          <div className={s.closeActions}>
            <span className={s.note}>با باز کردن، پایان این ماه دوباره با خریدهای همان روز سنجیده می‌شود.</span>
            <button type="button" className={s.closeButton} disabled={pending}
              onClick={() => run(() => reopenProfitMonth(close.month), () => setConfirmReopen(false))}>
              {pending ? "در حال باز کردن…" : "بله، باز شود"}
            </button>
            <button type="button" className={s.closeGhostButton} disabled={pending} onClick={() => setConfirmReopen(false)}>انصراف</button>
          </div>
        ) : (
          <div className={s.closeActions}>
            <button type="button" className={s.closeGhostButton} onClick={() => setConfirmReopen(true)}>باز کردن ماه</button>
          </div>
        )}
      </section>
    );
  }

  if (state.closeFirst) {
    return (
      <section className={s.card} aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>بستن ماه</h3>
        <p className={s.note}>
          این ماه تمام شده ولی هنوز بسته نشده است. ماه‌ها به ترتیب بسته می‌شوند، چون هر ماه با نرخ پایان ماه قبلش شروع می‌شود.
          {" "}اول <Link href={profitPeriodHref(state.closeFirst.month)} prefetch={false} className={s.link}>{state.closeFirst.label}</Link> را ببندید.
        </p>
      </section>
    );
  }

  const parsed = Number(rate.replace(/[,\s]/g, ""));
  const valid = Number.isFinite(parsed) && parsed > 0;
  return (
    <section className={s.card} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>بستن ماه</h3>
      <p className={s.note}>
        این ماه تمام شده ولی هنوز بسته نشده است. نرخ خرید دلار در پایان <bdi dir="ltr">{state.closingDate}</bdi> را تأیید کنید.
        {" "}تومان‌های پایان ماه با این نرخ سنجیده می‌شوند و شروع ماه بعد هم با همین نرخ حساب می‌شود.
        {state.suggestedRate > 0 && <> پیشنهاد: {fmtRate(state.suggestedRate)}، از {SUGGESTION_SOURCE_FA[state.suggestedSource]}. اگر نرخ آخر روز را می‌دانید، همان را بنویسید.</>}
      </p>
      <form className={s.closeForm} onSubmit={event => {
        event.preventDefault();
        if (!valid) { setError("نرخ پایان ماه باید عددی مثبت باشد."); return; }
        run(() => closeProfitMonth({ month: state.month, rate: parsed, note }), () => setNote(""));
      }}>
        <label className={s.closeField}>
          <span>نرخ پایان ماه (تومان برای هر دلار)</span>
          <input className={s.closeInput} dir="ltr" inputMode="numeric" value={rate} disabled={pending}
            aria-invalid={rate !== "" && !valid} onChange={event => { setRate(event.target.value); setError(null); }} />
        </label>
        <label className={s.closeField}>
          <span>یادداشت (اختیاری)</span>
          <input className={s.closeInput} value={note} maxLength={500} disabled={pending} onChange={event => setNote(event.target.value)} />
        </label>
        <button type="submit" className={s.closeButton} disabled={pending || !valid}>
          {pending ? "در حال بستن…" : "بستن ماه"}
        </button>
      </form>
      {error && <p className={s.closeError} role="alert">{error}</p>}
    </section>
  );
}

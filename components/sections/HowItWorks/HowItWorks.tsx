"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { ArrowDownUp, Check, Copy } from "lucide-react";
import Frame from "@/components/ui/Frame/Frame";
import { useLive, useOnScreen } from "@/components/ui/Live/useLive";
import shared from "@/components/ui/Section/Section.module.css";
import { useRates } from "@/context/RateContext";
import { useSpecialRates } from "@/hooks/useSpecialRates";
import { formatLocalizedNumber } from "@/lib/numbers";
import styles from "./HowItWorks.module.css";

const stepsFa = [
  {
    id: "step-1",
    number: "01",
    title: "ثبت درخواست تراکنش",
    text: "وارد حساب کاربری شوید و مبلغ و جهت حواله را در داشبورد وارد کنید. نرخ پیشنهادی و شرایط پرداخت را بررسی و سپس درخواست تراکنش را ثبت نمایید. برای راهنمایی می‌توانید از طریق واتس‌اپ با زرمان تماس بگیرید.",
  },
  {
    id: "step-2",
    number: "02",
    title: "احراز هویت (KYC)",
    text: "زرمان پیش از پردازش حواله هویت شما را بررسی می‌کند. مدرک شناسایی معتبر و اطلاعات درخواستی را ارسال کنید؛ بسته به شرایط تراکنش ممکن است مدارک بیشتری لازم باشد.",
  },
  {
    id: "step-3",
    number: "03",
    title: "واریز وجه",
    text: "پس از تایید هویت، اطلاعات حساب بانکی جهت واریز در اختیار شما قرار می‌گیرد. در این مرحله، کافیست مبلغ مشخص‌شده را در زمان مقرر به حساب زرمان واریز نمایید.",
  },
  {
    id: "step-4",
    number: "04",
    title: "انتقال و تسویه نهایی",
    text: "پس از تأیید دریافت وجه و تکمیل بررسی‌های لازم، حواله برای تسویه پردازش می‌شود. زمان نهایی به شرایط بانکی و مشخصات تراکنش بستگی دارد. وضعیت و رسید تراکنش را در حساب کاربری پیگیری کنید.",
  },
];

const stepsEn = [
  {
    id: "step-1",
    number: "01",
    title: "Submit a Transaction Request",
    text: "Sign in and enter your transfer amount and direction in the dashboard. Review the offered rate and payment conditions before submitting a transaction request. Contact Zarman through WhatsApp if you need help.",
  },
  {
    id: "step-2",
    number: "02",
    title: "Identity Verification (KYC)",
    text: "Zarman verifies your identity before processing a transfer. Provide a valid identity document and the requested details; additional documents may be needed depending on the transaction.",
  },
  {
    id: "step-3",
    number: "03",
    title: "Deposit Funds",
    text: "Once your identity is verified, you will receive our bank account details for the deposit. Simply transfer the specified amount to Zarman's account within the agreed timeframe.",
  },
  {
    id: "step-4",
    number: "04",
    title: "Transfer & Final Settlement",
    text: "After receipt of funds is confirmed and required checks are complete, the transfer is processed for settlement. Timing depends on banking availability and transaction details. Follow the status and receipt in your account.",
  },
];

/*
 * What the dashboard shows at each step, in its own words (OnlineRequestSubmit,
 * DashboardIdentityCard, RequestPaymentInstructions, request journey). They illustrate
 * the text beside them and are hidden from screen readers.
 */
function useAmounts(isEn: boolean) {
  const { currentRates } = useRates();
  const locale = isEn ? "en" : "fa";
  const rate = useSpecialRates().sell_aud ?? currentRates.buyAUD ?? 0;
  const n = (v: number) => (v > 0 ? formatLocalizedNumber(v, locale, { maximumFractionDigits: 0 }) : "—");
  return { sent: n(3000), received: n(rate * 3000), aud: isEn ? "AUD" : "دلار استرالیا", toman: isEn ? "Toman" : "تومان" };
}

function RequestScreen({ isEn }: { isEn: boolean }) {
  const a = useAmounts(isEn);
  return (
    <>
      <div className={styles.field}>
        <span>{isEn ? "You send" : "شما ارسال می‌کنید"}</span>
        <b><em>{a.sent}</em> <small>{a.aud}</small></b>
      </div>
      <i className={styles.swap}><ArrowDownUp size={18} /></i>
      <div className={styles.field}>
        <span>{isEn ? "Recipient gets" : "دریافتی گیرنده"}</span>
        <b>{a.received} <small>{a.toman}</small></b>
      </div>
      <span className={styles.pill}>{isEn ? "Submit a Transaction Request" : "ثبت درخواست تراکنش"}</span>
    </>
  );
}

function IdentityScreen({ isEn }: { isEn: boolean }) {
  return (
    <>
      <span className={styles.caption}>{isEn ? "Identity status" : "وضعیت احراز هویت"}</span>
      <div className={styles.passport}>
        <svg viewBox="0 0 88 108"><circle cx="44" cy="42" r="17" /><path d="M12 108c0-20 14-34 32-34s32 14 32 34z" /></svg>
        <div><i /><i /><i /><i /></div>
        <u />
      </div>
      <strong className={styles.verdict}>
        <span className={styles.tick}><Check size={18} strokeWidth={3} /></span>
        {isEn ? "Your identity is verified" : "هویت شما تأیید شده است"}
      </strong>
    </>
  );
}

function DepositScreen({ isEn }: { isEn: boolean }) {
  const a = useAmounts(isEn);
  const rows = [
    [isEn ? "Account name" : "نام صاحب حساب", "Zarman"],
    ["BSB", "••• •••"],
    ["Account Number", "•••• ••••"],
    [isEn ? "Transaction code / transfer reference" : "کد تراکنش / شرح واریز", "••••••"],
  ];
  return (
    <>
      <span className={styles.caption}>{isEn ? "Amount you need to transfer" : "مبلغی که باید واریز کنید"}</span>
      <b className={styles.amount}>{a.sent} <small>{a.aud}</small></b>
      <dl className={styles.bank}>
        {rows.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd><bdi dir="ltr">{value}</bdi><Copy size={15} /></dd></div>
        ))}
      </dl>
    </>
  );
}

function DoneScreen({ isEn }: { isEn: boolean }) {
  const a = useAmounts(isEn);
  return (
    <>
      <span className={styles.seal}><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" /><path d="M20 33.5l8.5 8.5L45 24.5" /></svg></span>
      <strong className={styles.done}>{isEn ? "Transfer completed" : "انتقال تکمیل شد"}</strong>
      <dl className={styles.bank}>
        <div><dt>{isEn ? "Total to pay" : "مجموع پرداخت"}</dt><dd>{a.sent} <small>{a.aud}</small></dd></div>
        <div><dt>{isEn ? "Recipient receives" : "دریافتی گیرنده"}</dt><dd>{a.received} <small>{a.toman}</small></dd></div>
      </dl>
    </>
  );
}

const screens = [RequestScreen, IdentityScreen, DepositScreen, DoneScreen];

type StepProps = {
  step: (typeof stepsFa)[number]; active: boolean;
  onLive: () => void; onTimeUp: () => void; children: ReactNode;
};

function Step({ step, active, onLive, onTimeUp, children }: StepProps) {
  const ref = useRef<HTMLElement>(null);
  const live = useLive(ref);
  useEffect(() => { if (live) onLive(); }, [live, onLive]);
  return (
    <article ref={ref} className={styles.step} data-active={active || undefined}>
      <span className={styles.track} aria-hidden="true"><i onAnimationEnd={onTimeUp} /></span>
      <span className={styles.number} aria-hidden="true"><i>{step.number[0]}</i>{step.number[1]}</span>
      <h3 className={styles.name}>{step.title}</h3>
      <p className={styles.text}>{step.text}</p>
      <div className={styles.picture} aria-hidden="true"><div className={styles.screen}>{children}</div></div>
    </article>
  );
}

/**
 * Four steps beside one picture. On a computer the picture follows the step whose line
 * is filling: they take turns while the section is on screen, wait under the pointer,
 * and stay put for visitors who prefer less motion. Phones give every step its own picture.
 */
export default function HowItWorks() {
  const { locale } = useParams<{ locale: string }>();
  const isEn = locale === "en";
  const steps = isEn ? stepsEn : stepsFa;
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(listRef, "-25% 0px -25% 0px");

  return (
    <section id="how-it-works" className={`${shared.section} ${shared.mist}`} aria-labelledby="how-it-works-title">
      <Frame />
      <div className={shared.container}>
        <div className={shared.head}>
          <h2 id="how-it-works-title" className={shared.title}>
            {isEn ? "The Smart Path to Money Transfer at Zarman" : "مسیر هوشمند انتقال وجه در زرمان"}
          </h2>
          <p className={shared.lead}>
            {isEn
              ? "From request to completed transaction — designed for simplicity and speed. Zarman's dedicated user panel delivers a transparent, seamless, and modern experience for managing your currency affairs."
              : "مراحل ثبت درخواست تا تکمیل تراکنش، با تمرکز بر سادگی و سرعت طراحی شده است. پنل کاربری اختصاصی زرمان، تجربه‌ای شفاف، بی‌دردسر و مدرن از مدیریت امور ارزی را برای شما رقم می‌زند."}
          </p>
        </div>

        <div ref={listRef} className={styles.steps} data-playing={onScreen || undefined}>
          {steps.map((step, i) => {
            const Screen = screens[i];
            return (
              <Step key={step.id} step={step} active={i === active} onLive={() => setActive(i)} onTimeUp={() => setActive((i + 1) % steps.length)}>
                <Screen isEn={isEn} />
              </Step>
            );
          })}
        </div>
      </div>
    </section>
  );
}

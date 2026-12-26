"use client";

import React, { useState, useMemo, useEffect } from "react";
import { Check, ServerCrash, PauseCircle } from "lucide-react";
import { DashboardIdentityCard } from "./DashboardIdentityCard";
import FeeChangeNotice from "@/components/ui/FeeChangeNotice/FeeChangeNotice";
import { DashboardLottieScene } from "./DashboardLottieScene";
import { TransferRecipientPicker } from "./TransferRecipientPicker";
import { KIND_ROUTE, TransferKindPicker, type TransferKind } from "./TransferKindPicker";
import { OTHER_PAYMENT, RefundFields } from "./RefundFields";
import { InstitutionPaymentFields, type InstitutionPaymentErrors } from "./InstitutionPaymentFields";
import { isInstitutionPaymentLink, normalizeInstitutionPaymentLink, paymentInstitution } from "@/lib/payments/institutions";
import Stepper, { Step } from "@/components/Stepper";
import { DashboardCard, DashboardMagicCard, DashboardButton, DashboardPageHeader, DashboardReveal, StatusBadge, dashboardInputClass } from "@/components/dashboard/dashboard-ui";
import { cn } from "@/lib/utils";
import { Profile } from "@/app/[locale]/dashboard/dashboard.types";
import type { Recipient } from "@/app/[locale]/dashboard/dashboard.types";
import { useFinanceConfig } from "@/context/FinanceConfigContext";
import {
  calcEquivalentTomanForRequestType,
  calcQuotedRawAudFromEquivalent,
  calcSettlementAudForRequestType,
} from "@/lib/pricing";
import { amountFromNet, requestFeeAud, serviceFeeNote, TRAVEL_INSTITUTION_ID, type ServiceKind } from "@/lib/service-fees";
import type { InstitutionPayment, QuoteSnapshot } from "@/lib/requests/types";
import { OnlineRequestSubmit } from "@/components/requests/OnlineRequestSubmit";
import { useRoutePolicy } from "@/context/RoutePolicyContext";
import { otherRoute, type RoutePolicy } from "@/lib/requests/route-policy";
import { routeLimitText, routeNotice } from "@/lib/requests/route-copy";
import { routeAmountIssue, routeIssueMessage, transferRouteName } from "@/lib/requests/validation";
import { RouteNoticeBanner, RoutePill } from "@/components/ui/RouteStatus/RouteStatus";
import { supabase } from "@/lib/supabase";
import { SelectBox } from "@/components/ui/SelectBox/SelectBox";
import { RecipientModal } from "@/components/dashboard/RecipientModal";
import { getRecipients, validatePromoCode } from "@/app/actions/transaction.actions";
import { listMyInstitutionPayments } from "@/app/actions/request.actions";
import { useT } from "@/hooks/useT";
import { useLocale } from "@/context/LocaleContext";
import { feeLabel, fundingLabel, payoutLabel, REFUND_ESTIMATE_NOTE, requestError } from "@/components/requests/request-labels";
import { quoteExchangeRates } from "@/lib/requests/rates";
import { RequestExchangeRates } from "@/components/requests/RequestExchangeRates";
import { dashboardNumber, normaliseAmountDigits, localiseAmountDraft } from "@/lib/dashboard/numbers";
import { dashboardPalette } from "@/lib/dashboard/palette";
import flow from "@/styles/dashboard/DashboardProfileFlow.module.css";
import transfer from "@/styles/dashboard/DashboardTransferFlow.module.css";

const formStepColors = [dashboardPalette.violet, dashboardPalette.sky, dashboardPalette.teal];
const INSTITUTION_RECIPIENT = "__edu_exam__";

// Keep the recorded values stable while displaying concise labels in the chosen language.
const sourceOptions: Array<[string, string, string]> = [
  ["Employment income e.g. salary, bonus, commission", "Employment income", "حقوق و درآمد شغلی"],
  ["Business income e.g. earnings, profits", "Business income", "درآمد کسب‌وکار"],
  ["Family support or gift (overseas transfer)", "Family support / gift — overseas", "کمک یا هدیه خانواده — خارج از کشور"],
  ["Family support or gift (transfer within Australia)", "Family support / gift — Australia", "کمک یا هدیه خانواده — داخل استرالیا"],
  ["Government benefits or grants", "Government benefits / grants", "کمک‌هزینه دولتی"],
  ["Compensation e.g. insurance, divorce settlement", "Compensation / settlement", "غرامت یا تسویه حقوقی"],
  ["Investment income e.g. interest, dividends, rent", "Investment income", "درآمد سرمایه‌گذاری"],
  ["Liquidation or sale of assets", "Sale of assets", "فروش دارایی"],
  ["Real estate", "Real estate", "املاک"],
  ["Super or pension", "Super / pension", "بازنشستگی"],
  ["Windfall e.g. inheritance, redundancy, winnings", "Inheritance / windfall", "ارث یا درآمد غیرمنتظره"],
  ["Loan", "Loan", "وام"],
  ["Tax refund", "Tax refund", "بازپرداخت مالیات"],
];
const REFUND_SOURCE_OF_FUNDS = "Refund from an institution", REFUND_REASON = "Refund of an earlier payment";
/** The purpose is clear from the kind of transfer; the customer can still change it. */
const KIND_PURPOSE: Partial<Record<TransferKind, string>> = { institution: "International Payment", travel: "Travel expenses" };
const purposeOptions: Array<[string, string]> = [
  ["Support Family", "کمک به خانواده"], ["Loan repayment", "بازپرداخت وام"],
  ["Personal savings / investment", "پس‌انداز یا سرمایه‌گذاری شخصی"], ["Business payment", "پرداخت تجاری"],
  ["Education expenses", "هزینه تحصیل"], ["International Payment", "پرداخت بین‌المللی"],
  ["Medical expenses", "هزینه درمان"], ["Property purchase", "خرید ملک"],
  ["Travel expenses", "هزینه سفر"], ["Other", "سایر"],
];

function faToEnDigits(input: string) { const fa = "۰۱۲۳۴۵۶۷۸۹", ar = "٠١٢٣٤٥٦٧٨٩"; return String(input).replace(/[۰-۹٠-٩]/g, (d) => String(fa.includes(d) ? fa.indexOf(d) : ar.indexOf(d))); }
function getRawNumber(value: string) {
  let v = normaliseAmountDigits(value);
  v = v.replace(/٫/g, ".").replace(/،/g, "").replace(/,/g, "").replace(/[^\d.]/g, "");
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function formatNumberUI(num: number | null, locale: string, isToman: boolean = false) {
  if (num === null || !num) return "";
  const options = isToman ? { maximumFractionDigits: 0 } : { maximumFractionDigits: 2 };
  return dashboardNumber(Number(num), locale, options.maximumFractionDigits);
}

function formatAudState(num: number, locale: string) {
  return num > 0 ? formatNumberUI(num, locale, false) : "";
}

function formatIrtState(num: number, locale: string) {
  return num > 0 ? formatNumberUI(Math.round(num), locale, true) : "";
}

type RequestHubProps = {
  isApproved: boolean;
  txType: "buy_aud" | "sell_aud";
  setTxType: (type: "buy_aud" | "sell_aud") => void;
  amountStr: string;
  setAmountStr: (val: string) => void;
  loyaltyBonus: number;
  tailoredRate: number | null; 
  baseRate: number | null;     
  profile: Profile | null;
  initialRecipientId?: string | null;
  motionEnabled?: boolean;

};

export function DashboardRequestHub({ 
  isApproved, txType, setTxType, amountStr, setAmountStr, 
  loyaltyBonus, tailoredRate, baseRate, profile, initialRecipientId, motionEnabled = true
}: RequestHubProps) { 
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [authoritativeQuote, setAuthoritativeQuote] = useState<QuoteSnapshot | null>(null);
  const stepHeading = React.useRef<HTMLHeadingElement>(null);
  const NEW_RECIPIENT_VALUE = "__new__";
  const SELF_DESTINATION_RECIPIENT_VALUE = "__my_destination_account__";

  const amountInputRef = React.useRef<HTMLInputElement>(null);
  const t = useT();
  const locale = useLocale();
  const fa = locale === "fa";
  const text = (en: string, persian: string) => fa ? persian : en;

  const keepAmountCaretAtEnd = () => {
    requestAnimationFrame(() => {
      const el = amountInputRef.current;
      if (!el) return;
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  };
  
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [marketActive, setMarketActive] = useState<boolean>(true);
  const [pauseMessage, setPauseMessage] = useState<string>("");
  // Route switches and limits: the page's copy first, then a fresh read so a route closed a minute ago shows at once.
  const pagePolicy = useRoutePolicy();
  const [livePolicy, setLivePolicy] = useState<RoutePolicy | null>(null);
  const routePolicy = livePolicy ?? pagePolicy;
  const currentRoute = routePolicy?.[txType] ?? null;
  const routesClosed = routePolicy ? !routePolicy.sell_aud.active && !routePolicy.buy_aud.active : false;
  const [sourceOfFunds, setSourceOfFunds] = useState("");
  const [reasonForTransfer, setReasonForTransfer] = useState("");
  const financeConfig = useFinanceConfig();

  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>("");
  const [showRecipientModal, setShowRecipientModal] = useState(false);
  const [recipientModalMode, setRecipientModalMode] = useState<"standard" | "self_destination">("standard");

  const [promoInput, setPromoInput] = useState("");
  const [promoValidating, setPromoValidating] = useState(false);
  const [promoDiscount, setPromoDiscount] = useState<number | null>(null);
  const [promoMsg, setPromoMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [promoEffectiveRate, setPromoEffectiveRate] = useState<number | null>(null);
  const [paymentLink, setPaymentLink] = useState("");
  const [institutionName, setInstitutionName] = useState("");
  const [equivalentStr, setEquivalentStr] = useState("");
  const [kind, setKind] = useState<TransferKind>("account");
  const [refundPayments, setRefundPayments] = useState<InstitutionPayment[] | null>(null);
  const [refundPaymentId, setRefundPaymentId] = useState("");
  const [refundFrom, setRefundFrom] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [showRefundError, setShowRefundError] = useState(false);
  const [quoteSource, setQuoteSource] = useState<"aud" | "irt">("aud");
  const [recipientStatus, setRecipientStatus] = useState<"loading" | "ready" | "error">("loading");
  const [recipientAttempt, setRecipientAttempt] = useState(0);
  const [institutionId, setInstitutionId] = useState("");
  const [paymentUsername, setPaymentUsername] = useState("");
  const [paymentPassword, setPaymentPassword] = useState("");
  const [showEducationErrors, setShowEducationErrors] = useState(false);
  const recipientReadVersion = React.useRef(0);
  const promoGeneration = React.useRef(0);

  useEffect(() => {
    // A quote, a recipient and payment details belong to one kind of transfer in one direction.
    promoGeneration.current += 1;
    setSelectedRecipientId(""); setPaymentLink(""); setInstitutionName("");
    setInstitutionId(""); setPaymentUsername(""); setPaymentPassword("");
    setShowEducationErrors(false);
    setRefundPaymentId(""); setRefundFrom(""); setRefundReference(""); setShowRefundError(false);
    setPromoDiscount(null); setAppliedPromoCode(null); setPromoEffectiveRate(null); setPromoMsg(null);
    setPromoValidating(false);
  }, [txType, kind]);

  useEffect(() => { setReasonForTransfer(KIND_PURPOSE[kind] ?? ""); }, [kind]);

  useEffect(() => {
    // The page moved to the other direction, for example because this one closed.
    const route = KIND_ROUTE[kind];
    if (route && route !== txType) setKind("account");
  }, [txType, kind]);

  const refund = kind === "refund";
  useEffect(() => {
    if (!refund || refundPayments) return;
    let alive = true;
    // Without the list the customer can still name the payment.
    listMyInstitutionPayments().then(result => { if (alive) setRefundPayments("data" in result && result.data ? result.data : []); })
      .catch(() => { if (alive) setRefundPayments([]); });
    return () => { alive = false; };
  }, [refund, refundPayments]);

  useEffect(() => {
    // A promotion must be rechecked if the underlying live rate changes.
    promoGeneration.current += 1;
    setPromoDiscount(null); setAppliedPromoCode(null); setPromoEffectiveRate(null); setPromoMsg(null); setPromoValidating(false);
  }, [tailoredRate, baseRate]);

  useEffect(() => {
    supabase
      .from("rates_history")
      .select("market_active, pause_message")
      .order("date", { ascending: false })
      .limit(1)
      .single()
      .then(({ data }) => {
        if (data) {
          setMarketActive(data.market_active ?? true);
          setPauseMessage(data.pause_message ?? "");
        }
      });
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/route-policy", { cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then((body: { policy?: RoutePolicy | null } | null) => { if (alive && body?.policy) setLivePolicy(body.policy); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    // Never leave the customer on a closed route while the other one is open.
    if (!routePolicy || step !== 0 || submitted) return;
    const other = otherRoute(txType);
    if (!routePolicy[txType].active && routePolicy[other].active) setTxType(other);
  }, [routePolicy, txType, setTxType, step, submitted]);

  useEffect(() => {
    if (!isApproved) return;
    let active = true;
    const version = ++recipientReadVersion.current;
    getRecipients().then((res) => {
      if (!active || version !== recipientReadVersion.current) return;
      if ("data" in res && res.data) {
        const loaded = res.data;
        setRecipients(previous => [...previous.filter(recipient => !loaded.some(item => item.id === recipient.id)), ...loaded]);
        setRecipientStatus("ready");
      }
      else setRecipientStatus("error");
    }).catch(() => { if (active && version === recipientReadVersion.current) setRecipientStatus("error"); });
    return () => { active = false; };
  }, [isApproved, recipientAttempt]);

  const recipientDirection = txType === "buy_aud" ? "aud" : "irt";
  const preselected = React.useRef<string | null>(null);
  useEffect(() => {
    if (!initialRecipientId || preselected.current === initialRecipientId) return;
    if (recipients.some(recipient=>recipient.id === initialRecipientId && recipient.direction === recipientDirection)) {
      setSelectedRecipientId(initialRecipientId); preselected.current = initialRecipientId;
    }
  },[initialRecipientId,recipients,recipientDirection]);
  const filteredRecipients = recipients.filter((r) => r.direction === recipientDirection);

  const isTravel = kind === "travel";
  const isEduPayment = kind === "institution" || isTravel;
  const serviceKind: ServiceKind | undefined = refund ? "refund" : isTravel ? "travel" : undefined;
  const normalizedPaymentLink = normalizeInstitutionPaymentLink(paymentLink);
  const educationErrors: InstitutionPaymentErrors = {};
  if (!isTravel && !paymentInstitution(institutionId) && institutionId !== "other") {
    educationErrors.institution = text("Choose a payment recipient.", "دریافت‌کنندهٔ پرداخت را انتخاب کنید.");
  }
  if (isTravel && !institutionName.trim()) {
    educationErrors.companyName = text("Enter the hotel, airline or booking site.", "نام هتل، شرکت هواپیمایی یا سایت رزرو را وارد کنید.");
  } else if (institutionId === "other" && !institutionName.trim()) {
    educationErrors.companyName = text("Enter the company receiving payment.", "نام شرکت دریافت‌کنندهٔ پرداخت را وارد کنید.");
  }
  if (!normalizedPaymentLink) {
    educationErrors.paymentLink = text("Enter the payment link.", "لینک پرداخت را وارد کنید.");
  } else if (!isInstitutionPaymentLink(normalizedPaymentLink)) {
    educationErrors.paymentLink = text("Enter a valid HTTPS payment link without account credentials in the link.", "یک لینک پرداخت معتبر با https:// وارد کنید؛ اطلاعات ورود به حساب نباید داخل لینک باشد.");
  }
  if (paymentPassword && !paymentUsername.trim()) {
    educationErrors.username = text("Enter the username for this payment account.", "نام کاربری این حساب پرداخت را وارد کنید.");
  }
  if (paymentUsername.trim() && !paymentPassword) {
    educationErrors.password = text("Enter the password for this payment account.", "رمز عبور این حساب پرداخت را وارد کنید.");
  }
  const educationValidationMessage = Object.values(educationErrors)[0] || null;
  const educationDetailsComplete = !educationValidationMessage;
  const hasValidRecipient = isEduPayment || filteredRecipients.some(recipient => recipient.id === selectedRecipientId);

  const handleRecipientChange = (val: string) => {
    if (isSubmitting) return;
    const addingRecipient = val === NEW_RECIPIENT_VALUE || val === SELF_DESTINATION_RECIPIENT_VALUE;
    if (!addingRecipient && !filteredRecipients.some(recipient => recipient.id === val)) return;
    // Adding an account is a new payee choice, not a secondary action on the
    // previous recipient. Cancelling must not silently restore that recipient.
    if (addingRecipient) setSelectedRecipientId("");
    setStepError("");
    if (val === NEW_RECIPIENT_VALUE) {
      setRecipientModalMode("standard");
      setShowRecipientModal(true);
      return;
    }
    if (val === SELF_DESTINATION_RECIPIENT_VALUE) {
      setRecipientModalMode("self_destination");
      setShowRecipientModal(true);
      return;
    }
    setSelectedRecipientId(val);
  };

  const handleRecipientCreated = (r: Recipient) => {
    if (r.direction !== recipientDirection || (profile?.id && r.user_id !== profile.id)) return;
    setRecipients((prev) => [r, ...prev.filter(recipient => recipient.id !== r.id)]);
    setRecipientStatus("ready");
    setSelectedRecipientId(r.id);
    setStepError("");
  };

  // The kind comes before the amount: it decides the fee, so the total never changes on a later step.
  const chooseKind = (next: TransferKind) => {
    if (isSubmitting || next === kind) return;
    setKind(next); setStepError("");
    const route = KIND_ROUTE[next];
    if (route && route !== txType) setTxType(route);
    // A booking has a price and a refund has an amount, both in AUD; the Toman side is worked out from it.
    if (next === "travel" || next === "refund") setQuoteSource("aud");
    // A refund's amount belongs to the payment that is coming back.
    if (next === "refund") setAmountStr("");
  };

  const chooseRefundPayment = (id: string) => {
    const payment = refundPayments?.find(item => item.id === id);
    setRefundPaymentId(id); setShowRefundError(false); setStepError("");
    setRefundFrom(payment?.institution ?? ""); setRefundReference(payment?.reference_code ?? "");
    if (payment) setAmountStr(formatAudState(payment.amount_aud, locale));
  };

  const resetPromo = () => {
    promoGeneration.current += 1;
    setPromoValidating(false);
    setPromoDiscount(null);
    setPromoMsg(null);
    setAppliedPromoCode(null);
    setPromoEffectiveRate(null);
  };

  const handleApplyPromo = async () => {
    if (promoValidating || !promoInput.trim() || rawAmount <= 0 || isRateOffline || tailoredRate === null) return;
    const generation = ++promoGeneration.current;
    setPromoValidating(true);
    setPromoMsg(null);
    try {
      const res = await validatePromoCode(promoInput.trim(), rawAmount, tailoredRate, txType);
      if (generation !== promoGeneration.current) return;
      if ("error" in res && res.error) {
        setPromoMsg({ type: "error", text: requestError(res.error, locale) });
        setPromoDiscount(null);
        setAppliedPromoCode(null);
      } else if ("discount_amount" in res) {
        setPromoDiscount(res.discount_amount ?? null);
        setPromoEffectiveRate(res.effective_rate ?? null);
        setAppliedPromoCode(promoInput.trim().toUpperCase());
        const label = `${formatNumberUI(Number(res.discount_value), locale, true)} ${locale === "fa" ? "تومان بهبود نرخ" : "Toman improved rate"}`;
        setPromoMsg({ type: "success", text: `${locale === "fa" ? "کد تخفیف اعمال شد — " : "Promo code applied — "}${label}` });
      }
    } catch {
      if (generation === promoGeneration.current) setPromoMsg({ type: "error", text: locale === "fa" ? "بررسی کد ممکن نشد. دوباره تلاش کنید." : "Could not check this code. Please retry." });
    } finally {
      if (generation === promoGeneration.current) setPromoValidating(false);
    }
  };

  const rawAmount = getRawNumber(amountStr);
  const enteredAmount = quoteSource === "irt" ? getRawNumber(equivalentStr) : rawAmount;
  useEffect(() => { setAuthoritativeQuote(null); }, [enteredAmount, quoteSource, txType, selectedRecipientId, appliedPromoCode, sourceOfFunds, reasonForTransfer, institutionId, institutionName, paymentLink, kind, refundFrom, refundReference]);
  useEffect(() => { if (step !== 2) setAuthoritativeQuote(null); }, [step]);
  const appliedFee = requestFeeAud(rawAmount, financeConfig, serviceKind);
  const routeLimits = routePolicy ? { sell_aud: { enabled: routePolicy.sell_aud.active, min_aud: routePolicy.sell_aud.min_aud, max_aud: routePolicy.sell_aud.max_aud }, buy_aud: { enabled: routePolicy.buy_aud.active, min_aud: routePolicy.buy_aud.min_aud, max_aud: routePolicy.buy_aud.max_aud } } : null;
  const amountIssue = routeLimits ? routeAmountIssue(routeLimits, txType, rawAmount > 0 ? rawAmount : undefined) : null;
  const amountIssueText = amountIssue && amountIssue.kind !== "inactive" ? routeIssueMessage(amountIssue, locale) : "";
  const summaryFee = authoritativeQuote?.base_fee_aud ?? appliedFee;
  const summaryRawAud = authoritativeQuote?.raw_amount_aud ?? rawAmount;
  const summaryLoyalty = authoritativeQuote?.loyalty_discount ?? loyaltyBonus * rawAmount;
  const summaryPromo = authoritativeQuote?.discount_amount ?? promoDiscount;
  const isRateOffline = baseRate === null || tailoredRate === null;
  const activeRate = promoEffectiveRate ?? tailoredRate;
  const summaryRates = authoritativeQuote
    ? quoteExchangeRates(authoritativeQuote)
    : { base: baseRate, loyalty: tailoredRate, applied: activeRate };
  const settlementAud = useMemo(
    () => calcSettlementAudForRequestType(rawAmount, appliedFee, txType),
    [rawAmount, appliedFee, txType],
  );
  const resultNumber = (rawAmount === 0 || isRateOffline || activeRate === null)
    ? 0
    : calcEquivalentTomanForRequestType(rawAmount, activeRate, appliedFee, txType);

  useEffect(() => {
    if (quoteSource === "irt") return;
    setEquivalentStr(resultNumber > 0 ? formatIrtState(resultNumber, locale) : "");
  }, [quoteSource, resultNumber, locale]);

  useEffect(() => {
    if (quoteSource !== "irt") return;
    if (isRateOffline || activeRate === null) {
      setAmountStr("");
      return;
    }

    const equivalentValue = getRawNumber(equivalentStr);
    if (equivalentValue <= 0) {
      setAmountStr("");
      return;
    }

    const nextRaw = serviceKind
      ? (amountFromNet(Math.round(equivalentValue / activeRate * 100), txType, financeConfig, serviceKind)?.rawCents ?? 0) / 100
      : calcQuotedRawAudFromEquivalent(equivalentValue, activeRate, financeConfig, txType);
    const nextAmount = formatAudState(nextRaw, locale);
    if (nextAmount !== amountStr) {
      setAmountStr(nextAmount);
    }
  }, [quoteSource, equivalentStr, isRateOffline, activeRate, financeConfig, txType, serviceKind, amountStr, setAmountStr, locale]);

  const handleInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuoteSource("aud");
    let val = e.target.value;
    val = val.replace(/٫/g, ".").replace(/[^\d۰-۹٠-٩.]/g, "");
    const normalized = faToEnDigits(val);
    const dotCount = (normalized.match(/\./g) || []).length;
    if (dotCount > 1) return;

    if (normalized === "") {
      setAmountStr(""); resetPromo(); keepAmountCaretAtEnd(); return;
    }
    if (normalized === ".") {
      setAmountStr(locale === "fa" ? "۰." : "0."); resetPromo(); keepAmountCaretAtEnd(); return;
    }
    if (normalized === "0") {
      setAmountStr(locale === "fa" ? "۰" : "0"); resetPromo(); keepAmountCaretAtEnd(); return;
    }
    if (normalized.includes(".")) {
      const [intRaw, decRaw = ""] = normalized.split(".");
      setAmountStr(localiseAmountDraft(`${intRaw || "0"}.${decRaw.slice(0, 2)}`, locale));
      resetPromo(); keepAmountCaretAtEnd();
      return;
    }

    const raw = getRawNumber(normalized);
    setAmountStr(formatAudState(raw, locale));
    resetPromo();
    keepAmountCaretAtEnd();
  };

  const handleEquivalentInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuoteSource("irt");
    let val = e.target.value;
    val = val.replace(/[^\d۰-۹٠-٩]/g, "");
    const normalized = faToEnDigits(val).replace(/[^\d]/g, "");

    if (!normalized) {
      setEquivalentStr("");
      setAmountStr("");
      resetPromo();
      return;
    }

    const equivalentValue = Number(normalized);
    setEquivalentStr(formatIrtState(equivalentValue, locale));
    resetPromo();
  };


  function goToStep(next: number) {
    if (submitted) return;
    setStep(next); setStepError(""); setShowEducationErrors(false);
    requestAnimationFrame(()=>{ stepHeading.current?.focus({preventScroll:true}); stepHeading.current?.scrollIntoView({block:"nearest",behavior:"auto"}); });
  }
  function nextStep() {
    if (step === 0 && refund && !refundFrom.trim()) { setStepError(""); setShowRefundError(true); return; }
    if (step === 0 && (!Number.isFinite(rawAmount) || rawAmount <= 0 || isRateOffline)) { setStepError(locale === "fa" ? "مبلغ معتبر وارد کنید." : "Enter a valid amount."); return; }
    if (step === 0 && amountIssue) { setStepError(routeIssueMessage(amountIssue, locale)); return; }
    if (step === 1 && !hasValidRecipient) { setStepError(t.hub.allFieldsRequired); return; }
    if (step === 1 && isEduPayment) {
      setPaymentLink(normalizedPaymentLink);
      if (!educationDetailsComplete) { setStepError(""); setShowEducationErrors(true); return; }
    }
    goToStep(Math.min(2,step+1));
  }

  const [stepLabel, stepTitle, stepHint, nextLabel] = ({
    account: [text("Recipient", "گیرنده"), text("Who are you sending to?", "برای چه کسی می‌فرستید؟"), text("Choose a recipient or add a new account.", "یک گیرنده انتخاب کنید یا حساب جدید اضافه کنید."), text("Next: Recipient Details", "مرحله بعد: اطلاعات گیرنده")],
    institution: [text("Institution", "مؤسسه"), text("Which institution are you paying?", "به کدام مؤسسه پرداخت می‌کنید؟"), text("Choose the institution and enter the payment link it gave you.", "مؤسسه را انتخاب کنید و لینک پرداختی را که به شما داده است وارد کنید."), text("Next: Institution Details", "مرحله بعد: اطلاعات مؤسسه")],
    travel: [text("Booking", "رزرو"), text("Enter your booking details", "اطلاعات رزرو را وارد کنید"), text("Take the booking as far as the payment step and copy its payment link.", "رزرو را تا مرحلهٔ پرداخت پیش ببرید و لینک پرداخت آن را اینجا وارد کنید."), text("Next: Booking Details", "مرحله بعد: اطلاعات رزرو")],
    refund: [text("Account", "حساب مقصد"), text("Where should we pay your refund?", "مبلغ به کدام حساب واریز شود؟"), text("Choose an account in Iran or add a new one.", "یک حساب در ایران انتخاب کنید یا حساب جدید اضافه کنید."), text("Next: Your Account", "مرحله بعد: حساب مقصد")],
  } satisfies Record<TransferKind, string[]>)[kind];
  const [amountTitle, amountHint] = isTravel
    ? [text("How much is the booking?", "قیمت رزرو چقدر است؟"), text("You see the total in Toman here, with the booking fee included.", "مبلغ تومانی را همراه با کارمزد رزرو همین‌جا می‌بینید.")]
    : refund
      ? [text("Request your refund", "بازپرداخت خود را ثبت کنید"), text("Choose the payment that is coming back and enter its amount. You do not pay anything.", "پرداختی را که برمی‌گردد انتخاب کنید و مبلغ آن را بنویسید. شما مبلغی واریز نمی‌کنید.")]
      : [text("Specify Transfer Amount", "مبلغ انتقال را مشخص کنید"), text("Type in either box and we'll automatically calculate the other.", "با تغییر مبلغ در هر یک از کادرها، کادر دیگر به‌صورت خودکار محاسبه می‌شود.")];
  const labels = [text("Amount", "مبلغ"), stepLabel, text("Review", "بررسی و ثبت")];
  const headings = [amountTitle, stepTitle, text("Review your transfer.", "جزئیات را بررسی کنید.")];
  const hints = [amountHint, stepHint, refund ? text("Check the details and submit your request.", "اطلاعات را بررسی کنید و درخواست را بفرستید.") : text("Choose your service and submit for review.", "سرویس را انتخاب کنید و درخواست را برای بررسی بفرستید.")];
  const formLabel = "mb-2 block text-sm font-medium text-[#182027]";
  const selectStyle = "[&>button]:min-h-12 [&>button]:rounded-2xl [&>button]:border-[#e9ecf0] [&>button]:bg-white [&>button]:text-[#182027]";
  const selectedRecipient = recipients.find(recipient => recipient.id === selectedRecipientId);

  function amountField(currency: "aud" | "toman") {
    const aud = currency === "aud";
    const sending = aud ? txType === "sell_aud" : txType === "buy_aud";
    const label = refund ? (aud ? text("Amount the institution returns", "مبلغی که مؤسسه برمی‌گرداند") : text("Estimated payout", "برآورد مبلغ دریافتی"))
      : isTravel && aud ? text("Booking price", "قیمت رزرو") : sending ? text("You Send", "مبلغ ارسالی (شما می‌پردازید)") : aud
      ? text("Recipient Gets (in AUD)", "گیرنده دریافت می‌کند (به دلار استرالیا)")
      : text("Recipient Gets (in Tomans)", "گیرنده دریافت می‌کند (به تومان)");
    const id = `request-amount-${currency}`;
    // A booking or refund starts from its AUD amount, so the Toman side is a result and not a second box to fill in.
    const calculated = !aud && (isTravel || refund);
    const displayValue = aud ? localiseAmountDraft(amountStr,locale) : isRateOffline ? "" : localiseAmountDraft(equivalentStr,locale);
    const unit = <bdi className={transfer.currency} lang={aud ? "en" : locale} dir={aud || !fa ? "ltr" : "rtl"}>{aud ? "AUD" : text("Toman", "تومان")}</bdi>;
    if (calculated) return <div key={currency} className={cn(transfer.amountField, transfer.amountResult)}>
      <span id={`${id}-label`} className={transfer.amountLabel}>{label}</span>
      <span className={transfer.amountControl} dir="ltr"><output id={id} htmlFor="request-amount-aud" aria-labelledby={`${id}-label`} className={transfer.amountInput} data-number-locale={locale} data-private-value
        style={{ "--amount-characters": Math.max(displayValue.length, 6) } as React.CSSProperties}>{displayValue || (fa ? "۰" : "0")}</output>{unit}</span>
    </div>;
    return <label key={currency} className={transfer.amountField} htmlFor={id}>
      <span id={`${id}-label`} className={transfer.amountLabel}>{label}</span>
      <span className={transfer.amountControl} dir="ltr">
        <input ref={aud ? amountInputRef : undefined} id={id} type="text" inputMode={aud ? "decimal" : "numeric"}
          pattern={aud ? "[0-9۰-۹٠-٩.,٫،٬]*" : undefined} data-amount-input data-number-locale={locale}
          value={displayValue} style={{ "--amount-characters": Math.max(displayValue.length, 6) } as React.CSSProperties}
          onChange={aud ? handleInput : handleEquivalentInput} onFocus={aud ? keepAmountCaretAtEnd : undefined} onClick={aud ? keepAmountCaretAtEnd : undefined}
          dir="ltr" className={transfer.amountInput} placeholder={fa ? "۰" : "0"} disabled={isRateOffline || isSubmitting}
          aria-labelledby={`${id}-label`} aria-describedby={amountIssueText ? "transfer-amount-hint transfer-route-limit" : "transfer-amount-hint"} aria-invalid={step === 0 && (!!stepError || !!amountIssueText)}/>
        {unit}
      </span>
    </label>;
  }

  if (!isApproved) return <DashboardIdentityCard profile={profile} motionEnabled={motionEnabled} />;

  if (!marketActive || isRateOffline) return <DashboardCard className="mx-auto max-w-2xl p-6 sm:p-10">
    <div className="mb-5 text-[#626a76]">{!marketActive ? <PauseCircle size={26}/> : <ServerCrash size={26}/>}</div>
    <DashboardPageHeader title={!marketActive ? t.hub.marketPaused : t.hub.rateOfflineTitle} description={!marketActive ? pauseMessage || t.hub.marketPausedDefault : t.hub.rateOfflineText}/>
  </DashboardCard>;

  // Both routes closed (or online requests off): say so before any form is shown.
  const closedNotice = routesClosed && !submitted ? routeNotice(routePolicy, locale) : null;
  if (closedNotice) return <DashboardCard className="mx-auto max-w-2xl p-6 sm:p-10">
    <div className="mb-5 text-[#c2410c]"><PauseCircle size={26}/></div>
    <DashboardPageHeader title={closedNotice.title} description={closedNotice.body}/>
  </DashboardCard>;

  return (
    <div className="min-w-0 space-y-6" dir={fa ? "rtl" : "ltr"}>
      <DashboardPageHeader title={text("New Transfer", "انتقال جدید")} description={submitted ? text("Follow your transfer from your dashboard.", "مراحل انتقال را از داشبورد دنبال کنید.") : text("To get started, select your transfer route and enter the amount.", "برای شروع، مسیر انتقال و مبلغ مورد نظر خود را وارد کنید.")} />
      <div className={cn("grid min-w-0 gap-6", !submitted && "items-start lg:grid-cols-[minmax(0,1fr)_minmax(250px,.42fr)]")}>
        <DashboardMagicCard tone="violet" motionEnabled={motionEnabled} contentClassName={cn(transfer.form,"p-0 sm:p-0")} data-transfer-form>
          {!submitted && <>
            <header className={transfer.header}>
              <div className={transfer.headerCopy}><div className={transfer.draftStatus}><StatusBadge>{text("Draft", "پیش‌نویس")}</StatusBadge></div>
            <h2 ref={stepHeading} tabIndex={-1} className="m-0! text-lg! font-semibold leading-7! text-[#302346]! outline-none">{headings[step]}</h2><p id="transfer-amount-hint" className="mb-0 mt-2 text-sm leading-7 text-[#6a6279]">{hints[step]}</p>
              </div><span className={transfer.headerScene}><DashboardLottieScene name={step === 1 ? "recipient-selection" : step === 2 ? "activity-history" : "mobile-payment"} size={112} className={transfer.headerAnimation} motionEnabled={motionEnabled}/></span>
            </header>
            <div className="border-y border-[#e4ddef] bg-[#faf8ff]/80 px-4 py-5 sm:px-7 sm:py-6">
            <Stepper currentStep={step + 1} onStepChange={(next: number) => { if (!isSubmitting && next <= step + 1) goToStep(next - 1); }} showNavigation={false} showContent={false} motionEnabled={motionEnabled} dir={fa ? "rtl" : "ltr"} stepListLabel={text("New transfer steps", "مراحل ثبت انتقال")}
              className={cn(flow.stepper,"transfer-form-steps aspect-auto! min-h-0! p-0!")} stepCircleContainerClassName="max-w-none! border-0! bg-transparent! rounded-none! shadow-none!" stepContainerClassName="m-0! border-0! p-0!"
              renderStepIndicator={({ step: index, currentStep, onStepClick }: { step: number; currentStep: number; onStepClick: (step: number) => void }) => <li className={flow.stepItem}><button type="button" disabled={isSubmitting || index > currentStep} onClick={() => onStepClick(index)} aria-current={index === currentStep ? "step" : undefined} className={cn(flow.stepButton,"focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7667bd]")}><span className={cn("grid size-9 shrink-0 place-items-center rounded-full border border-[#ded8e9] bg-white text-sm", index === currentStep && "border-2")} style={index <= currentStep ? { backgroundColor: formStepColors[index-1].soft, borderColor: formStepColors[index-1].accent, color: formStepColors[index-1].ink } : undefined}>{index < currentStep ? <Check size={16} aria-hidden="true"/> : dashboardNumber(index,locale)}</span><span className={flow.stepLabel} style={index <= currentStep ? { color: formStepColors[index-1].ink } : undefined}>{labels[index - 1]}</span></button></li>}>
              {labels.map(label => <Step key={label}>{label}</Step>)}
            </Stepper>
            </div>
          </>}
          <div className="px-5 py-6 sm:px-7 sm:py-7">
          {!submitted && <>
            <DashboardReveal key={`panel-${step}`} motionEnabled={motionEnabled} className="space-y-6">
              {step === 0 && <>
                <TransferKindPicker value={kind} locale={locale} disabled={isSubmitting} closed={(Object.keys(KIND_ROUTE) as TransferKind[]).filter(item => { const route = KIND_ROUTE[item]; return !!route && routePolicy?.[route].active === false; })} onChange={chooseKind}/>
                {kind === "account" && <div role="group" aria-label={t.hub.txType} className={cn(transfer.routeGrid, routePolicy && transfer.routeGridDetailed)}>{(["sell_aud", "buy_aud"] as const).map(direction => {
                  const state = routePolicy?.[direction];
                  const closed = state ? !state.active : false;
                  return <button key={direction} type="button" disabled={isSubmitting} aria-disabled={closed || undefined} aria-pressed={txType === direction} data-route-closed={closed || undefined} onClick={() => { if (!closed) setTxType(direction); }} className={transfer.routeButton}>
                    <span className={transfer.routeName}>{transferRouteName(direction, locale)}</span>
                    {state && <span className={transfer.routeMeta}><RoutePill active={state.active} locale={locale} />{state.active && <span className={transfer.routeLimit}>{routeLimitText(state, locale)}</span>}</span>}
                  </button>;
                })}</div>}
                {refund && <RefundFields payments={refundPayments} selectedId={refundPaymentId} institution={refundFrom} reference={refundReference} locale={locale} disabled={isSubmitting}
                  error={showRefundError && !refundFrom.trim() ? (refundPayments?.length && refundPaymentId !== OTHER_PAYMENT ? text("Choose the payment that is coming back.", "پرداختی را که برمی‌گردد انتخاب کنید.") : text("Enter the institution that is returning the money.", "نام مؤسسه‌ای را که مبلغ را برمی‌گرداند وارد کنید.")) : undefined}
                  onSelect={chooseRefundPayment} onInstitutionChange={setRefundFrom} onReferenceChange={setRefundReference}/>}
                {routePolicy && !routesClosed && <RouteNoticeBanner locale={locale} policy={routePolicy} />}
                <div className={transfer.amountGrid}>{(txType === "sell_aud" || isTravel ? ["aud", "toman"] as const : ["toman", "aud"] as const).map(amountField)}</div>
                {currentRoute?.active && <p id="transfer-route-limit" className={cn("m-0 text-xs leading-relaxed", amountIssueText ? "font-medium text-rose-700" : "text-[#626a76]")} role={amountIssueText ? "alert" : undefined}>{amountIssueText || text(`Limit for this route: ${routeLimitText(currentRoute, locale).replace(/^Up/, "up")}.`, `سقف این مسیر: ${routeLimitText(currentRoute, locale)}.`)}</p>}
                {(appliedFee > 0 || serviceKind) && <div className="space-y-1 text-xs leading-relaxed text-[#626a76]">
                  {appliedFee > 0 && <p className={cn("m-0", serviceKind && "font-semibold text-[#302346]")}>{txType === "buy_aud" ? t.hub.feeAddedBuy.replace("{{fee}}", formatNumberUI(appliedFee, locale)) : t.hub.feeDeductedSell.replace("{{fee}}", formatNumberUI(appliedFee, locale))}</p>}
                  {serviceKind && <p className="m-0">{serviceFeeNote(serviceKind, locale, financeConfig)}{refund && <> {REFUND_ESTIMATE_NOTE[fa ? 1 : 0]}</>}</p>}
                </div>}
                {!refund && <FeeChangeNotice locale={locale} />}
              </>}
              {step === 1 && <>
                {!isEduPayment && <TransferRecipientPicker key={recipientDirection} recipients={filteredRecipients} direction={recipientDirection} selectedId={selectedRecipientId} locale={locale} status={recipientStatus} disabled={isSubmitting} onSelect={handleRecipientChange} onAdd={() => handleRecipientChange(NEW_RECIPIENT_VALUE)} onAddSelf={() => handleRecipientChange(SELF_DESTINATION_RECIPIENT_VALUE)} onRetry={() => { setRecipientStatus("loading"); setRecipientAttempt(value => value + 1); }}/>}
                {isEduPayment && <InstitutionPaymentFields travel={isTravel} institutionId={institutionId} companyName={institutionName} username={paymentUsername} password={paymentPassword} onCompanyNameChange={setInstitutionName} onUsernameChange={setPaymentUsername} onPasswordChange={setPaymentPassword} paymentLink={paymentLink} locale={locale} disabled={isSubmitting} errors={showEducationErrors ? educationErrors : undefined} onInstitutionChange={id => { const institution = paymentInstitution(id); if (!institution && id !== "other") return; setInstitutionId(id); setInstitutionName(institution?.companyName || ""); setPaymentUsername(""); setPaymentPassword(""); setPaymentLink(""); setStepError(""); setShowEducationErrors(false); }} onPaymentLinkChange={setPaymentLink}/>}
              </>}
              {step === 2 && <>
                <div className="flex items-center justify-between gap-4 rounded-2xl bg-[#f7f8fa] p-4"><div className="min-w-0"><span className="text-xs text-[#626a76]">{kind === "account" ? t.hub.recipient : stepLabel}</span><p className="mb-0 mt-1 break-words text-sm font-semibold text-[#182027]" data-private-value>{isEduPayment ? institutionName : selectedRecipient?.label || text("Selected account", "حساب انتخاب‌شده")}</p></div><DashboardButton tone="quiet" disabled={isSubmitting} onClick={() => goToStep(1)}>{text("Edit", "ویرایش")}</DashboardButton></div>
                {!refund && <div className="space-y-5"><div><label className={formLabel}>{t.hub.sourceOfFunds}</label><SelectBox value={sourceOfFunds} onChange={setSourceOfFunds} placeholder={text("Select source of funds", "انتخاب منبع وجه")} disabled={isSubmitting} dir={fa ? "rtl" : "ltr"} className={selectStyle} labeledOptions={sourceOptions.map(([value,en,fa]) => ({value,label:locale === "fa" ? fa : en}))}/></div><div><label className={formLabel}>{t.hub.reasonForTransfer}</label><SelectBox value={reasonForTransfer} onChange={setReasonForTransfer} placeholder={text("Select transfer purpose", "انتخاب دلیل انتقال")} disabled={isSubmitting} dir={fa ? "rtl" : "ltr"} className={selectStyle} labeledOptions={purposeOptions.map(([value,fa]) => ({value,label:locale === "fa" ? fa : value}))}/></div></div>}
                {!refund && <details className="rounded-2xl border border-[#e9ecf0] p-4"><summary className="cursor-pointer text-sm font-medium text-[#182027]">{text("Have a promo code?", "آیا کد تخفیف دارید؟")}</summary><div className="mt-4 flex gap-2"><input id="request-promo-code" aria-label={t.hub.promoCode} className={dashboardInputClass} value={promoInput} onChange={event => {setPromoInput(event.target.value.toUpperCase()); resetPromo();}} dir="ltr" disabled={isSubmitting}/><DashboardButton tone="secondary" asChild><button className="promoApplyBtn" type="button" onClick={handleApplyPromo} disabled={promoValidating || isSubmitting || !promoInput.trim() || rawAmount <= 0}>{promoValidating ? text("Checking…", "در حال بررسی…") : t.hub.promoApply}</button></DashboardButton></div>{promoMsg && <p role="status" className={cn("mb-0 mt-3 text-xs", promoMsg.type === "success" ? "text-emerald-700" : "text-rose-700")}>{promoMsg.text}</p>}</details>}
                <p className="m-0 text-xs leading-relaxed text-[#626a76]">{refund ? text("You do not need to pay anything. Once the institution's money reaches Zarman, we will pay your recipient.", "شما نیازی به واریز ندارید. پس از آن‌که وجه مؤسسه به زرمان برسد، مبلغ را به حساب گیرنده واریز می‌کنیم.") : text("Once your request is approved, please transfer the funds to Zarman's bank account. Account details will be available in your dashboard.", "پس از بررسی و تأیید درخواست شما، لطفاً مبلغ را به حساب بانکی زرمان انتقال دهید. اطلاعات حساب در داشبورد شما قابل مشاهده خواهد بود.")}</p>
              </>}
            </DashboardReveal>
          </>}
          {step === 2 && <div className="mt-6"><OnlineRequestSubmit key="request-submit" paymentAccount={isEduPayment && (paymentUsername.trim() || paymentPassword) ? { username: paymentUsername, password: paymentPassword } : undefined} input={{ rawAmount, amountCurrency: quoteSource === "irt" ? "IRT" : "AUD", amountValue: quoteSource === "irt" ? getRawNumber(equivalentStr) : rawAmount, txType, sourceOfFunds: refund ? REFUND_SOURCE_OF_FUNDS : sourceOfFunds, reasonForTransfer: refund ? REFUND_REASON : reasonForTransfer, serviceKind, refundFrom: refund ? refundFrom : undefined, refundReference: refund ? refundReference : undefined, recipientId: isEduPayment ? INSTITUTION_RECIPIENT : selectedRecipientId, promoCode: appliedPromoCode, paymentLink: isEduPayment ? normalizedPaymentLink || null : null, institutionId: isTravel ? TRAVEL_INSTITUTION_ID : isEduPayment ? institutionId : undefined, institutionName: isEduPayment ? institutionName : undefined, locale }} disabled={!isApproved || !profile || rawAmount <= 0 || isRateOffline || !marketActive} validationMessage={!refund && (!sourceOfFunds || !reasonForTransfer) || !hasValidRecipient ? t.hub.allFieldsRequired : isEduPayment ? educationValidationMessage : null} onQuoteChange={setAuthoritativeQuote} onBusyChange={setIsSubmitting} onSubmitted={() => { setPaymentUsername(""); setPaymentPassword(""); setSubmitted(true); }}/></div>}
          {!submitted && stepError && <p role="alert" className="mt-5 text-sm text-rose-700">{stepError}</p>}
          </div>
          {!submitted && <div className="wizardFooter flex flex-col items-stretch justify-between gap-3 border-t border-[#e4ddef] bg-white/40 px-5 py-5 sm:flex-row sm:items-center sm:px-7">{step > 0 ? <DashboardButton tone="secondary" asChild><button type="button" className="wizardBack order-last sm:order-none" disabled={isSubmitting} onClick={() => goToStep(step - 1)}>{text("Back", "بازگشت")}</button></DashboardButton> : <span className="text-xs text-[#626a76]">{text("Step 1 of 3", "مرحله ۱ از ۳")}</span>}{step < 2 && <DashboardButton asChild><button type="button" className="wizardNext" disabled={isSubmitting || (step === 1 && !hasValidRecipient)} onClick={nextStep}>{step === 0 ? nextLabel : refund ? text("Review request", "بررسی درخواست") : text("Review transfer", "بررسی انتقال")}</button></DashboardButton>}</div>}
        </DashboardMagicCard>
        {!submitted && <DashboardMagicCard tone="sky" motionEnabled={motionEnabled} data-transfer-summary className="h-fit lg:sticky lg:top-28" contentClassName="p-5 sm:p-6"><header className={transfer.summaryHeading}><h2 className="m-0! text-lg! font-semibold leading-7! text-[#302346]!">{text("Transfer Summary", "خلاصه تراکنش")}</h2><DashboardLottieScene name="transfer-setup" size={96} className={transfer.summaryScene} motionEnabled={motionEnabled}/></header><p className="mb-0 mt-3 text-xs leading-6 text-[#626a76]" role="status">{refund ? REFUND_ESTIMATE_NOTE[fa ? 1 : 0] : authoritativeQuote ? text("Final quote — these amounts are held until the quote expires.", "پیش‌فاکتور نهایی — مبالغ تا پایان اعتبار این پیش‌فاکتور ثابت هستند.") : text("Estimate. Review the final quote before submitting. Your selected currency amount stays fixed.", "برآورد اولیه؛ پیش‌فاکتور نهایی را پیش از ثبت بررسی کنید. مبلغ واردشده در ارز انتخابی شما ثابت می‌ماند.")}</p><div className="my-6 space-y-5"><div><span className="text-xs text-[#626a76]">{fundingLabel(serviceKind, locale === "fa" ? "fa" : "en", text("You send", "شما ارسال می‌کنید"))}</span><p className="mb-0 mt-2 break-words text-[clamp(1.3rem,2.2vw,1.65rem)] font-medium tracking-normal text-[#182027]" data-private-value><bdi dir="ltr" data-number-locale={locale}>{formatNumberUI(authoritativeQuote?.funding_total ?? (txType === "buy_aud" ? (quoteSource === "irt" ? getRawNumber(equivalentStr) : resultNumber) : rawAmount), locale, txType === "buy_aud") || "—"}</bdi> <bdi className={transfer.currency} lang={txType === "buy_aud" ? locale : "en"} dir={txType === "buy_aud" && fa ? "rtl" : "ltr"}>{txType === "buy_aud" ? text("Toman", "تومان") : "AUD"}</bdi></p></div><div><span className="text-xs text-[#626a76]">{isTravel ? text("Booking price", "قیمت رزرو") : payoutLabel(serviceKind, fa ? "fa" : "en", text("Recipient gets", "گیرنده دریافت می‌کند"))}</span><p className="mb-0 mt-2 break-words text-[clamp(1.3rem,2.2vw,1.65rem)] font-medium tracking-normal text-[#182027]" data-private-value><bdi dir="ltr" data-number-locale={locale}>{formatNumberUI(authoritativeQuote?.recipient_amount ?? (txType === "buy_aud" ? rawAmount : (quoteSource === "irt" ? getRawNumber(equivalentStr) : resultNumber)), locale, txType === "sell_aud") || "—"}</bdi> <bdi className={transfer.currency} lang={txType === "buy_aud" ? "en" : locale} dir={txType === "sell_aud" && fa ? "rtl" : "ltr"}>{txType === "buy_aud" ? "AUD" : text("Toman", "تومان")}</bdi></p></div></div><dl className="m-0 space-y-4 border-t border-[#e9ecf0] pt-5 text-xs"><RequestExchangeRates rates={summaryRates} locale={locale} rowClassName={transfer.rateRow} labelClassName="text-[#626a76]" valueClassName={transfer.rateValue}/><div className="flex justify-between gap-3"><dt className="text-[#626a76]">{feeLabel(serviceKind, locale === "fa" ? "fa" : "en", t.hub.fixedFee)}</dt><dd className="m-0 font-medium"><bdi dir="ltr" data-number-locale={locale}>{formatNumberUI(summaryFee,locale) || dashboardNumber(0,locale)} <span lang="en" className={transfer.currency}>AUD</span></bdi></dd></div>{summaryFee > 0 && txType === "sell_aud" && <div className="flex justify-between gap-3"><dt className="text-[#626a76]">{text("Net Transfer Amount", "مبلغ قابل تبدیل")}</dt><dd className="m-0"><bdi dir="ltr" data-number-locale={locale}>{formatNumberUI(authoritativeQuote ? summaryRawAud - summaryFee : settlementAud,locale)} <span lang="en" className={transfer.currency}>AUD</span></bdi></dd></div>}</dl>{(authoritativeQuote ? summaryLoyalty > 0 : loyaltyBonus > 0) && <p className="mb-0 mt-5 rounded-xl bg-[#f1efff] p-3 text-xs leading-relaxed text-[#5147cc]">{rawAmount > 0 ? t.hub.loyaltyThisTx.replace("{{amount}}",formatNumberUI(summaryLoyalty,locale,true)) : t.hub.loyaltyPerDollar.replace("{{amount}}",formatNumberUI(loyaltyBonus,locale,true))}</p>}{summaryPromo !== null && summaryPromo > 0 && <p className="mt-4 text-xs text-emerald-700">{t.hub.promoSavings} {formatNumberUI(summaryPromo,locale,true)} {text("Toman", "تومان")}</p>}{!refund && <p className="mb-0 mt-5 text-[11px] leading-relaxed text-[#626a76]">{authoritativeQuote?.priority_fee_aud ? text("Express processing fee is included in these final amounts.", "هزینه پردازش اکسپرس در این مبالغ نهایی لحاظ شده است.") : text("Service fees are included in the final quote. A Toman budget includes any express processing fee.", "کارمزدها در پیش‌فاکتور نهایی لحاظ می‌شوند؛ بودجهٔ تومانی شامل هزینه پردازش اکسپرس هم هست.")}</p>}</DashboardMagicCard>}
      </div>
      {showRecipientModal && <RecipientModal direction={recipientDirection} lockDirection motionEnabled={motionEnabled} mode={recipientModalMode} profile={profile} locale={locale} onClose={() => setShowRecipientModal(false)} onCreated={handleRecipientCreated}/>}
    </div>
  );
}

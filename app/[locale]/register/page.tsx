"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, ChevronLeft, Eye, EyeOff, IdCard, Mail } from "lucide-react";
import AuthShell from "@/components/auth/AuthShell";
import AuthButton from "@/components/auth/AuthButton";
import AutoHeight from "@/components/auth/AutoHeight";
import CodeBoxes from "@/components/auth/CodeBoxes";
import SuccessSeal from "@/components/auth/SuccessSeal";
import { GoogleIcon, rememberLoginMethod, useGoogleSignIn } from "@/components/auth/google";
import { supabase } from "@/lib/supabase";
import { trackSiteEvent } from "@/lib/analytics/track";
import { dashboardReturnPath } from "@/lib/requests/navigation";
import { PASSWORD_RULES, passwordProblem } from "@/components/auth/password";
import { cleanPastedText, latinDigits } from "@/lib/pasted-text";
import styles from "@/components/auth/AuthForm.module.css";

type View = "choose" | "details" | "verify" | "success";
const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

const COUNTRY_CODES = [
  { code: "+61", label: "Australia (+61)" },
  { code: "+98", label: "Iran (+98)" },
  { code: "+44", label: "United Kingdom (+44)" },
  { code: "+1", label: "United States / Canada (+1)" },
  { code: "+971", label: "United Arab Emirates (+971)" },
];

/**
 * The mobile number as digits only, Persian digits included. A number pasted with its country
 * code ("+98 912 …" or "0098 912 …") moves that code to the Code box instead of doubling it.
 */
function splitMobile(value: string, phoneCode: string): { phoneCode: string; mobile: string } {
  const typed = latinDigits(cleanPastedText(value)).trim();
  const digits = typed.replace(/\D/g, "");
  if (/^(\+|00)/.test(typed)) {
    const international = typed.startsWith("00") ? digits.slice(2) : digits;
    const country = [...COUNTRY_CODES].sort((a, b) => b.code.length - a.code.length).find((c) => international.startsWith(c.code.slice(1)));
    if (country) return { phoneCode: country.code, mobile: international.slice(country.code.length - 1) };
  }
  return { phoneCode, mobile: digits };
}

type Form = {
  firstName: string; middleName: string; lastName: string;
  email: string; phoneCode: string; mobile: string;
  password: string; confirmPassword: string;
  privacyAccepted: boolean; termsAccepted: boolean;
};
type Errors = Partial<Record<keyof Form | "policies" | "general", string>>;

export default function RegisterPage() {
  return <Suspense><RegisterContent /></Suspense>;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function RegisterContent() {
  const router = useRouter();
  const { locale } = useParams<{ locale: string }>();
  const searchParams = useSearchParams();
  const returnPath = dashboardReturnPath(searchParams.get("next"), locale);

  const [view, setView] = useState<View>("choose");
  const [form, setForm] = useState<Form>({
    firstName: "", middleName: "", lastName: "",
    email: "", phoneCode: "+61", mobile: "",
    password: "", confirmPassword: "",
    privacyAccepted: false, termsAccepted: false,
  });
  const [errors, setErrors] = useState<Errors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const google = useGoogleSignIn(locale, returnPath, (message) => setErrors(message ? { general: message } : {}));
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  useEffect(() => () => { if (redirectTimer.current) window.clearTimeout(redirectTimer.current); }, []);

  const email = form.email.trim();

  const go = (next: View) => {
    setView(next);
    setErrors({});
  };

  const shake = () => {
    setShaking(true);
    window.setTimeout(() => setShaking(false), 460);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const key = name as keyof Form;
    if (key === "mobile") setForm((prev) => ({ ...prev, ...splitMobile(value, prev.phoneCode) }));
    else setForm((prev) => ({ ...prev, [key]: type === "checkbox" ? (e.target as HTMLInputElement).checked : value }));
    setErrors((prev) => {
      if (!prev[key] && !(type === "checkbox" && prev.policies) && !prev.general) return prev;
      const rest = { ...prev };
      delete rest[key];
      delete rest.general;
      if (type === "checkbox") delete rest.policies;
      return rest;
    });
  };

  const validate = (): Errors => {
    const found: Errors = {};
    if (!form.firstName.trim()) found.firstName = "Enter your first name.";
    if (!form.lastName.trim()) found.lastName = "Enter your last name.";
    if (!/^\S+@\S+\.\S+$/.test(email)) found.email = "Enter a valid email address.";
    if (!form.mobile) found.mobile = "Enter your mobile number.";
    else if (form.mobile.length < 8 || form.mobile.length > 15) found.mobile = "Enter a valid mobile number (8 to 15 digits).";
    const problem = passwordProblem(form.password);
    if (problem) found.password = problem;
    if (!form.confirmPassword) found.confirmPassword = "Enter your password again.";
    else if (form.password !== form.confirmPassword) found.confirmPassword = "The passwords don't match.";
    if (!form.privacyAccepted || !form.termsAccepted) found.policies = "Please accept the privacy policy and terms to continue.";
    return found;
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validate();
    if (Object.keys(found).length > 0) {
      setErrors(found);
      shake();
      return;
    }

    setLoading(true);
    setErrors({});
    const fullPhoneNumber = `${form.phoneCode}${form.mobile}`;

    try {
      const { data: checkData, error: checkError } = await supabase.rpc("check_user_exists", { p_email: email, p_phone: fullPhoneNumber });
      if (checkError) {
        setErrors({ general: "We couldn't check your details right now. Please try again." });
        shake();
        return;
      }
      if (checkData?.email_exists || checkData?.phone_exists) {
        const taken: Errors = {};
        if (checkData?.email_exists) taken.email = "This email is already registered. Log in instead.";
        if (checkData?.phone_exists) taken.mobile = "This mobile number is already registered.";
        setErrors(taken);
        shake();
        return;
      }

      const { error } = await supabase.auth.signUp({
        email,
        password: form.password,
        options: {
          data: {
            first_name: form.firstName.trim(),
            middle_name: form.middleName.trim(),
            last_name: form.lastName.trim(),
            mobile_number: fullPhoneNumber,
          },
        },
      });
      if (error) {
        setErrors({ general: error.message });
        shake();
        return;
      }

      setCode("");
      setCodeError(false);
      setResendIn(RESEND_SECONDS);
      setView("verify");
    } catch (err) {
      console.error(err);
      setErrors({ general: "Something went wrong. Please try again." });
      shake();
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (value: string) => {
    if (value.length !== CODE_LENGTH || loading) return;
    setLoading(true);
    setCodeError(false);
    setErrors({});
    const { error } = await supabase.auth.verifyOtp({ email, token: value, type: "signup" });
    if (error) {
      setLoading(false);
      setCodeError(true);
      return;
    }
    rememberLoginMethod("email");
    trackSiteEvent("Signup", { method: "email" });
    setLoading(false);
    setView("success");
    router.prefetch(returnPath);
    redirectTimer.current = window.setTimeout(() => router.push(returnPath), prefersReducedMotion() ? 400 : 1700);
  };

  const resend = async () => {
    if (resendIn > 0) return;
    setErrors({});
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) {
      setErrors({ general: "We couldn't send a new code. Please wait a minute and try again." });
      return;
    }
    setCode("");
    setCodeError(false);
    setResendIn(RESEND_SECONDS);
  };

  const fieldError = (key: keyof Form) => errors[key] && <p id={`${key}-error`} className={styles.fieldError}>{errors[key]}</p>;
  const invalid = (key: keyof Form) => (errors[key] ? styles.invalid : "");
  const described = (key: keyof Form) => (errors[key] ? { "aria-invalid": true, "aria-describedby": `${key}-error` } : {});

  return (
    <AuthShell locale={locale} title="Let’s get" accent="started." quiet={view === "success"} legal={view === "choose"}>
      <AutoHeight className={shaking ? styles.shake : undefined}>
        <div key={view} className={styles.view}>
          {view === "choose" && (
            <>
              <div className={styles.head}>
                <h2 className={styles.title}>Create your account</h2>
                <p className={styles.sub}>Choose how you&apos;d like to sign up.</p>
              </div>
              {errors.general && <p className={styles.error} role="alert">{errors.general}</p>}
              <div className={styles.stack}>
                <AuthButton icon={<GoogleIcon />} onClick={google.start} busy={google.busy}>Sign up with Google</AuthButton>
                <AuthButton icon={<Mail />} tone="dark" onClick={() => go("details")} disabled={google.busy}>Sign up with email</AuthButton>
              </div>
              <p className={styles.switch}>
                Already have an account? <Link href={`/${locale}/login?next=${encodeURIComponent(returnPath)}`}>Log in</Link>
              </p>
            </>
          )}

          {view === "details" && (
            <form onSubmit={handleRegister} className={styles.form} noValidate>
              <button type="button" className={styles.back} onClick={() => go("choose")}>
                <ChevronLeft size={16} strokeWidth={2.4} aria-hidden="true" />
                All options
              </button>
              <div className={styles.head}>
                <h2 className={styles.title}>Sign up with email</h2>
              </div>
              <p className={styles.note}>
                <IdCard size={18} strokeWidth={2} aria-hidden="true" />
                <span>Please enter your details in English, exactly as they appear on your ID document.</span>
              </p>
              {errors.general && <p className={styles.error} role="alert">{errors.general}</p>}

              <div className={styles.pair}>
                <div className={styles.field}>
                  <div className={`${styles.float} ${invalid("firstName")}`}>
                    <input id="firstName" name="firstName" autoComplete="given-name" placeholder=" " value={form.firstName} onChange={handleChange} autoFocus {...described("firstName")} />
                    <label htmlFor="firstName">First name</label>
                  </div>
                  {fieldError("firstName")}
                </div>
                <div className={styles.field}>
                  <div className={styles.float}>
                    <input id="middleName" name="middleName" autoComplete="additional-name" placeholder=" " aria-describedby="middleName-optional" value={form.middleName} onChange={handleChange} />
                    <label htmlFor="middleName">Middle name</label>
                    <span id="middleName-optional" className={styles.optional}>Optional</span>
                  </div>
                </div>
              </div>

              <div className={styles.field}>
                <div className={`${styles.float} ${invalid("lastName")}`}>
                  <input id="lastName" name="lastName" autoComplete="family-name" placeholder=" " value={form.lastName} onChange={handleChange} {...described("lastName")} />
                  <label htmlFor="lastName">Last name</label>
                </div>
                {fieldError("lastName")}
              </div>

              <div className={styles.field}>
                <div className={`${styles.float} ${invalid("email")}`}>
                  <input id="email" name="email" type="email" autoComplete="email" placeholder=" " value={form.email} onChange={handleChange} {...described("email")} />
                  <label htmlFor="email">Email</label>
                </div>
                {fieldError("email")}
              </div>

              <div className={styles.field}>
                <div className={styles.phone}>
                  <div className={`${styles.float} ${styles.selectField}`}>
                    <select id="phoneCode" name="phoneCode" autoComplete="tel-country-code" value={form.phoneCode} onChange={handleChange}>
                      {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                    </select>
                    <label htmlFor="phoneCode" className={styles.pinned}>Code</label>
                    <span className={styles.selectValue} aria-hidden="true">{form.phoneCode}</span>
                    <ChevronDown size={16} className={styles.chevron} aria-hidden="true" />
                  </div>
                  <div className={`${styles.float} ${invalid("mobile")}`}>
                    <input id="mobile" name="mobile" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder=" " value={form.mobile} onChange={handleChange} {...described("mobile")} />
                    <label htmlFor="mobile">Mobile number</label>
                  </div>
                </div>
                {fieldError("mobile")}
              </div>

              <div className={styles.field}>
                <div className={`${styles.float} ${styles.withAction} ${invalid("password")}`}>
                  <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" placeholder=" " value={form.password} onChange={handleChange} {...described("password")} />
                  <label htmlFor="password">Password</label>
                  <button type="button" className={styles.eye} onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {fieldError("password")}
                <ul className={styles.rules} aria-label="Password rules">
                  {PASSWORD_RULES.map((rule) => {
                    const met = rule.met(form.password);
                    return (
                      <li key={rule.label} className={met ? styles.met : undefined}>
                        <span aria-hidden="true"><Check size={10} strokeWidth={3.5} /></span>
                        {rule.label}<span className="sr-only">{met ? " (done)" : ""}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className={styles.field}>
                <div className={`${styles.float} ${styles.withAction} ${invalid("confirmPassword")}`}>
                  <input id="confirmPassword" name="confirmPassword" type={showConfirm ? "text" : "password"} autoComplete="new-password" placeholder=" " value={form.confirmPassword} onChange={handleChange} {...described("confirmPassword")} />
                  <label htmlFor="confirmPassword">Confirm password</label>
                  <button type="button" className={styles.eye} onClick={() => setShowConfirm((v) => !v)} aria-label={showConfirm ? "Hide password" : "Show password"}>
                    {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {fieldError("confirmPassword")}
              </div>

              <div className={styles.field}>
                <div className={`${styles.checks} ${errors.policies ? styles.checksInvalid : ""}`}>
                  <label className={styles.check}>
                    <input type="checkbox" name="privacyAccepted" checked={form.privacyAccepted} onChange={handleChange} />
                    <span className={styles.checkBox} aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                    <span>I have read and agree to the <Link href={`/${locale}/legal/privacy-policy`} target="_blank">Privacy Policy</Link>.</span>
                  </label>
                  <label className={styles.check}>
                    <input type="checkbox" name="termsAccepted" checked={form.termsAccepted} onChange={handleChange} />
                    <span className={styles.checkBox} aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                    <span>I agree to the <Link href={`/${locale}/legal/terms`} target="_blank">Terms &amp; Conditions</Link>.</span>
                  </label>
                </div>
                {errors.policies && <p className={styles.fieldError} role="alert">{errors.policies}</p>}
              </div>

              <AuthButton type="submit" tone="dark" busy={loading}>Create account</AuthButton>
            </form>
          )}

          {view === "verify" && (
            <div className={styles.form}>
              <div className={styles.head}>
                <h2 className={styles.title}>Check your email</h2>
                <p className={styles.sub}>Enter the code we sent to <strong>{email}</strong> to activate your account.</p>
              </div>
              <div className={styles.code}>
                <CodeBoxes value={code} onChange={(v) => { setCode(v); if (codeError) setCodeError(false); }} onComplete={verifyCode} error={codeError} busy={loading} disabled={loading} />
                <p className={`${styles.codeNote} ${codeError ? styles.codeNoteError : ""}`} role={codeError ? "alert" : undefined}>
                  {loading ? "Checking the code…" : codeError ? "That code didn't work. Check it, or send a new one." : "The code is valid for a few minutes."}
                </p>
              </div>
              {errors.general && <p className={styles.error} role="alert">{errors.general}</p>}
              <div className={styles.resend}>
                {resendIn > 0
                  ? <span>Send a new code in <b>{resendIn}s</b></span>
                  : <button type="button" className={styles.link} onClick={resend} disabled={loading}>Send a new code</button>}
              </div>
            </div>
          )}

          {view === "success" && <SuccessSeal title="Your account is ready" sub="Taking you to your dashboard…" />}
        </div>
      </AutoHeight>
    </AuthShell>
  );
}

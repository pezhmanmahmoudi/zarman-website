"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Save, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { getRequestSettings, saveRequestSettings } from "@/app/actions/request.actions";
import { getPendingBankChange, resolveBankChange } from "@/app/actions/bank-change.actions";
import { AdminDialog } from "@/components/admin/ui/AdminDialog";
import { changedProtectedKeys, type PendingBankChangeView } from "@/lib/admin-security/bank-protected";
import type { FundingBankDetails, RequestRouteSettings, RequestSettings, SettingsRecord, TransferRoute } from "@/lib/requests/types";
import { normalizeRequestRoutes, TRANSFER_ROUTES, transferRouteName } from "@/lib/requests/validation";
import styles from "@/styles/requests/Requests.module.css";
import ui from "@/styles/requests/RequestSettings.module.css";

const sections = [
  ["routes", "Routes & limits"], ["service", "Service & pricing"], ["bank-details", "Bank details"],
  ["notifications", "Notifications"], ["timing", "Hours & timing"], ["terms", "Terms"],
] as const;
type Section = typeof sections[number][0];
type NumberKey = "priority_fee_aud" | "priority_capacity" | "standard_minutes" | "priority_minutes" | "quote_minutes" | "funding_minutes" | "australian_clearance_minutes" | "max_amount_aud" | "opening_hour" | "closing_hour";

export function RequestSettingsForm({ defaultExpanded = false }: { defaultExpanded?: boolean }) {
  const [record, setRecord] = useState<SettingsRecord | null>(null);
  const [holidays, setHolidays] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [active, setActive] = useState<Section>("routes");
  const [language, setLanguage] = useState<"en" | "fa">("en");
  const panel = useRef<HTMLDetailsElement>(null);
  // Bank details are protected: edits are queued for approval, never applied directly.
  const [saved, setSaved] = useState<RequestSettings | null>(null);
  const [pending, setPending] = useState<PendingBankChangeView | null>(null);
  const [dialog, setDialog] = useState<null | "save" | "apply">(null);
  const [password, setPassword] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    let alive = true;
    if (defaultExpanded && panel.current) panel.current.open = true;
    getRequestSettings().then(result => {
      if (!alive) return;
      if (result.error) setError(result.error);
      else if (result.data) {
        setRecord(result.data);
        setSaved(result.data.settings);
        setHolidays(result.data.settings.holidays.join("\n"));
      }
    }).catch(() => { if (alive) setError("Could not load settings."); })
      .finally(() => { if (alive) setLoading(false); });
    getPendingBankChange().then(result => { if (alive && result.data !== undefined) setPending(result.data); }).catch(() => undefined);
    const followHash = () => {
      const name = window.location.hash.replace("#request-", "") as Section;
      if (sections.some(([key]) => key === name)) {
        setActive(name);
        if (panel.current) panel.current.open = true;
      }
    };
    followHash(); window.addEventListener("hashchange", followHash);
    return () => { alive = false; window.removeEventListener("hashchange", followHash); };
  }, [defaultExpanded]);

  function set<K extends keyof RequestSettings>(key: K, value: RequestSettings[K]) {
    setRecord(current => current ? { ...current, settings: { ...current.settings, [key]: value } } : null);
    setDirty(true); setMessage("");
  }
  function route(name: TransferRoute, patch: Partial<RequestRouteSettings>) {
    const routes = normalizeRequestRoutes(record!.settings.routes, record!.settings.max_amount_aud);
    set("routes", { ...routes, [name]: { ...routes[name], ...patch } });
  }
  function bank(currency: "aud" | "irt", key: keyof FundingBankDetails, value: string) {
    const name = currency === "aud" ? "payment_details_aud" : "payment_details_irt";
    set(name, { ...(record?.settings[name] || {}), [key]: value });
  }
  const bankChanged = Boolean(record && saved && changedProtectedKeys(saved, record.settings).length);
  function closeDialog() { if (saving || resolving) return; setDialog(null); setPassword(""); setDialogError(""); }
  async function refreshPending() {
    const result = await getPendingBankChange();
    if (result.data !== undefined) setPending(result.data);
  }
  async function save(stepUpPassword?: string): Promise<boolean> {
    if (!record || saving) return false;
    setSaving(true); setError(""); setMessage("");
    try {
      const result = await saveRequestSettings({ expectedVersion: record.version, stepUpPassword, settings: {
        ...record.settings,
        holidays: holidays.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean),
      } });
      if (result.error) {
        if (stepUpPassword) setDialogError(result.error); else setError(result.error);
        if (/BSB|account|IBAN|bank|Toman/i.test(result.error)) setActive("bank-details");
        return false;
      }
      if (result.data) {
        // The server returns what is LIVE: queued bank edits revert in the form and appear as a pending change.
        setRecord(result.data); setSaved(result.data.settings);
        setHolidays(result.data.settings.holidays.join("\n")); setDirty(false);
        setMessage(stepUpPassword ? "Settings saved. Bank detail changes were sent for approval; every admin has been alerted." : "Settings saved.");
        if (stepUpPassword) { await refreshPending(); setActive("bank-details"); }
      }
      return true;
    } catch { setError("Could not save. Please retry."); return false; }
    finally { setSaving(false); }
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || saving) return;
    if (bankChanged) { setDialog("save"); setDialogError(""); return; }
    await save();
  }
  async function confirmDialog(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || saving || resolving) return;
    setDialogError("");
    if (dialog === "save") {
      if (await save(password)) { setDialog(null); setPassword(""); }
      return;
    }
    if (!pending) return;
    setResolving(true);
    try {
      const result = await resolveBankChange({ id: pending.id, decision: "apply", password });
      if (result.error) { setDialogError(result.error); return; }
      const fresh = await getRequestSettings();
      if (fresh.data) { setRecord(fresh.data); setSaved(fresh.data.settings); setHolidays(fresh.data.settings.holidays.join("\n")); setDirty(false); }
      await refreshPending();
      setMessage("Bank details approved and now live. Every admin has been alerted.");
      setDialog(null); setPassword("");
    } catch { setDialogError("Could not apply the change. Please retry."); }
    finally { setResolving(false); }
  }
  async function cancelPending() {
    if (!pending || resolving) return;
    if (!window.confirm("Cancel this bank details change? The current details stay live.")) return;
    setResolving(true); setError("");
    try {
      const result = await resolveBankChange({ id: pending.id, decision: "cancel" });
      if (result.error) setError(result.error); else setMessage("The pending bank details change was cancelled.");
      await refreshPending();
    } catch { setError("Could not cancel the change. Please retry."); }
    finally { setResolving(false); }
  }
  const sydney = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });
  const settings = record?.settings;
  const routes = settings ? normalizeRequestRoutes(settings.routes, settings.max_amount_aud) : null;
  function number(key: NumberKey, label: string, min: number, max: number, step = 1) {
    return <label className={styles.field}>{label}<input type="number" min={min} max={max} step={step}
      value={Number.isNaN(settings![key]) ? "" : settings![key]} onChange={event => set(key, event.target.valueAsNumber)} /></label>;
  }
  function hours(key: Extract<NumberKey, `${string}_minutes`>, label: string, minMinutes: number, maxMinutes: number) {
    return <label className={styles.field}>{label}<input name={key} type="number" inputMode="decimal" min={minMinutes / 60} max={maxMinutes / 60} step="any"
      value={Number.isNaN(settings![key]) ? "" : Number((settings![key] / 60).toFixed(2))}
      onChange={event => set(key, Math.round(event.target.valueAsNumber * 60))} /></label>;
  }
  function bankField(currency: "aud" | "irt", key: keyof FundingBankDetails, label: string, placeholder = "", numeric = false) {
    const details = settings?.[currency === "aud" ? "payment_details_aud" : "payment_details_irt"] || {};
    return <label className={styles.field}>{label}<input type="text" inputMode={numeric ? "numeric" : undefined}
      dir={numeric || key === "iban" ? "ltr" : undefined} maxLength={200} autoComplete="off"
      value={details[key] || ""} placeholder={placeholder} onChange={event => bank(currency, key, event.target.value)} /></label>;
  }
  const fa = language === "fa";
  return <details ref={panel} className={styles.card + " " + styles.settings}>
    <summary className={styles.settingsSummary}>
      <SlidersHorizontal size={20} aria-hidden="true" />
      <span className={styles.settingsSummaryText}><strong>Service settings</strong></span>
      {settings && <span className={styles.badge + (settings.enabled ? " " + styles.success : "")}>{settings.enabled ? "Open" : "Paused"}</span>}
      {settings && routes && TRANSFER_ROUTES.map(name => <span key={name} className={styles.badge + (settings.enabled && routes[name].enabled ? " " + styles.success : "")}>
        {transferRouteName(name, "en")}: {settings.enabled && routes[name].enabled ? "on" : "off"}</span>)}
      <ChevronDown className={styles.settingsChevron} size={18} aria-hidden="true" />
    </summary>
    {loading && <p className={ui.feedback} role="status">Loading settings…</p>}
    {!settings && error && <p className={styles.error} role="alert">{error}</p>}
    {settings && <form onSubmit={submit} noValidate>
      <div className={styles.settingsSaveBar}>
        <div className={styles.settingsSaveRow}>
          <div className={styles.settingsSaveState}><strong>{saving ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}</strong><span>Applies to new requests.</span></div>
          <button className={styles.button} type="submit" disabled={saving || !dirty}><Save size={16} />{saving ? "Saving…" : "Save settings"}</button>
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {message && <p className={styles.notice} role="status">{message}</p>}
      </div>
      <nav className={ui.categories} aria-label="Service settings sections">
        {sections.map(([key, label]) => <button type="button" key={key} aria-pressed={active === key} aria-controls={"request-" + key} onClick={() => setActive(key)}>{label}</button>)}
      </nav>
      <fieldset disabled={saving} className={styles.settingsFields}>
        <section id="request-routes" className={ui.section} hidden={active !== "routes"} aria-label="Routes and limits">
          <p className={ui.hint}>Customers see each route&apos;s status and limits on the home page, the rates page, the calculator and the first step of the transfer form, before they fill anything in. Turning a route off stops new quotes on it at once; requests already submitted carry on. Limits are per transfer, in AUD (the amount sent to Iran, or received in Australia). A minimum of 0 means none.</p>
          {!settings.enabled && <p className={ui.routeWarning} role="status">Accept requests is off (Service &amp; pricing), so both routes show as paused to customers.</p>}
          <div className={ui.routeGrid}>
            {TRANSFER_ROUTES.map(name => {
              const item = routes![name];
              const open = settings.enabled && item.enabled;
              return <div key={name} className={ui.routeCard} data-open={open}>
                <div className={ui.routeHead}>
                  <h3>{transferRouteName(name, "en")}</h3>
                  <span className={styles.badge + (open ? " " + styles.success : "")}>{open ? "Open" : "Paused"}</span>
                </div>
                <p className={ui.routeDesc}>{name === "sell_aud" ? "Customer pays AUD; recipient gets Toman." : "Customer pays Toman; recipient gets AUD."}</p>
                <label className={styles.settingsToggle}><span><strong>Take new transfers on this route</strong><small>Off shows “Paused for now” to customers and blocks new quotes.</small></span>
                  <input type="checkbox" checked={item.enabled} onChange={event => route(name, { enabled: event.target.checked })} /></label>
                <div className={styles.fields}>
                  <label className={styles.field}>Minimum per transfer · AUD<input type="number" min={0} max={1000000} step={0.01} inputMode="decimal"
                    value={Number.isNaN(item.min_aud) ? "" : item.min_aud} onChange={event => route(name, { min_aud: event.target.value === "" ? 0 : event.target.valueAsNumber })} /></label>
                  <label className={styles.field}>Maximum per transfer · AUD<input type="number" min={1} max={1000000} step={0.01} inputMode="decimal"
                    value={Number.isNaN(item.max_aud) ? "" : item.max_aud} onChange={event => route(name, { max_aud: event.target.valueAsNumber })} /></label>
                </div>
              </div>;
            })}
          </div>
        </section>
        <section id="request-service" className={ui.section} hidden={active !== "service"} aria-label="Service and pricing">
          <div className={styles.fields}>
            <label className={styles.settingsToggle}><strong>Accept requests</strong><input type="checkbox" checked={settings.enabled} onChange={event => set("enabled", event.target.checked)} /></label>
            <label className={styles.settingsToggle}><strong>Offer Priority</strong><input type="checkbox" checked={settings.priority_enabled} onChange={event => set("priority_enabled", event.target.checked)} /></label>
            {number("priority_fee_aud", "Priority fee · AUD", 0, 1000, .01)}
            {number("priority_capacity", "Priority capacity", 0, 100)}
          </div>
        </section>
        <section id="request-bank-details" className={ui.section} hidden={active !== "bank-details"} aria-label="Bank details">
          {pending && <div className={ui.pending} role="status">
            <strong><ShieldAlert size={16} aria-hidden="true" /> Bank details change waiting for approval</strong>
            <p>Requested by {pending.requestedByEmail} on {sydney(pending.requestedAt)} (Sydney). Customers still see the current details.{" "}
              {pending.canApplyNow ? "You can approve it now." : `You requested this, so you can confirm it after ${sydney(pending.effectiveAfter)}. Another admin can approve it now.`}</p>
            <dl>{pending.changes.map(change => <div key={change.label}><dt>{change.label}</dt>
              <dd><span className={ui.before}>{change.before.join(" · ")}</span><span aria-hidden="true"> → </span><span className={ui.after}>{change.after.join(" · ")}</span></dd></div>)}</dl>
            <div className={ui.pendingActions}>
              <button type="button" className={styles.button} disabled={!pending.canApplyNow || resolving} onClick={() => { setDialog("apply"); setDialogError(""); }}>Approve &amp; apply</button>
              <button type="button" className={ui.secondaryButton} disabled={resolving} onClick={cancelPending}>Cancel change</button>
            </div>
          </div>}
          <p className={ui.hint}>Bank details and payment notes are protected: changes ask for your password, wait for another admin&apos;s approval (or 24 hours), and alert every admin by email and Telegram.</p>
          <div className={ui.bankGrid}>
            <div className={ui.bank}><h3>AUD account</h3><div className={styles.fields}>
              {bankField("aud", "account_name", "Account name")}{bankField("aud", "bank_name", "Bank")}
              {bankField("aud", "bsb", "BSB", "123-456", true)}{bankField("aud", "account_number", "Account number", "", true)}
            </div></div>
            <div className={ui.bank}><h3>Toman account</h3><div className={styles.fields}>
              {bankField("irt", "account_name", "Account name")}{bankField("irt", "bank_name", "Bank")}
              {bankField("irt", "account_number", "Account number", "", true)}{bankField("irt", "iban", "IBAN", "IR…")}
              {bankField("irt", "card_number", "Card number", "", true)}
            </div></div>
          </div>
          <div className={ui.language} aria-label="Instructions language">
            <span>Customer notes</span><button type="button" aria-pressed={!fa} onClick={() => setLanguage("en")}>English</button><button type="button" aria-pressed={fa} onClick={() => setLanguage("fa")}>فارسی</button>
          </div>
          <div className={styles.fields}>
            <label className={styles.field}>AUD notes · {fa ? "فارسی" : "English"}<textarea rows={3} dir={fa ? "rtl" : "ltr"} lang={language} maxLength={4000}
              value={settings[fa ? "payment_instructions_aud_fa" : "payment_instructions_aud"] || ""} onChange={event => set(fa ? "payment_instructions_aud_fa" : "payment_instructions_aud", event.target.value)} /></label>
            <label className={styles.field}>Toman notes · {fa ? "فارسی" : "English"}<textarea rows={3} dir={fa ? "rtl" : "ltr"} lang={language} maxLength={4000}
              value={settings[fa ? "payment_instructions_irt_fa" : "payment_instructions_irt"] || ""} onChange={event => set(fa ? "payment_instructions_irt_fa" : "payment_instructions_irt", event.target.value)} /></label>
          </div>
        </section>
        <section id="request-notifications" className={ui.section} hidden={active !== "notifications"} aria-label="Customer email notifications">
          <p className={ui.hint}>Select “Send email to customer” when approving a request or sending a customer message. Check delivery progress in Activity &amp; email history.</p>
        </section>
        <section id="request-timing" className={`${ui.section} ${ui.timingSection}`} hidden={active !== "timing"} aria-label="Hours and timing">
          <p className={ui.hint}>Handling starts after cleared funds and checks. The bank allowance is a review deadline, not a required wait. Calendar: Sydney.</p>
          <div className={ui.timingGrid}>
            {hours("standard_minutes", "Standard · business hours", 1, 10080)}{hours("priority_minutes", "Priority · business hours", 1, 10080)}
            {hours("quote_minutes", "Quote validity · hours", 1, 60)}{hours("funding_minutes", "Payment window · hours", 1, 10080)}
            {hours("australian_clearance_minutes", "AU bank review allowance · hours", 1440, 10080)}
          </div>
          <div className={styles.fields}>
            {number("opening_hour", "Opening hour", 0, 23)}{number("closing_hour", "Closing hour", 1, 24)}
          </div>
          <div className={styles.settingsDays}>{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => <label key={day}><input type="checkbox" checked={settings.business_days.includes(index)} onChange={event => set("business_days", event.target.checked ? [...settings.business_days, index].sort() : settings.business_days.filter(value => value !== index))} />{day}</label>)}</div>
          <div className={styles.fields}>
            <label className={styles.field}>Holidays · YYYY-MM-DD<textarea rows={3} value={holidays} onChange={event => { setHolidays(event.target.value); setDirty(true); setMessage(""); }} /></label>
            <label className={styles.field}>Iran bank notice · English<textarea rows={3} maxLength={2000} value={settings.iran_banking_notice} onChange={event => set("iran_banking_notice", event.target.value)} /></label>
            <label className={styles.field}>Iran bank notice · فارسی<textarea rows={3} maxLength={2000} dir="rtl" lang="fa" value={settings.iran_banking_notice_fa || ""} onChange={event => set("iran_banking_notice_fa", event.target.value)} /></label>
          </div>
        </section>
        <section id="request-terms" className={ui.section} hidden={active !== "terms"} aria-label="Priority terms">
          <div className={styles.fields}>
            <label className={styles.field}>Priority terms · English<textarea rows={5} maxLength={4000} value={settings.priority_terms} onChange={event => set("priority_terms", event.target.value)} /></label>
            <label className={styles.field}>Priority terms · فارسی<textarea rows={5} maxLength={4000} dir="rtl" lang="fa" value={settings.priority_terms_fa} onChange={event => set("priority_terms_fa", event.target.value)} /></label>
          </div>
        </section>
      </fieldset>
    </form>}
    <AdminDialog open={dialog !== null} onClose={closeDialog} aria-label="Confirm your password" dismissible={!saving && !resolving}>
      <form className={ui.stepUp} onSubmit={confirmDialog}>
        <h3><ShieldAlert size={18} aria-hidden="true" /> Confirm it&apos;s you</h3>
        <p>{dialog === "apply"
          ? "These bank details will be shown to customers immediately."
          : "Bank detail changes are not applied instantly. They wait for another admin to approve (or for 24 hours), and every admin is alerted by email and Telegram."}</p>
        <label className={styles.field}>Your password
          <input type="password" autoComplete="current-password" data-autofocus required maxLength={256} value={password} onChange={event => { setPassword(event.target.value); setDialogError(""); }} />
        </label>
        {dialogError && <p className={styles.error} role="alert">{dialogError}</p>}
        <div className={ui.pendingActions}>
          <button type="button" className={ui.secondaryButton} onClick={closeDialog} disabled={saving || resolving}>Cancel</button>
          <button type="submit" className={styles.button} disabled={!password || saving || resolving}>{saving || resolving ? "Working…" : dialog === "apply" ? "Apply changes" : "Submit for approval"}</button>
        </div>
      </form>
    </AdminDialog>
  </details>;
}

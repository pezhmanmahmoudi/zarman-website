"use client";

import React, { useEffect, useMemo, useState} from "react";
import { useAdminTransition as useTransition } from "@/components/admin/ui/useAdminTransition";
import { MapPin, Plus, Pencil, Save, X, Trash2, RotateCcw } from "lucide-react";
import cardStyles from "@/styles/admin/AdminCards.module.css";
import tableStyles from "@/styles/admin/AdminTable.module.css";
import formStyles from "@/styles/admin/AdminForms.module.css";
import { archiveAssistedRecipientForUser, createAssistedRecipientForUser, getRecipientUsageForUser, updateAssistedRecipientForUser } from "@/app/actions/admin.actions";
import { SelectBox } from "@/components/ui/SelectBox/SelectBox";
import { recipientDisplayNames } from "@/lib/recipients/display-name";
import { RecipientComplianceButtons } from "@/components/admin/RecipientComplianceButtons";
import { RecipientScreening } from "@/components/admin/compliance/RecipientScreening";
import { fetchRecipientsCompliance } from "@/lib/compliance/client";
import type { RecipientCompliance } from "@/lib/compliance/request-compliance";

interface Recipient {
  id: string;
  direction: string;
  label?: string | null;
  bank_type?: string | null;
  // AUD fields
  bank_name?: string | null;
  bank_city?: string | null;
  bsb?: string | null;
  account_number?: string | null;
  account_name?: string | null;
  residential_address?: string | null;
  residential_city?: string | null;
  residential_state?: string | null;
  residential_postcode?: string | null;
  residential_country?: string | null;
  recipient_email?: string | null;
  recipient_phone?: string | null;
  // IRT fields
  full_name?: string | null;
  card_number?: string | null;
  shaba_number?: string | null;
  irt_account_number?: string | null;
  irt_address?: string | null;
  irt_city?: string | null;
  irt_state?: string | null;
  irt_postcode?: string | null;
  irt_country?: string | null;
  irt_phone?: string | null;
  created_at?: string | null;
  archived_at?: string | null;
  updated_at?: string | null;
}

interface UserRecipientsPanelProps {
  userId?: string;
  recipients: Recipient[];
  onRecipientCreated?: () => void;
}

function Field({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className={cardStyles.kycDetailRow}>
      <dt className={cardStyles.kycDetailRowLabel}>{label}</dt>
      <dd
        className={[
          cardStyles.kycDetailRowValue,
          !value ? cardStyles.kycDetailRowValueDim : "",
          mono ? cardStyles.kycDetailRowValueMono : "",
        ].filter(Boolean).join(" ")}
        dir={mono ? "ltr" : undefined}
      >
        {value || "—"}
      </dd>
    </div>
  );
}

// Collapses stray/duplicated comma punctuation left behind by earlier saves.
function cleanAddressPunctuation(input: string): string {
  return String(input ?? "")
    .replace(/\s+/g, " ")
    .replace(/(,\s*){2,}/g, ", ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/^,\s*|\s*,\s*$/g, "")
    .trim();
}

// Recovers the street-only portion of an address that was previously saved with
// city/state/postcode/country appended to it (a legacy bug), by iteratively
// stripping any of those known trailing values off the end of the string.
function deriveStreetOnly(
  rawAddress: string | null | undefined,
  city?: string | null,
  state?: string | null,
  postcode?: string | null,
  country?: string | null,
): string {
  const address = cleanAddressPunctuation(String(rawAddress ?? ""));
  if (!address) return "";

  const knownParts = [city, state, postcode, country]
    .map((p) => cleanAddressPunctuation(String(p ?? "")))
    .filter(Boolean);
  if (knownParts.length === 0) return address;

  let working = address;
  let changed = true;
  while (changed) {
    changed = false;
    for (const part of knownParts) {
      if (working.toLowerCase().endsWith(part.toLowerCase())) {
        working = working.slice(0, working.length - part.length).replace(/[\s,]+$/, "").trim();
        changed = true;
      }
    }
  }
  return working || address;
}

function splitLegacyAddress(raw: string): {
  street: string;
  city: string;
  state: string;
  postcode: string;
  country: string;
} {
  const normalized = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return { street: "", city: "", state: "", postcode: "", country: "" };

  const countryMatch = normalized.match(/\b(australia|iran|islamic republic of iran)\b/i);
  const country = countryMatch?.[1] ?? "";
  const postcodeMatch = normalized.match(/\b(\d{4})\b(?!.*\b\d{4}\b)/);
  const postcode = postcodeMatch?.[1] ?? "";
  const stateMatch = normalized.match(/\b(NSW|VIC|QLD|SA|WA|TAS|ACT|NT)\b/i);
  const state = stateMatch?.[1]?.toUpperCase() ?? "";

  let working = normalized;
  if (country) working = working.replace(new RegExp(`\\b${country}\\b`, "i"), "").trim();
  if (postcode) working = working.replace(new RegExp(`\\b${postcode}\\b`), "").trim();
  if (state) working = working.replace(new RegExp(`\\b${state}\\b`, "i"), "").trim();
  working = working.replace(/\s*,\s*/g, ", ").replace(/^,|,$/g, "").trim();

  let city = "";
  let street = "";
  if (working.includes(",")) {
    const parts = working.split(",").map((p) => p.trim()).filter(Boolean);
    city = parts.length > 0 ? parts[parts.length - 1] : "";
    street = parts.length > 1 ? parts.slice(0, -1).join(", ") : "";
  } else {
    const words = working.split(" ").filter(Boolean);
    if (words.length >= 3) {
      city = words.slice(-2).join(" ");
      street = words.slice(0, -2).join(" ");
    } else {
      street = working;
    }
  }

  return { street: street.trim(), city: city.trim(), state, postcode, country };
}

export function UserRecipientsPanel({ userId, recipients, onRecipientCreated }: UserRecipientsPanelProps) {
  const [isPending, startTransition] = useTransition();
  const [screening, setScreening] = useState<Record<string, RecipientCompliance>>({});
  const [usage, setUsage] = useState<Record<string, { transactions: number; requests: number }> | null>(null);
  const [screeningLoading, setScreeningLoading] = useState(true);
  const recipientKey = recipients.map(recipient => recipient.id).join(",");
  const displayNames = useMemo(() => recipientDisplayNames(recipients), [recipients]);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getRecipientUsageForUser(userId).then(result => { if (!cancelled && result.data) setUsage(result.data); }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId, recipientKey]);
  const applyScreening = (list: RecipientCompliance[]) => setScreening(Object.fromEntries(list.map(item => [item.recipientId, item])));
  const refreshScreening = async () => {
    if (!userId) return;
    const result = await fetchRecipientsCompliance(userId, true);
    if (result.data) applyScreening(result.data);
  };
  // Internal DFAT + PEP screens run automatically for this customer's recipients (free).
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    fetchRecipientsCompliance(userId, true, controller.signal)
      .then(result => { if (!controller.signal.aborted && result.data) applyScreening(result.data); })
      .catch(() => { /* Aborted on navigation; recipients then show as not screened. */ })
      .finally(() => { if (!controller.signal.aborted) setScreeningLoading(false); });
    return () => controller.abort();
  }, [userId, recipientKey]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecipientId, setEditingRecipientId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [form, setForm] = useState({
    direction: "aud",
    label: "",
    bank_name: "",
    bank_city: "",
    bsb: "",
    account_number: "",
    account_name: "",
    residential_address: "",
    residential_city: "",
    residential_state: "",
    residential_postcode: "",
    residential_country: "",
    recipient_email: "",
    recipient_phone: "",
    bank_type: "other",
    card_number: "",
    shaba_number: "",
    irt_account_number: "",
    full_name: "",
    irt_address: "",
    irt_city: "",
    irt_state: "",
    irt_postcode: "",
    irt_country: "",
    irt_phone: "",
  });
  const [editForm, setEditForm] = useState({
    direction: "aud",
    bank_name: "",
    bank_city: "",
    bsb: "",
    account_number: "",
    account_name: "",
    residential_address: "",
    residential_city: "",
    residential_state: "",
    residential_postcode: "",
    residential_country: "",
    recipient_email: "",
    recipient_phone: "",
    bank_type: "other",
    card_number: "",
    shaba_number: "",
    irt_account_number: "",
    full_name: "",
    irt_address: "",
    irt_city: "",
    irt_state: "",
    irt_postcode: "",
    irt_country: "",
    irt_phone: "",
  });

  const hasRecipients = !!recipients?.length;
  const isAud = form.direction === "aud";
  const isEditAud = editForm.direction === "aud";
  const setField = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const setEditField = (key: string, value: string) => setEditForm((prev) => ({ ...prev, [key]: value }));
  const nextLabel = useMemo(() => `Recipient ${recipients.length + 1}`, [recipients.length]);
  const autoLabel = useMemo(() => {
    if (isAud) {
      const accountName = form.account_name.trim();
      const bankName = form.bank_name.trim();
      return accountName || bankName ? `${accountName} — ${bankName}`.replace(/^\s*[—-]\s*|\s*[—-]\s*$/g, "") : nextLabel;
    }

    const fullName = form.full_name.trim();
    const bankName = form.bank_name.trim();
    const bankLabel = bankName || "Other";
    return fullName ? `${fullName} — ${bankLabel}` : nextLabel;
  }, [isAud, form.account_name, form.bank_name, form.full_name, nextLabel]);
  const editAutoLabel = useMemo(() => {
    if (isEditAud) {
      const accountName = editForm.account_name.trim();
      const bankName = editForm.bank_name.trim();
      return accountName || bankName ? `${accountName} — ${bankName}`.replace(/^\s*[—-]\s*|\s*[—-]\s*$/g, "") : "Recipient";
    }

    const fullName = editForm.full_name.trim();
    const bankName = editForm.bank_name.trim();
    const bankLabel = bankName || "Other";
    return fullName ? `${fullName} — ${bankLabel}` : "Recipient";
  }, [isEditAud, editForm.account_name, editForm.bank_name, editForm.full_name]);

  const resetForm = () => {
    setForm({
      direction: "aud",
      label: "",
      bank_name: "",
      bank_city: "",
      bsb: "",
      account_number: "",
      account_name: "",
      residential_address: "",
      residential_city: "",
      residential_state: "",
      residential_postcode: "",
      residential_country: "",
      recipient_email: "",
      recipient_phone: "",
      bank_type: "other",
      card_number: "",
      shaba_number: "",
      irt_account_number: "",
      full_name: "",
      irt_address: "",
      irt_city: "",
      irt_state: "",
      irt_postcode: "",
      irt_country: "",
      irt_phone: "",
    });
  };

  const handleCreateRecipient = () => {
    if (!userId) {
      setStatus({ type: "error", text: "User context is missing. Reload profile and try again." });
      return;
    }

    setStatus(null);
    startTransition(async () => {
      const res = await createAssistedRecipientForUser({
        userId,
        direction: form.direction as "aud" | "irt",
        label: autoLabel,
        bank_name: form.bank_name || undefined,
        bank_city: form.bank_city,
        bsb: form.bsb || undefined,
        account_number: form.account_number || undefined,
        account_name: form.account_name || undefined,
        residential_address: form.residential_address || undefined,
        residential_city: form.residential_city || undefined,
        residential_state: form.residential_state || undefined,
        residential_postcode: form.residential_postcode || undefined,
        residential_country: form.residential_country || undefined,
        recipient_email: form.recipient_email || undefined,
        recipient_phone: form.recipient_phone || undefined,
        bank_type: form.bank_type as "bank_melli" | "other",
        card_number: form.card_number || undefined,
        shaba_number: form.shaba_number || undefined,
        irt_account_number: form.irt_account_number || undefined,
        full_name: form.full_name || undefined,
        irt_address: form.irt_address || undefined,
        irt_city: form.irt_city || undefined,
        irt_state: form.irt_state || undefined,
        irt_postcode: form.irt_postcode || undefined,
        irt_country: form.irt_country || undefined,
        irt_phone: form.irt_phone || undefined,
      });

      if ("error" in res && res.error) {
        setStatus({ type: "error", text: res.error });
        return;
      }

      setStatus({ type: "success", text: "Recipient added successfully." });
      resetForm();
      setIsFormOpen(false);
      onRecipientCreated?.();
    });
  };

  const startEdit = (recipient: Recipient) => {
    setStatus(null);
    setEditingRecipientId(recipient.id);
    const parsedResidential = splitLegacyAddress(recipient.residential_address || "");
    const parsedIrt = splitLegacyAddress(recipient.irt_address || "");
    const residentialCity = recipient.residential_city || parsedResidential.city || "";
    const residentialState = recipient.residential_state || parsedResidential.state || "";
    const residentialPostcode = recipient.residential_postcode || parsedResidential.postcode || "";
    const residentialCountry = recipient.residential_country || parsedResidential.country || "";
    const irtCity = recipient.irt_city || parsedIrt.city || "";
    const irtState = recipient.irt_state || parsedIrt.state || "";
    const irtPostcode = recipient.irt_postcode || parsedIrt.postcode || "";
    const irtCountry = recipient.irt_country || parsedIrt.country || "";
    setEditForm({
      direction: recipient.direction === "irt" ? "irt" : "aud",
      bank_name: recipient.bank_name || "",
      bank_city: recipient.bank_city || "",
      bsb: recipient.bsb || "",
      account_number: recipient.account_number || "",
      account_name: recipient.account_name || "",
      // Recover street-only text in case an older save duplicated city/state/country into this field.
      residential_address: deriveStreetOnly(recipient.residential_address, residentialCity, residentialState, residentialPostcode, residentialCountry) || parsedResidential.street || "",
      residential_city: residentialCity,
      residential_state: residentialState,
      residential_postcode: residentialPostcode,
      residential_country: residentialCountry,
      recipient_email: recipient.recipient_email || "",
      recipient_phone: recipient.recipient_phone || "",
      bank_type: recipient.bank_type === "bank_melli" ? "bank_melli" : "other",
      card_number: recipient.card_number || "",
      shaba_number: recipient.shaba_number || "",
      irt_account_number: recipient.irt_account_number || "",
      full_name: recipient.full_name || "",
      irt_address: deriveStreetOnly(recipient.irt_address, irtCity, irtState, irtPostcode, irtCountry) || parsedIrt.street || "",
      irt_city: irtCity,
      irt_state: irtState,
      irt_postcode: irtPostcode,
      irt_country: irtCountry,
      irt_phone: recipient.irt_phone || "",
    });
  };

  const cancelEdit = () => {
    setEditingRecipientId(null);
  };

  const toggleArchive = (recipient: Recipient) => {
    const restore = Boolean(recipient.archived_at);
    const name = recipient.label || recipient.full_name || recipient.account_name || "this recipient";
    if (!restore && !window.confirm(`Remove ${name}? The customer can no longer choose it for new transfers. Past transactions and reports keep its details.`)) return;
    setStatus(null);
    startTransition(async () => {
      const res = await archiveAssistedRecipientForUser({ recipientId: recipient.id, restore });
      if ("error" in res && res.error) {
        setStatus({ type: "error", text: res.error });
        return;
      }
      setStatus({ type: "success", text: restore ? "Recipient restored." : "Recipient removed." });
      onRecipientCreated?.();
    });
  };

  const saveEdit = () => {
    if (!userId || !editingRecipientId) {
      setStatus({ type: "error", text: "User context is missing. Reload profile and try again." });
      return;
    }

    setStatus(null);
    startTransition(async () => {
      const res = await updateAssistedRecipientForUser({
        recipientId: editingRecipientId,
        userId,
        direction: editForm.direction as "aud" | "irt",
        label: editAutoLabel,
        bank_name: editForm.bank_name || undefined,
        bank_city: editForm.bank_city,
        bsb: editForm.bsb || undefined,
        account_number: editForm.account_number || undefined,
        account_name: editForm.account_name || undefined,
        residential_address: editForm.residential_address || undefined,
        residential_city: editForm.residential_city || undefined,
        residential_state: editForm.residential_state || undefined,
        residential_postcode: editForm.residential_postcode || undefined,
        residential_country: editForm.residential_country || undefined,
        recipient_email: editForm.recipient_email || undefined,
        recipient_phone: editForm.recipient_phone || undefined,
        bank_type: editForm.bank_type as "bank_melli" | "other",
        card_number: editForm.card_number || undefined,
        shaba_number: editForm.shaba_number || undefined,
        irt_account_number: editForm.irt_account_number || undefined,
        full_name: editForm.full_name || undefined,
        irt_address: editForm.irt_address || undefined,
        irt_city: editForm.irt_city || undefined,
        irt_state: editForm.irt_state || undefined,
        irt_postcode: editForm.irt_postcode || undefined,
        irt_country: editForm.irt_country || undefined,
        irt_phone: editForm.irt_phone || undefined,
      });

      if ("error" in res && res.error) {
        setStatus({ type: "error", text: res.error });
        return;
      }

      setStatus({ type: "success", text: "Recipient details updated." });
      setEditingRecipientId(null);
      onRecipientCreated?.();
    });
  };

  return (
    <div className={`${cardStyles.panel} ${cardStyles.panelMt}`}>
      <div className={cardStyles.panelHeader}>
        <h2 className={cardStyles.panelTitle}>
          <MapPin size={18} color="var(--text-dim)" />
          Recipient Accounts
        </h2>
        <div className={cardStyles.panelHeaderControls}>
          <span
            className={`${tableStyles.badge} ${tableStyles.badgeArchived}`}
          >
            {recipients.filter(item => !item.archived_at).length} saved
          </span>
          <button
            type="button"
            className={isFormOpen ? formStyles.btnSecondary : formStyles.btnPrimary}
            onClick={() => setIsFormOpen((v) => !v)}
          >
            {isFormOpen ? <X size={14} /> : <Plus size={14} />}
            {isFormOpen ? "Cancel" : "Add Recipient"}
          </button>
        </div>
      </div>

      <div className={`${cardStyles.panelBody} ${cardStyles.panelBodyList}`}>
        {isFormOpen && (
          <div className={cardStyles.formInset}>
            <div className={formStyles.fieldRow}>
              <div className={formStyles.fieldGroup}>
                <label className={formStyles.label}>Recipient in</label>
                <SelectBox
                  className={formStyles.input}
                  labeledOptions={[
                    { value: "aud", label: "Australia" },
                    { value: "irt", label: "Iran" },
                  ]}
                  value={form.direction}
                  onChange={(val) => setField("direction", val)}
                />
              </div>
              <div className={formStyles.fieldGroup}>
                <label className={formStyles.label}>Recipient Label</label>
                <input className={formStyles.input} value={autoLabel} readOnly />
              </div>
              <div className={formStyles.fieldGroup}>
                <label className={formStyles.label}>Full Name</label>
                <input
                  className={formStyles.input}
                  value={isAud ? form.account_name : form.full_name}
                  onChange={(e) => setField(isAud ? "account_name" : "full_name", e.target.value)}
                />
              </div>
              <div className={formStyles.fieldGroup}>
                <label className={formStyles.label}>Bank Name</label>
                <input className={formStyles.input} value={form.bank_name} onChange={(e) => setField("bank_name", e.target.value)} />
              </div>
              <div className={formStyles.fieldGroup}>
                <label className={formStyles.label} htmlFor="recipient-bank-city">Bank Branch City</label>
                <input id="recipient-bank-city" className={formStyles.input} value={form.bank_city} maxLength={120} placeholder={isAud ? "e.g. Sydney" : "e.g. Tehran"} onChange={(e) => setField("bank_city", e.target.value)} />
              </div>

              {isAud ? (
                <>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>BSB</label>
                    <input className={formStyles.input} value={form.bsb} onChange={(e) => setField("bsb", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Acc. Number</label>
                    <input className={formStyles.input} value={form.account_number} onChange={(e) => setField("account_number", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Recipient Email</label>
                    <input className={formStyles.input} value={form.recipient_email} onChange={(e) => setField("recipient_email", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Recipient Phone</label>
                    <input className={formStyles.input} value={form.recipient_phone} onChange={(e) => setField("recipient_phone", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Street Address</label>
                    <input className={formStyles.input} value={form.residential_address} onChange={(e) => setField("residential_address", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>City</label>
                    <input className={formStyles.input} value={form.residential_city} onChange={(e) => setField("residential_city", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>State</label>
                    <input className={formStyles.input} value={form.residential_state} onChange={(e) => setField("residential_state", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Postcode</label>
                    <input className={formStyles.input} value={form.residential_postcode} onChange={(e) => setField("residential_postcode", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Country</label>
                    <input className={formStyles.input} value={form.residential_country} onChange={(e) => setField("residential_country", e.target.value)} />
                  </div>
                </>
              ) : (
                <>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Card Number</label>
                    <input className={formStyles.input} value={form.card_number} onChange={(e) => setField("card_number", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Account Number</label>
                    <input className={formStyles.input} value={form.irt_account_number} onChange={(e) => setField("irt_account_number", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>SHABA (IBAN)</label>
                    <input className={formStyles.input} value={form.shaba_number} onChange={(e) => setField("shaba_number", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Phone</label>
                    <input className={formStyles.input} value={form.irt_phone} onChange={(e) => setField("irt_phone", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Street Address</label>
                    <input className={formStyles.input} value={form.irt_address} onChange={(e) => setField("irt_address", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>City</label>
                    <input className={formStyles.input} value={form.irt_city} onChange={(e) => setField("irt_city", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>State/Province</label>
                    <input className={formStyles.input} value={form.irt_state} onChange={(e) => setField("irt_state", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Postcode</label>
                    <input className={formStyles.input} value={form.irt_postcode} onChange={(e) => setField("irt_postcode", e.target.value)} />
                  </div>
                  <div className={formStyles.fieldGroup}>
                    <label className={formStyles.label}>Country</label>
                    <input className={formStyles.input} value={form.irt_country} onChange={(e) => setField("irt_country", e.target.value)} />
                  </div>
                </>
              )}
            </div>

            <div className={formStyles.formActions}>
              <button type="button" className={formStyles.btnPrimary} onClick={handleCreateRecipient} disabled={isPending}>
                {isPending ? "Saving..." : "Save Recipient"}
              </button>
              {status && (
                <span className={`${formStyles.saveStatus} ${status.type === "success" ? formStyles.saveStatusSuccess : formStyles.saveStatusError}`}>
                  {status.text}
                </span>
              )}
            </div>
          </div>
        )}

        {!hasRecipients && (
          <div className={cardStyles.emptyState}>
            <div className={cardStyles.emptyStateIcon}>
              <MapPin size={20} />
            </div>
            <div className={cardStyles.emptyStateText}>No saved recipients for this user.</div>
          </div>
        )}

        {recipients.map((r, idx) => {
          const isAud = r.direction === "aud";
          const bankLabel = isAud
            ? (r.bank_name || "—")
            : r.bank_type === "bank_melli" ? "Bank Melli (ملی)" : (r.bank_name || "Other Bank");

          return (
            <div
              className={cardStyles.itemCard}
            key={r.id}
            >
              {/* Card header */}
              <div className={cardStyles.itemCardHeader}>
                <div className={cardStyles.itemCardHeaderInfo}>
                  <span
                    className={`${tableStyles.badge} ${isAud ? tableStyles.txBuy : tableStyles.txSell}`}
                  >
                    {isAud ? "AUD" : "IRT"}
                  </span>
                  <span className={cardStyles.itemCardHeaderName}>
                    {displayNames.get(String(r.id)) || `Recipient ${idx + 1}`}
                  </span>
                  {r.archived_at && <span className={`${tableStyles.badge} ${tableStyles.badgeArchived}`}>Removed</span>}
                  {usage && (() => {
                    const used = usage[r.id] ?? { transactions: 0, requests: 0 };
                    const total = used.transactions + used.requests;
                    return <span className={`${tableStyles.badge} ${total ? tableStyles.badgeApproved : tableStyles.badgeArchived}`}
                      title={`${used.transactions} transaction(s), ${used.requests} website request(s)`}>
                      {total ? `Used ${total}×` : "Never used"}
                    </span>;
                  })()}
                </div>
                <span className={cardStyles.itemCardHeaderDate}>
                  Added:{" "}
                  {r.created_at
                    ? new Date(r.created_at).toLocaleDateString("en-AU", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })
                    : "—"}
                </span>
                <div className={cardStyles.itemCardHeaderActions}>
                  {editingRecipientId === r.id ? (
                    <>
                      <button type="button" className={formStyles.btnPrimary} onClick={saveEdit} disabled={isPending}>
                        <Save size={14} />
                        Save
                      </button>
                      <button type="button" className={formStyles.btnSecondary} onClick={cancelEdit} disabled={isPending}>
                        <X size={14} />
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {!r.archived_at && <button type="button" className={formStyles.btnSecondary} onClick={() => startEdit(r)} disabled={isPending}>
                        <Pencil size={14} />
                        Edit
                      </button>}
                      <button type="button" className={r.archived_at ? formStyles.btnSecondary : formStyles.btnDanger} onClick={() => toggleArchive(r)} disabled={isPending}>
                        {r.archived_at ? <RotateCcw size={14} /> : <Trash2 size={14} />}
                        {r.archived_at ? "Restore" : "Remove"}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Card body */}
              <div className={cardStyles.itemCardBody}>
                {editingRecipientId === r.id ? (
                  <div className={formStyles.fieldRow}>
                    <div className={formStyles.fieldGroup}>
                      <label className={formStyles.label}>Recipient In</label>
                      <SelectBox
                        className={formStyles.input}
                        labeledOptions={[
                          { value: "aud", label: "Australia" },
                          { value: "irt", label: "Iran" },
                        ]}
                        value={editForm.direction}
                        onChange={(val) => setEditField("direction", val)}
                      />
                    </div>
                    <div className={formStyles.fieldGroup}>
                      <label className={formStyles.label}>Recipient Label</label>
                      <input className={formStyles.input} value={editAutoLabel} readOnly />
                    </div>
                    <div className={formStyles.fieldGroup}>
                      <label className={formStyles.label}>Full Name</label>
                      <input className={formStyles.input} value={isEditAud ? editForm.account_name : editForm.full_name} onChange={(e) => setEditField(isEditAud ? "account_name" : "full_name", e.target.value)} />
                    </div>
                    <div className={formStyles.fieldGroup}>
                      <label className={formStyles.label}>Bank Name</label>
                      <input className={formStyles.input} value={editForm.bank_name} onChange={(e) => setEditField("bank_name", e.target.value)} />
                    </div>
                    <div className={formStyles.fieldGroup}>
                      <label className={formStyles.label} htmlFor={`recipient-bank-city-${r.id}`}>Bank Branch City</label>
                      <input id={`recipient-bank-city-${r.id}`} className={formStyles.input} value={editForm.bank_city} maxLength={120} placeholder={isEditAud ? "e.g. Sydney" : "e.g. Tehran"} onChange={(e) => setEditField("bank_city", e.target.value)} />
                    </div>

                    {isEditAud ? (
                      <>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>BSB</label>
                          <input className={formStyles.input} value={editForm.bsb} onChange={(e) => setEditField("bsb", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Acc. Number</label>
                          <input className={formStyles.input} value={editForm.account_number} onChange={(e) => setEditField("account_number", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Recipient Email</label>
                          <input className={formStyles.input} value={editForm.recipient_email} onChange={(e) => setEditField("recipient_email", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Recipient Phone</label>
                          <input className={formStyles.input} value={editForm.recipient_phone} onChange={(e) => setEditField("recipient_phone", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Street Address</label>
                          <input className={formStyles.input} value={editForm.residential_address} onChange={(e) => setEditField("residential_address", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>City</label>
                          <input className={formStyles.input} value={editForm.residential_city} onChange={(e) => setEditField("residential_city", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>State</label>
                          <input className={formStyles.input} value={editForm.residential_state} onChange={(e) => setEditField("residential_state", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Postcode</label>
                          <input className={formStyles.input} value={editForm.residential_postcode} onChange={(e) => setEditField("residential_postcode", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Country</label>
                          <input className={formStyles.input} value={editForm.residential_country} onChange={(e) => setEditField("residential_country", e.target.value)} />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Card Number</label>
                          <input className={formStyles.input} value={editForm.card_number} onChange={(e) => setEditField("card_number", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Account Number</label>
                          <input className={formStyles.input} value={editForm.irt_account_number} onChange={(e) => setEditField("irt_account_number", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>SHABA (IBAN)</label>
                          <input className={formStyles.input} value={editForm.shaba_number} onChange={(e) => setEditField("shaba_number", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Phone</label>
                          <input className={formStyles.input} value={editForm.irt_phone} onChange={(e) => setEditField("irt_phone", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Street Address</label>
                          <input className={formStyles.input} value={editForm.irt_address} onChange={(e) => setEditField("irt_address", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>City</label>
                          <input className={formStyles.input} value={editForm.irt_city} onChange={(e) => setEditField("irt_city", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>State/Province</label>
                          <input className={formStyles.input} value={editForm.irt_state} onChange={(e) => setEditField("irt_state", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Postcode</label>
                          <input className={formStyles.input} value={editForm.irt_postcode} onChange={(e) => setEditField("irt_postcode", e.target.value)} />
                        </div>
                        <div className={formStyles.fieldGroup}>
                          <label className={formStyles.label}>Country</label>
                          <input className={formStyles.input} value={editForm.irt_country} onChange={(e) => setEditField("irt_country", e.target.value)} />
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <dl className={cardStyles.kycDetailList}>
                      {isAud ? (
                        <>
                          <Field label="Account Holder Name" value={r.account_name} />
                          <Field label="Bank Name"           value={r.bank_name} />
                          <Field label="Bank Branch City"    value={r.bank_city} />
                          <Field label="BSB"                 value={r.bsb} mono />
                          <Field label="Account Number"      value={r.account_number} mono />
                          <Field label="Phone"               value={r.recipient_phone} />
                          <Field label="Email"               value={r.recipient_email} />
                          <Field label="Street Address"      value={deriveStreetOnly(r.residential_address, r.residential_city, r.residential_state, r.residential_postcode, r.residential_country)} />
                          <Field label="City"                value={r.residential_city} />
                          <Field label="State"               value={r.residential_state} />
                          <Field label="Postcode"            value={r.residential_postcode} />
                          <Field label="Country"             value={r.residential_country} />
                        </>
                      ) : (
                        <>
                          <Field label="Full Name"           value={r.full_name} />
                          <Field label="Bank"                value={bankLabel} />
                          <Field label="Bank Branch City"    value={r.bank_city} />
                          <Field label="Card Number"         value={r.card_number} mono />
                          <Field label="Account Number"      value={r.irt_account_number} mono />
                          <Field label="Shaba (IBAN)"        value={r.shaba_number || null} mono />
                          <Field label="Phone"               value={r.irt_phone} />
                          <Field label="Street Address"      value={deriveStreetOnly(r.irt_address, r.irt_city, r.irt_state, r.irt_postcode, r.irt_country)} />
                          <Field label="City"                value={r.irt_city} />
                          <Field label="State/Province"      value={r.irt_state} />
                          <Field label="Postcode"            value={r.irt_postcode} />
                          <Field label="Country"             value={r.irt_country} />
                        </>
                      )}
                    </dl>
                    {/* Internal sanctions + PEP result; NameScan stays available on demand. */}
                    <div style={{ marginTop: "1rem", paddingTop: "0.75rem", borderTop: "1px dashed var(--border-soft)", display: "grid", gap: "0.5rem" }}>
                      <RecipientScreening result={screening[r.id]} loading={screeningLoading} onChanged={() => void refreshScreening()} />
                      <details>
                        <summary style={{ cursor: "pointer", fontSize: "0.72rem", color: "var(--text-soft)" }}>NameScan</summary>
                        <div style={{ marginTop: "0.4rem" }}><RecipientComplianceButtons recipientId={r.id} /></div>
                      </details>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

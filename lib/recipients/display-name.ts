// Admin display names for a customer's saved recipients. Recipients that share a name
// get a number in the order they were added (#1, #2 …) plus the last 4 digits of their
// account, so two "Salman Rafiei" accounts can be told apart at a glance.

type RecipientLike = {
  id: string | number;
  label?: string | null;
  full_name?: string | null;
  account_name?: string | null;
  created_at?: string | null;
  shaba_number?: string | null;
  account_number?: string | null;
  card_number?: string | null;
  irt_account_number?: string | null;
};

function baseName(recipient: RecipientLike): string {
  return (recipient.label || recipient.full_name || recipient.account_name || "Recipient").trim() || "Recipient";
}

function lastFour(recipient: RecipientLike): string {
  const digits = String(recipient.shaba_number || recipient.account_number || recipient.irt_account_number || recipient.card_number || "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "";
}

export function recipientDisplayNames(recipients: readonly RecipientLike[]): Map<string, string> {
  const groups = new Map<string, RecipientLike[]>();
  for (const recipient of recipients) {
    const key = baseName(recipient).toLowerCase().replace(/\s+/g, " ");
    groups.set(key, [...(groups.get(key) ?? []), recipient]);
  }
  const names = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length === 1) { names.set(String(group[0].id), baseName(group[0])); continue; }
    const ordered = [...group].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
    ordered.forEach((recipient, index) => {
      const tail = lastFour(recipient);
      names.set(String(recipient.id), `${baseName(recipient)} #${index + 1}${tail ? ` · ••${tail}` : ""}`);
    });
  }
  return names;
}

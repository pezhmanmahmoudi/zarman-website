/**
 * A customer's mobile number as the admin reads and copies it. Sign-up saved many numbers with
 * the zero of the local form ("+610412…", "+980912…"), which WhatsApp and a dialler refuse.
 * Known Australian and Iranian mobiles come out in the international form; anything else stays as saved.
 */
export function customerPhone(saved?: string | null): { shown: string; copied: string } | null {
  const text = (saved ?? "").trim();
  if (!text) return null;
  const ascii = text.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660));
  const digits = ascii.replace(/\D/g, "").replace(/^00/, "");
  const australian = digits.match(/^(?:610?|0)(4\d{2})(\d{3})(\d{3})$/), iranian = digits.match(/^(?:980?|0)(9\d{2})(\d{3})(\d{4})$/);
  const parts = australian ? ["+61", ...australian.slice(1)] : iranian ? ["+98", ...iranian.slice(1)] : null;
  return parts ? { shown: parts.join(" "), copied: parts.join("") } : { shown: text, copied: text };
}

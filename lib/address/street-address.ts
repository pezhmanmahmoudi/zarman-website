// Australian street addresses must include a street number (e.g. "12 Smith St" or
// "Unit 6, 28-30 Addison St"). AUSTRAC's IFTI report needs the full street address,
// and a suburb typed into the street field (e.g. "Breakfast Point") is not one.

const AUSTRALIA = /^(australia|au|aus)$/i;

export function isAustraliaCountry(country: string | null | undefined): boolean {
  return AUSTRALIA.test(String(country ?? "").trim());
}

/** Returns an error message when an Australian street address has no street number. */
export function australianStreetAddressError(address: string | null | undefined): string | null {
  const value = String(address ?? "").replace(/[۰-۹٠-٩]/g, "0").trim();
  if (!value) return null;
  if (!/\d/.test(value)) return "Enter the full street address with the street number, e.g. 12 Smith St (not only the suburb).";
  return null;
}

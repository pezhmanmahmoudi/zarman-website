/** Password rules shared by sign-up and password reset. */
export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;

export const PASSWORD_RULES = [
  { label: "8 or more characters", met: (p: string) => p.length >= 8 },
  { label: "Upper and lower case", met: (p: string) => /[a-z]/.test(p) && /[A-Z]/.test(p) },
  { label: "A number", met: (p: string) => /\d/.test(p) },
  { label: "One of @ $ ! % * ? &", met: (p: string) => /[@$!%*?&]/.test(p) },
];

/** The message to show under the password field, or "" when it is fine. */
export function passwordProblem(password: string): string {
  if (PASSWORD_PATTERN.test(password)) return "";
  return PASSWORD_RULES.every((rule) => rule.met(password))
    ? "Use only letters, numbers and @ $ ! % * ? &."
    : "Your password doesn't meet all the rules below.";
}

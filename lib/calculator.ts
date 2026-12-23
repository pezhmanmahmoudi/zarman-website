/**
 * A small calculator for the admin panel: + − × ÷ and percent, exact to eight decimals.
 * The state is the list of numbers and operators as typed; everything else is derived.
 */
export type CalculatorState = { tokens: string[]; finished: boolean };
export type CalculatorKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "000" | "." | "+" | "-" | "*" | "/" | "%" | "=" | "back" | "clear";

export const EMPTY_CALCULATOR: CalculatorState = { tokens: [], finished: false };
const MAX_DIGITS = 15;
const OPERATORS = ["+", "-", "*", "/"];
const SYMBOLS: Record<string, string> = { "+": "+", "-": "−", "*": "×", "/": "÷" };

// A minus sign on its own is the start of a negative number, not an operator: operators sit at odd places.
const isOperator = (token: string | undefined, index: number) => index % 2 === 1 && !!token && OPERATORS.includes(token);
const isNumber = (token?: string) => !!token && /\d/.test(token);
const digitsIn = (token: string) => token.replace(/\D/g, "").length;
const clean = (value: number) => Number(value.toFixed(8));

/** The number without separators, ready to paste into an amount field or a bank app. */
export const plainNumber = (value: number) => clean(value).toFixed(8).replace(/\.?0+$/, "").replace(/^-0$/, "0");

/** Result of what is typed so far, ignoring an unfinished end. Null when there is nothing yet; NaN after dividing by zero. */
export function calculatorValue({ tokens }: CalculatorState): number | null {
  const used = [...tokens];
  while (used.length && !isNumber(used.at(-1))) used.pop();
  if (!used.length) return null;
  let total = 0, term = 0;
  for (let index = 0; index < used.length; index += 2) {
    const operator = index ? used[index - 1] : "+";
    const percent = used[index].endsWith("%");
    const number = Number(used[index].replace("%", ""));
    if (operator === "*") term *= percent ? number / 100 : number;
    else if (operator === "/") term = number === 0 ? NaN : term / (percent ? number / 100 : number);
    else {
      total = clean(total + term);
      // "200 + 10%" adds ten percent of 200, as every pocket calculator does.
      const alone = !["*", "/"].includes(used[index + 1]);
      term = (operator === "-" ? -1 : 1) * (percent ? (index && alone ? total * number : number) / 100 : number);
    }
  }
  const value = clean(total + term);
  return Number.isFinite(value) ? value : NaN;
}

export function pressCalculator(state: CalculatorState, key: CalculatorKey): CalculatorState {
  if (key === "clear") return EMPTY_CALCULATOR;
  if (key === "back" && state.finished) return { ...state, finished: false };
  let tokens = [...state.tokens];
  if (state.finished) {
    // After "=", an operator goes on from the result and a digit starts again.
    const value = calculatorValue(state);
    tokens = (OPERATORS.includes(key) || key === "%" || key === "=") && value !== null && !Number.isNaN(value) ? [plainNumber(value)] : [];
    if (key === "=") return state;
  }
  const at = tokens.length - 1, last = tokens[at];
  const next = (list: string[], finished = false): CalculatorState => ({ tokens: list, finished });
  const typing = last !== undefined && !isOperator(last, at);

  if (key === "back") {
    if (!last) return next(tokens);
    const shorter = typing ? last.slice(0, -1) : "";
    return next(shorter ? [...tokens.slice(0, -1), shorter] : tokens.slice(0, -1));
  }
  if (key === "=") return isNumber(last) || isOperator(last, at) ? next(isOperator(last, at) ? tokens.slice(0, -1) : tokens, true) : next(tokens);
  if (key === "%") return isNumber(last) && typing && !last.endsWith("%") ? next([...tokens.slice(0, -1), `${last}%`]) : next(tokens);
  if (OPERATORS.includes(key)) {
    if (!tokens.length) return next(key === "-" ? ["-"] : []);
    if (isOperator(last, at)) return next(key === "-" && ["*", "/"].includes(last) ? [...tokens, "-"] : [...tokens.slice(0, -1), key]);
    if (!isNumber(last)) return next(tokens.length > 2 ? [...tokens.slice(0, -2), key] : tokens);
    return next([...tokens.slice(0, -1), last.replace(/\.$/, ""), key]);
  }
  // Digits and the decimal point.
  if (!typing) return next([...tokens, key === "." ? "0." : key === "000" ? "0" : key]);
  if (last.endsWith("%") || (key === "." && last.includes("."))) return next(tokens);
  if (key === ".") return next([...tokens.slice(0, -1), `${isNumber(last) ? last : `${last}0`}.`]);
  if (digitsIn(last) + key.length > MAX_DIGITS) return next(tokens);
  const sign = last.startsWith("-") ? "-" : "", digits = last.slice(sign.length) + key;
  return next([...tokens.slice(0, -1), sign + (digits.includes(".") ? digits : digits.replace(/^0+(?=\d)/, ""))]);
}

/** Reads one amount from copied text: "201,480,000 Toman", "۹۸٬۵۲۰٬۰۰۰ تومان" or "A$1,588.14". Null for anything else. */
export function numberFromText(text: string): string | null {
  const ascii = text.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/٫/g, ".").replace(/−/g, "-")
    .replace(/toman|rials?|irt|irr|aud|تومان|ریال|دلار|a?\$/gi, "").replace(/[,٬،\s\u200c-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(ascii) || digitsIn(ascii) > MAX_DIGITS) return null;
  return plainNumber(Number(ascii));
}

/** Puts a pasted amount where the next number goes; it replaces a number that is being typed. */
export function insertNumber(state: CalculatorState, number: string): CalculatorState {
  const { tokens } = state, at = tokens.length - 1;
  if (state.finished || !tokens.length) return { tokens: [number], finished: false };
  return { tokens: isOperator(tokens[at], at) ? [...tokens, number] : [...tokens.slice(0, -1), number], finished: false };
}

/** "1234.50" → "1,234.50", keeping an unfinished decimal part as typed. */
function grouped(token: string) {
  const [, sign, whole, rest] = token.match(/^(-?)(\d*)(.*)$/)!;
  return `${sign ? "−" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${rest}`;
}
export const formatCalculatorNumber = (value: number) => Number.isNaN(value) ? "Cannot divide by zero" : grouped(plainNumber(value));
export const calculatorExpression = ({ tokens }: CalculatorState) => tokens.map((token, index) => isOperator(token, index) ? SYMBOLS[token] : grouped(token)).join(" ");

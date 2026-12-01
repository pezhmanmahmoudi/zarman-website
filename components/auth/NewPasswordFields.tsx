"use client";

import { useState } from "react";
import { Check, Eye, EyeOff } from "lucide-react";
import { PASSWORD_RULES } from "./password";
import styles from "./AuthForm.module.css";

type Props = {
  password: string;
  confirm: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  errors?: { password?: string; confirm?: string };
  autoFocus?: boolean;
};

/** New password + confirmation, with the rules ticking off as they are met. */
export default function NewPasswordFields({ password, confirm, onPassword, onConfirm, errors = {}, autoFocus }: Props) {
  const [show, setShow] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const describe = (key: "password" | "confirm") => (errors[key] ? { "aria-invalid": true, "aria-describedby": `new-${key}-error` } : {});

  return (
    <>
      <div className={styles.field}>
        <div className={`${styles.float} ${styles.withAction} ${errors.password ? styles.invalid : ""}`}>
          <input id="new-password" type={show ? "text" : "password"} autoComplete="new-password" placeholder=" " value={password} onChange={(e) => onPassword(e.target.value)} autoFocus={autoFocus} {...describe("password")} />
          <label htmlFor="new-password">New password</label>
          <button type="button" className={styles.eye} onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"}>
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {errors.password && <p id="new-password-error" className={styles.fieldError}>{errors.password}</p>}
        <ul className={styles.rules} aria-label="Password rules">
          {PASSWORD_RULES.map((rule) => {
            const met = rule.met(password);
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
        <div className={`${styles.float} ${styles.withAction} ${errors.confirm ? styles.invalid : ""}`}>
          <input id="new-confirm" type={showConfirm ? "text" : "password"} autoComplete="new-password" placeholder=" " value={confirm} onChange={(e) => onConfirm(e.target.value)} {...describe("confirm")} />
          <label htmlFor="new-confirm">Confirm new password</label>
          <button type="button" className={styles.eye} onClick={() => setShowConfirm((v) => !v)} aria-label={showConfirm ? "Hide password" : "Show password"}>
            {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {errors.confirm && <p id="new-confirm-error" className={styles.fieldError}>{errors.confirm}</p>}
      </div>
    </>
  );
}

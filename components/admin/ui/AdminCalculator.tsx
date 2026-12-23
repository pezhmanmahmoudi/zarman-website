"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Calculator, Check, ClipboardPaste, Copy, Delete, X } from "lucide-react";
import { calculatorExpression, calculatorValue, EMPTY_CALCULATOR, formatCalculatorNumber, insertNumber, numberFromText, plainNumber, pressCalculator, type CalculatorKey, type CalculatorState } from "@/lib/calculator";
import styles from "@/styles/admin/AdminCalculator.module.css";

/**
 * Calculator for the transaction pages (Pezhman, 23 Dec 2026). It never blocks the page:
 * a panel that can be moved on desktop, a sheet at the bottom on a phone. It keeps its
 * numbers while the admin goes from one transaction to another.
 */
type Position = { x: number; y: number };
const kept: { open: boolean; state: CalculatorState; position: Position | null } = { open: false, state: EMPTY_CALCULATOR, position: null };

const KEYS: Array<{ key: CalculatorKey; label: string; name?: string; tone?: "tool" | "operator" | "equals" }> = [
  { key: "clear", label: "C", name: "Clear", tone: "tool" }, { key: "back", label: "", name: "Delete last digit", tone: "tool" }, { key: "%", label: "%", name: "Percent", tone: "tool" }, { key: "/", label: "÷", name: "Divide", tone: "operator" },
  { key: "7", label: "7" }, { key: "8", label: "8" }, { key: "9", label: "9" }, { key: "*", label: "×", name: "Multiply", tone: "operator" },
  { key: "4", label: "4" }, { key: "5", label: "5" }, { key: "6", label: "6" }, { key: "-", label: "−", name: "Subtract", tone: "operator" },
  { key: "1", label: "1" }, { key: "2", label: "2" }, { key: "3", label: "3" }, { key: "+", label: "+", name: "Add", tone: "operator" },
  { key: "0", label: "0" }, { key: "000", label: "000" }, { key: ".", label: ".", name: "Decimal point" }, { key: "=", label: "=", name: "Equals", tone: "equals" },
];
const TYPED: Record<string, CalculatorKey> = { "+": "+", "-": "-", "*": "*", x: "*", X: "*", "×": "*", "/": "/", "÷": "/", "%": "%", ".": ".", "٫": ".", "=": "=", Enter: "=", Backspace: "back", Delete: "clear", c: "clear", C: "clear" };

export function AdminCalculator() {
  const [open, setOpen] = useState(kept.open);
  const [state, setState] = useState(kept.state);
  const [position, setPosition] = useState(kept.position);
  const [message, setMessage] = useState<{ text: string; tone: "done" | "error" } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const panelId = useId();

  useEffect(() => { kept.open = open; kept.state = state; kept.position = position; }, [open, state, position]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 1800);
    return () => window.clearTimeout(timer);
  }, [message]);
  // On a phone the page gets room at its end, so nothing stays hidden behind the sheet.
  useEffect(() => {
    if (!open) return;
    document.documentElement.dataset.calculator = "open";
    return () => { delete document.documentElement.dataset.calculator; };
  }, [open]);

  const keepInside = useCallback((next: Position): Position => {
    const box = panel.current?.getBoundingClientRect();
    return { x: Math.max(8, Math.min(next.x, window.innerWidth - (box?.width ?? 0) - 8)), y: Math.max(8, Math.min(next.y, window.innerHeight - (box?.height ?? 0) - 8)) };
  }, []);
  useEffect(() => {
    if (!open) return;
    const onResize = () => setPosition(current => current && keepInside(current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, keepInside]);

  const value = calculatorValue(state);
  const copyable = value !== null && !Number.isNaN(value);
  const toggle = () => {
    setMessage(null);
    if (open) { setOpen(false); return; }
    setOpen(true);
    // Typing goes to the calculator only while it has the focus, never to a page field by accident.
    requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
  };
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  const press = (key: CalculatorKey) => { setMessage(null); setState(current => pressCalculator(current, key)); };
  const insert = (text: string) => {
    const number = numberFromText(text);
    if (number === null) { setMessage({ text: "Copy a single amount first", tone: "error" }); return; }
    setMessage(null); setState(current => insertNumber(current, number));
  };
  const paste = async () => {
    try { insert(await navigator.clipboard.readText()); }
    catch { setMessage({ text: "The browser did not allow pasting", tone: "error" }); }
  };
  const copy = async () => {
    if (!copyable) return;
    try { await navigator.clipboard.writeText(plainNumber(value)); setMessage({ text: "Copied", tone: "done" }); }
    catch { setMessage({ text: "Could not copy", tone: "error" }); }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // A key reached with Tab keeps its own Enter.
    if (event.key === "Enter" && (event.target as HTMLElement).closest("button")) return;
    const digit = event.key.replace(/[۰-۹]/, d => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/, d => String(d.charCodeAt(0) - 0x0660));
    const key = /^\d$/.test(digit) ? digit as CalculatorKey : TYPED[event.key];
    if (!key) return;
    event.preventDefault(); press(key);
  };
  // Pressing a key with the mouse or a finger leaves the focus on the panel, so Enter still means "=".
  const holdFocus = (event: ReactPointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => { event.preventDefault(); panel.current?.focus({ preventScroll: true }); };
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button") || !window.matchMedia("(min-width: 901px)").matches || !panel.current) return;
    const box = panel.current.getBoundingClientRect();
    drag.current = { dx: event.clientX - box.left, dy: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (drag.current) setPosition(keepInside({ x: event.clientX - drag.current.dx, y: event.clientY - drag.current.dy }));
  };
  const endDrag = () => { drag.current = null; };

  const expression = calculatorExpression(state);
  const shown = value === null ? "0" : formatCalculatorNumber(value);
  return <>
    <button ref={trigger} type="button" className={styles.trigger} onClick={toggle} aria-expanded={open} aria-controls={open ? panelId : undefined} aria-label="Calculator" data-open={open || undefined}>
      <Calculator size={17} aria-hidden="true" /><span>Calculator</span>
    </button>
    {open && typeof document !== "undefined" && createPortal(
      <section ref={panel} id={panelId} className={styles.panel} role="dialog" aria-label="Calculator" tabIndex={-1} dir="ltr" onKeyDown={onKeyDown}
        onPaste={event => { event.preventDefault(); insert(event.clipboardData.getData("text")); }}
        onCopy={event => { if (!copyable || window.getSelection()?.toString()) return; event.preventDefault(); event.clipboardData.setData("text/plain", plainNumber(value)); setMessage({ text: "Copied", tone: "done" }); }}
        data-moved={position ? true : undefined} style={position ? { "--calculator-x": `${position.x}px`, "--calculator-y": `${position.y}px` } as CSSProperties : undefined}>
        <header className={styles.head} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <Calculator size={15} aria-hidden="true" /><strong>Calculator</strong>
          <button type="button" className={styles.close} onClick={close} aria-label="Close calculator"><X size={17} aria-hidden="true" /></button>
        </header>
        <div className={styles.display}>
          <div className={styles.expression}>{state.tokens.length > 1 || state.finished ? `${expression}${state.finished ? " =" : ""}` : "\u00a0"}</div>
          <output className={styles.result} data-size={shown.length > 19 ? "s" : shown.length > 13 ? "m" : undefined} data-error={Number.isNaN(value) || undefined}>{state.tokens.length === 1 && !state.finished ? expression : shown}</output>
        </div>
        <div className={styles.tools}>
          <button type="button" onMouseDown={holdFocus} onClick={() => void paste()}><ClipboardPaste size={15} aria-hidden="true" />Paste</button>
          <button type="button" className={styles.copy} onMouseDown={holdFocus} onClick={() => void copy()} disabled={!copyable}>
            {message?.text === "Copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{message?.text === "Copied" ? "Copied" : "Copy result"}
          </button>
        </div>
        <p className={styles.message} role="status" data-tone={message?.tone}>{message?.tone === "error" ? message.text : message ? <span className={styles.spoken}>{message.text}</span> : null}</p>
        <div className={styles.keys}>{KEYS.map(item => <button key={item.key} type="button" data-tone={item.tone} aria-label={item.name} onMouseDown={holdFocus} onClick={() => press(item.key)}>
          {item.key === "back" ? <Delete size={19} aria-hidden="true" /> : item.label}</button>)}</div>
      </section>, document.body)}
  </>;
}

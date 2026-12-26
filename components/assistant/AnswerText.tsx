import Link from "next/link";
import { Fragment, memo, type ReactNode } from "react";
import { normaliseAmountDigits } from "@/lib/numbers";
import styles from "./Assistant.module.css";

/**
 * Shows an answer written in light markdown (paragraphs, "- " lists, numbered lists,
 * **bold** and [links](...)) as plain React elements: nothing is injected as HTML.
 * Links go only to this site's own pages, to https addresses or to Zarman's mailbox.
 */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const HANDLE = /@[A-Za-z0-9_]{3,}/;
/** Phone, ABN and account-style numbers: groups of digits with spaces between them. */
const GROUPED = /\+?[0-9]{2,}(?:[ -][0-9]{2,})+/;
const INLINE = new RegExp(
  `(\\*\\*[^*\\n]+\\*\\*|\\[[^\\]\\n]+\\]\\([^)\\s]+\\)|https:\\/\\/[^\\s)<>]+[^\\s)<>.,،؛:!?»]|${EMAIL.source}|${HANDLE.source}|${GROUPED.source})`, "g",
);
const PERSIAN = /[\u0600-\u06ff]/;
const MARKER = /^(\s*)(?:[-*•]|([0-9۰-۹]{1,2})[.)])\s+(.*)$/;

function safeHref(href: string): { href: string; internal: boolean } | null {
  if (/^\/(fa|en)(\/|#|$)/.test(href)) return { href, internal: true };
  try {
    const url = new URL(href);
    if (url.protocol === "mailto:") return /^[\w.+-]+@zarman\.com\.au$/i.test(url.pathname) ? { href: `mailto:${url.pathname}`, internal: false } : null;
    if (url.protocol !== "https:") return null;
    if (url.hostname === "zarman.com.au" || url.hostname === "www.zarman.com.au") {
      const path = `${url.pathname}${url.hash}`;
      if (/^\/(fa|en)(\/|#|$)/.test(path)) return { href: path, internal: true };
    }
    return { href: url.toString(), internal: false };
  } catch {
    return null;
  }
}

/** Latin names and numbers keep their own order inside a Persian line: "+61 497 851 631", not "631 851 497 61+". */
const isolate = (text: string) => (PERSIAN.test(text) ? text : <bdi dir="ltr">{text}</bdi>);

function inline(text: string, onInternalLink?: () => void): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index}>{inline(part.slice(2, -2), onInternalLink)}</strong>;
    const markdown = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    const address = !markdown && EMAIL.test(part) && part.match(EMAIL)?.[0] === part;
    const target = markdown ? markdown[2] : part.startsWith("https://") ? part : address ? `mailto:${part}` : null;
    const link = target ? safeHref(target) : null;
    if (link) {
      const label = isolate(markdown ? markdown[1] : address ? part : link.href.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, ""));
      return link.internal
        ? <Link key={index} href={link.href} className={styles.link} onClick={onInternalLink}>{label}</Link>
        : <a key={index} href={link.href} className={styles.link} target="_blank" rel="noopener noreferrer nofollow">{label}</a>;
    }
    if (markdown) return <Fragment key={index}>{markdown[1]}</Fragment>;
    const kept = new RegExp(`^(?:${EMAIL.source}|${HANDLE.source}|${GROUPED.source})$`).test(part);
    return <Fragment key={index}>{kept ? isolate(part) : part}</Fragment>;
  });
}

type Item = { text: string; points: string[] };
type Block = { kind: "text"; text: string; heading: boolean } | { kind: "list"; ordered: boolean; start: number; indent: number; items: Item[] };

/** Splits an answer into paragraphs and lists. A numbered list keeps counting across blank lines and points of its own. */
export function answerBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let gap = true;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) { gap = true; continue; }
    const last = blocks[blocks.length - 1];
    const list = last?.kind === "list" ? last : null;
    const marker = raw.match(MARKER);
    if (marker) {
      const [, space, number, content] = marker;
      const ordered = number !== undefined;
      const item = list?.items[list.items.length - 1];
      // A point under a numbered step belongs to that step: indented, or right below it.
      if (list && item && (space.length > list.indent + 1 || (list.ordered && !ordered && !gap))) item.points.push(content);
      else if (list && list.ordered === ordered) list.items.push({ text: content, points: [] });
      else blocks.push({ kind: "list", ordered, start: ordered ? Number(normaliseAmountDigits(number)) : 1, indent: space.length, items: [{ text: content, points: [] }] });
    } else if (list && /^\s{2,}/.test(raw)) {
      const item = list.items[list.items.length - 1];
      if (item.points.length) item.points[item.points.length - 1] += ` ${raw.trim()}`;
      else item.text += ` ${raw.trim()}`;
    } else {
      const heading = /^\s*#{1,6}\s+/.test(raw);
      const line = raw.replace(/^\s*#{1,6}\s+/, "").trim();
      if (last?.kind === "text" && !last.heading && !heading && !gap) last.text += ` ${line}`;
      else blocks.push({ kind: "text", text: line, heading });
    }
    gap = false;
  }
  return blocks;
}

/** While an answer is still arriving, hides the half-written end of a link or of bold words. */
export function tidyPartial(text: string): string {
  let tidy = text.replace(/\[([^\]\n]*)$/, "$1").replace(/\[([^\]\n]+)\](?:\([^)\s]*)?$/, "$1").replace(/\*+$/, "");
  const line = tidy.slice(tidy.lastIndexOf("\n") + 1);
  if ((line.match(/\*\*/g)?.length ?? 0) % 2) tidy += "**";
  return tidy.replace(/\*\*\*\*$/, "");
}

/** The answer as plain text, for the copy button: links are written out. */
export function plainAnswer(text: string): string {
  return text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
    const link = safeHref(href);
    if (!link) return label;
    return `${label} (${link.internal ? `https://zarman.com.au${link.href}` : link.href})`;
  });
}

function AnswerText({ text, partial, onInternalLink }: { text: string; partial?: boolean; onInternalLink?: () => void }) {
  return answerBlocks(partial ? tidyPartial(text) : text).map((block, index) => {
    if (block.kind === "text") return <p key={index}>{block.heading ? <strong>{inline(block.text, onInternalLink)}</strong> : inline(block.text, onInternalLink)}</p>;
    const items = block.items.map((item, position) => (
      <li key={position}>
        {inline(item.text, onInternalLink)}
        {item.points.length > 0 && <ul>{item.points.map((point, place) => <li key={place}>{inline(point, onInternalLink)}</li>)}</ul>}
      </li>
    ));
    return block.ordered ? <ol key={index} start={block.start}>{items}</ol> : <ul key={index}>{items}</ul>;
  });
}

export default memo(AnswerText);

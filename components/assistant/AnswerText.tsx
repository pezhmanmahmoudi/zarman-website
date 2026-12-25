import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import styles from "./Assistant.module.css";

/**
 * Shows an answer written in light markdown (paragraphs, "- " lists, numbered lists,
 * **bold** and [links](...)) as plain React elements: nothing is injected as HTML.
 * Links go only to this site's own pages or to https addresses.
 */
const INLINE = /(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|https:\/\/[^\s)<>]+[^\s)<>.,،؛:!?»])/g;
const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*[0-9۰-۹]+[.)]\s+/;

function safeHref(href: string): { href: string; internal: boolean } | null {
  if (/^\/(fa|en)(\/|#|$)/.test(href) && !href.startsWith("//")) return { href, internal: true };
  try {
    const url = new URL(href);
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

function inline(text: string, onInternalLink?: () => void): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    const markdown = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    const label = markdown ? markdown[1] : part;
    const target = markdown ? markdown[2] : part.startsWith("https://") ? part : null;
    if (target) {
      const link = safeHref(target);
      if (!link) return <Fragment key={index}>{label}</Fragment>;
      return link.internal
        ? <Link key={index} href={link.href} className={styles.link} onClick={onInternalLink}>{label}</Link>
        : <a key={index} href={link.href} className={styles.link} target="_blank" rel="noopener noreferrer nofollow">{markdown ? label : link.href.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "")}</a>;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export default function AnswerText({ text, onInternalLink }: { text: string; onInternalLink?: () => void }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let list: { ordered: boolean; items: string[] } | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push(<p key={blocks.length}>{inline(paragraph.join(" "), onInternalLink)}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((item, index) => <li key={index}>{inline(item, onInternalLink)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };

  for (const raw of lines) {
    const line = raw.replace(/^#{1,6}\s+/, "").trimEnd();
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    const bullet = BULLET.test(line), numbered = NUMBERED.test(line);
    if (bullet || numbered) {
      flushParagraph();
      if (list && list.ordered !== numbered) flushList();
      list ??= { ordered: numbered, items: [] };
      list.items.push(line.replace(bullet ? BULLET : NUMBERED, ""));
      continue;
    }
    if (list) flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return <>{blocks}</>;
}

"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { getFaqItems } from "@/data/faq";
import Frame from "@/components/ui/Frame/Frame";
import AskAssistant from "@/components/assistant/AskAssistant";
import shared from "@/components/ui/Section/Section.module.css";
import styles from "./FAQSection.module.css";

type DisclosureMotion = { animation: Animation; expanded: boolean; finish: () => void };

/** Every answer renders on the server; motion enhances native disclosures. */
export default function FAQSection({ locale }: { locale: string }) {
  const isEn = locale === "en";
  const sectionRef = useRef<HTMLElement>(null);
  const disclosureMotions = useRef(new Map<HTMLDetailsElement, DisclosureMotion>());

  useEffect(() => {
    const disclosures = disclosureMotions.current;
    return () => disclosures.forEach((motion) => motion.finish());
  }, []);

  function setExpanded(details: HTMLDetailsElement, expanded: boolean) {
    const answer = details.querySelector<HTMLElement>("[data-faq-answer]");
    if (!answer) return;
    const previous = disclosureMotions.current.get(details);
    const startHeight = answer.offsetHeight;
    const startOpacity = details.open ? getComputedStyle(answer).opacity : "0";
    previous?.animation.cancel();
    disclosureMotions.current.delete(details);
    details.dataset.expanded = String(expanded);
    if (expanded) details.open = true;

    if (!answer.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      details.open = expanded;
      return;
    }
    const animation = answer.animate([
      { height: `${startHeight}px`, opacity: startOpacity },
      { height: `${expanded ? answer.scrollHeight : 0}px`, opacity: expanded ? 1 : 0 },
    ], { duration: 300, easing: "ease-in-out" });
    const finish = () => {
      details.open = expanded;
      animation.cancel();
      disclosureMotions.current.delete(details);
    };
    disclosureMotions.current.set(details, { animation, expanded, finish });
    animation.onfinish = finish;
  }

  function toggleAnswer(event: MouseEvent<HTMLElement>) {
    const details = event.currentTarget.parentElement;
    if (!(details instanceof HTMLDetailsElement)) return;
    event.preventDefault();
    const expanded = !(disclosureMotions.current.get(details)?.expanded ?? details.open);
    if (expanded) {
      sectionRef.current?.querySelectorAll("details").forEach((other) => {
        if (other !== details && (disclosureMotions.current.get(other)?.expanded ?? other.open)) setExpanded(other, false);
      });
    }
    setExpanded(details, expanded);
  }

  return (
    <section ref={sectionRef} id="faq" className={`${shared.section} ${shared.mist}`} aria-labelledby="faq-title">
      <Frame />
      <div className={`${shared.container} ${styles.layout}`}>
        <div className={styles.header}>
          <h2 id="faq-title" className={shared.title}>
            {isEn ? "Frequently Asked Questions" : "سوالات متداول"}
          </h2>
          <AskAssistant variant="faq" className={styles.askWide} />
        </div>

        <div className={styles.faqList}>
          {getFaqItems(locale).map((faq, index) => (
            <details id={`faq-${faq.id}`} key={faq.id} className={styles.faqItem} open={index === 0}>
              <summary className={styles.questionBtn} onClick={toggleAnswer}>
                <span className={styles.questionText}>{faq.question}</span>
                <span className={styles.icon} aria-hidden="true" />
              </summary>
              <div className={styles.answerWrapper} data-faq-answer>
                <div className={styles.answerInner}>
                  <p className={styles.answerText}>
                    {faq.answer}
                    {faq.link && <> <Link href={faq.link.href} className={styles.answerLink}>{faq.link.label}</Link></>}
                  </p>
                </div>
              </div>
            </details>
          ))}
        </div>
        <AskAssistant variant="faq" className={styles.askNarrow} />
      </div>
    </section>
  );
}

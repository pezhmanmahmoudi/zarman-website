"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle, Clock3, Eye, Send, Sparkles, Trash2 } from "lucide-react";
import {
  getTelegramChannel, postTelegramRates, postTelegramSpecial, postTelegramSticker, previewTelegramSpecial,
  removeTelegramSpecial, setTelegramChannelSwitch, type ChannelState, type Preview,
} from "@/app/actions/telegram-channel.actions";
import { AdminConfirmDialog } from "@/components/admin/ui/AdminConfirmDialog";
import { AdminToast } from "@/components/admin/ui/AdminToast";
import { useAdminFeedback } from "@/components/admin/ui/useAdminFeedback";
import { useAdminTransition } from "@/components/admin/ui/useAdminTransition";
import { ratesNotice } from "@/lib/telegram-channel/messages";
import type { Result } from "@/lib/telegram-channel/run";
import cardStyles from "@/styles/admin/AdminCards.module.css";
import formStyles from "@/styles/admin/AdminForms.module.css";
import styles from "@/styles/admin/TelegramChannel.module.css";

type Direction = "ir_au" | "au_ir";
type Tone = "success" | "warning" | "danger" | "neutral";
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: "ir_au", label: "Iran → Australia" },
  { value: "au_ir", label: "Australia → Iran" },
];
const toman = (value: number) => `${value.toLocaleString("en-AU")} Toman`;
const postUrl = (messageId: number) => `https://t.me/ZarmanEx/${messageId}`;
const longDate = (date: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T00:00:00Z`));
const daysLeft = (until: string, today: string) => Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000);

function State({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const Icon = tone === "success" ? CheckCircle : tone === "neutral" ? Clock3 : AlertTriangle;
  return <p className={styles.state} data-tone={tone}><Icon size={15} aria-hidden="true" /><span>{children}</span></p>;
}

const link = (messageId: number | null) => messageId ? <a href={postUrl(messageId)} target="_blank" rel="noreferrer">See it</a> : null;

function PreviewCard({ preview, alt }: { preview: Preview; alt: string }) {
  return <div className={styles.preview}>
    {/* eslint-disable-next-line @next/next/no-img-element -- drawn on the server a moment ago, nothing to optimise */}
    <img src={preview.image} alt={alt} width={800} height={800} />
    <p className={styles.caption} lang="fa">{preview.caption}</p>
  </div>;
}

export function TelegramChannelPanel() {
  const [state, setState] = useState<ChannelState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [direction, setDirection] = useState<Direction>("ir_au");
  const [rate, setRate] = useState("");
  const [special, setSpecial] = useState<{ direction: Direction; rate: number; preview: Preview } | null>(null);
  const [specialError, setSpecialError] = useState("");
  const [pending, start] = useAdminTransition();
  const { confirm, showToast, dialogProps, toastProps } = useAdminFeedback();

  const load = useCallback(async () => {
    const next = await getTelegramChannel();
    if ("error" in next) setLoadError(next.error);
    else { setLoadError(""); setState(next); }
  }, []);
  useEffect(() => { start(load); }, [load, start]);

  const report = (result: Result | { error: string }, done: string) => {
    if ("error" in result) showToast({ type: "error", message: result.error, duration: 10000 });
    else if (result.outcome === "sent" || result.outcome === "updated") showToast({ type: "success", message: done });
    else if (result.outcome === "wrong_site") showToast({ type: "warning", message: "Only the live site can post in the channel." });
    else showToast({ type: "warning", message: ratesNotice(result)?.text ?? "Nothing needed to change.", duration: 10000 });
  };

  if (loadError) return <div className={styles.stack}>
    <State tone="danger">{loadError}</State>
    <div><button type="button" className={formStyles.btnSecondary} onClick={() => start(load)} disabled={pending}>Try again</button></div>
  </div>;
  if (!state) return <State tone="neutral">Loading the Telegram channel…</State>;

  const { sticker, rate: ratePost, rates } = state;
  const canPost = state.installed && state.live && state.connection.ok;
  const toggle = (name: "sticker" | "rates", on: boolean) => start(async () => {
    const result = await setTelegramChannelSwitch(name, on);
    if (result.error) showToast({ type: "error", message: result.error });
    await load();
  });
  const postRates = (retry = false) => start(async () => {
    report(await postTelegramRates({ approvedKey: state.ratesKey ?? "", retry }), "Today's rates are in the channel.");
    await load();
  });
  const sendSticker = (retry = false) => start(async () => {
    report(await postTelegramSticker({ retry }), "The date sticker is in the channel.");
    await load();
  });
  const showSpecial = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(rate.replace(/[^\d]/g, ""));
    start(async () => {
      const result = await previewTelegramSpecial(direction, value);
      if ("error" in result) { setSpecial(null); setSpecialError(result.error); }
      else { setSpecialError(""); setSpecial({ direction, rate: value, preview: result }); }
    });
  };
  const sendSpecial = () => special && start(async () => {
    const result = await postTelegramSpecial(special.direction, special.rate);
    report(result, "The special rate is in the channel.");
    if (!("error" in result) && result.outcome === "sent") { setSpecial(null); setRate(""); }
    await load();
  });
  const removeSpecial = (id: string) => confirm({
    title: "Delete this post?",
    message: "The special rate disappears from the channel for everyone. This cannot be undone.",
    confirmLabel: "Delete", variant: "danger",
    onConfirm: async () => {
      const result = await removeTelegramSpecial(id);
      showToast(result.error ? { type: "error", message: result.error, duration: 10000 } : { type: "success", message: "The post is deleted." });
      await load();
    },
  });

  return <div className={styles.stack}>
    {!state.installed && <State tone="warning">The database update for this page (migration 85) is not installed yet, so nothing can be posted.</State>}
    {!state.live && <State tone="warning">This is a test copy of the site. Previews work, but only the live site can post.</State>}
    <State tone={state.connection.ok ? "success" : "danger"}>{state.connection.detail}</State>

    <div className={styles.layout}>
      <section className={cardStyles.panel} aria-labelledby="telegram-daily">
        <div className={`${cardStyles.panelHeader} ${cardStyles.panelHeaderTight}`}>
          <h3 id="telegram-daily" className={`${cardStyles.panelTitle} ${cardStyles.panelTitleAccent}`}><Send size={18} aria-hidden="true" />Every day</h3>
        </div>
        <div className={`${cardStyles.panelBody} ${styles.stack}`}>
          <label className={formStyles.toggleRow}>
            <span className={formStyles.toggleInfo}>
              <span className={formStyles.toggleLabel}>Date sticker at 9:00 am</span>
              <span className={formStyles.toggleDesc}>Goes out by itself every morning, Sydney time.</span>
            </span>
            <span className={formStyles.switch}>
              <input type="checkbox" className={formStyles.switchInput} checked={state.stickerEnabled} disabled={pending || !state.installed} onChange={(event) => toggle("sticker", event.target.checked)} />
              <span className={formStyles.switchSlider} />
            </span>
          </label>
          {sticker?.status === "sent" && <State tone="success">Today&apos;s sticker is posted. {link(sticker.message_id)}</State>}
          {sticker?.status === "pending" && sticker.error && <State tone="danger">Today&apos;s sticker did not go out: {sticker.error}</State>}
          {sticker?.status === "sending" && <State tone="warning">Telegram did not confirm today&apos;s sticker. Look at the channel; if it is not there, send it again.</State>}
          {state.stickersUntil && daysLeft(state.stickersUntil, state.today) < 30 && <State tone="warning">Stickers are ready until {longDate(state.stickersUntil)}. Ask for the next ones before then.</State>}
          {canPost && sticker?.status !== "sent" && <div>
            <button type="button" className={formStyles.btnSecondary} onClick={() => sendSticker(sticker?.status === "sending")} disabled={pending}><Send size={16} aria-hidden="true" />Post today&apos;s sticker now</button>
          </div>}

          <label className={formStyles.toggleRow}>
            <span className={formStyles.toggleInfo}>
              <span className={formStyles.toggleLabel}>Rates when you save them</span>
              <span className={formStyles.toggleDesc}>The first save of the day posts them; later ones change the same post.</span>
            </span>
            <span className={formStyles.switch}>
              <input type="checkbox" className={formStyles.switchInput} checked={state.ratesEnabled} disabled={pending || !state.installed} onChange={(event) => toggle("rates", event.target.checked)} />
              <span className={formStyles.switchSlider} />
            </span>
          </label>
          {ratePost?.status === "sent" && (ratePost.hold
            ? <State tone="neutral">The post in the channel still shows the earlier rates. {link(ratePost.message_id)}</State>
            : <State tone="success">Today&apos;s rates are posted. {link(ratePost.message_id)}</State>)}
          {ratePost?.status === "sending" && <State tone="warning">Telegram did not confirm today&apos;s rates. Look at the channel; if they are not there, send them again.</State>}
          {ratePost?.error && ratePost.status !== "sending" && <State tone="danger">{ratePost.status === "sent" ? "The post still shows the earlier rates" : "Today's rates did not go out"}: {ratePost.error}</State>}
          {state.warning && (ratePost?.hold || ratePost?.status !== "sent") && <State tone="warning">{state.warning} They are only posted if you press the button below.</State>}
          {!rates && <State tone="neutral">No rates have been saved today yet.</State>}
          {state.preview && <PreviewCard preview={state.preview} alt="Today's rates as posted in the channel" />}
          {canPost && rates && (ratePost?.status !== "sent" || ratePost.hold || ratePost.error) && <div>
            <button type="button" className={formStyles.btnSecondary} onClick={() => postRates(ratePost?.status === "sending")} disabled={pending}>
              <Send size={16} aria-hidden="true" />{ratePost?.status === "sent" ? "Update the post with these rates" : "Post today's rates now"}
            </button>
          </div>}
        </div>
      </section>

      <section className={cardStyles.panel} aria-labelledby="telegram-special">
        <div className={`${cardStyles.panelHeader} ${cardStyles.panelHeaderTight}`}>
          <div>
            <h3 id="telegram-special" className={`${cardStyles.panelTitle} ${cardStyles.panelTitleAccent}`}><Sparkles size={18} aria-hidden="true" />Special rate</h3>
            <p className={cardStyles.panelSubtitle}>A separate post with its own look. The website keeps showing the day&apos;s rate.</p>
          </div>
        </div>
        <div className={`${cardStyles.panelBody} ${styles.stack}`}>
          <form className={styles.stack} onSubmit={showSpecial}>
            <fieldset className={styles.directions} aria-label="Direction">
              {DIRECTIONS.map(({ value, label }) => {
                const route = rates?.[value];
                return <label key={value} className={styles.direction}>
                  <input type="radio" name="special-direction" value={value} checked={direction === value} disabled={!route?.open} onChange={() => { setDirection(value); setSpecial(null); setSpecialError(""); }} />
                  {label}
                  <span>{!route ? "No rate today" : route.open ? `Today ${toman(route.rate)}` : "Switched off"}</span>
                </label>;
              })}
            </fieldset>
            <div className={formStyles.fieldGroup}>
              <label className={formStyles.label} htmlFor="special-rate">Special rate (Toman)</label>
              <input id="special-rate" className={formStyles.input} inputMode="numeric" autoComplete="off" placeholder="e.g. 193,500" value={rate} aria-invalid={Boolean(specialError)} aria-describedby={specialError ? "special-rate-error" : undefined}
                onChange={(event) => { const digits = event.target.value.replace(/[^\d]/g, "").slice(0, 7); setRate(digits && Number(digits).toLocaleString("en-AU")); setSpecial(null); setSpecialError(""); }} />
              {specialError && <span id="special-rate-error" className={formStyles.errorText} role="alert">{specialError}</span>}
            </div>
            {!special && <div><button type="submit" className={formStyles.btnSecondary} disabled={pending || !rate || !rates?.[direction].open}><Eye size={16} aria-hidden="true" />{pending ? "One moment…" : "See the post"}</button></div>}
          </form>
          {special && <>
            <PreviewCard preview={special.preview} alt="The special rate as it will be posted" />
            <div className={styles.actions}>
              <button type="button" className={formStyles.btnPrimary} onClick={sendSpecial} disabled={pending || !canPost}><Send size={16} aria-hidden="true" />{pending ? "Posting…" : "Post in the channel"}</button>
              <button type="button" className={formStyles.btnSecondary} onClick={() => setSpecial(null)} disabled={pending}>Cancel</button>
            </div>
          </>}
          {state.specials.length > 0 && <ul className={styles.list} aria-label="Recent special rates">
            {state.specials.map(({ id, messageId, status, at, special: item }) => <li key={id}>
              <span>
                {DIRECTIONS.find(({ value }) => value === item.direction)?.label}: {toman(item.rate)} {status === "sent" && link(messageId)}
                <small>{new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(at))}{status === "removed" ? ", deleted" : status === "sending" ? ", not confirmed: look at the channel" : ""}</small>
              </span>
              {status === "sent" && state.live && <button type="button" className={`${formStyles.btnSecondaryCompact} ${styles.delete}`} onClick={() => removeSpecial(id)} disabled={pending}><Trash2 size={14} aria-hidden="true" />Delete</button>}
            </li>)}
          </ul>}
        </div>
      </section>
    </div>
    <AdminConfirmDialog {...dialogProps} />
    <AdminToast {...toastProps} />
  </div>;
}

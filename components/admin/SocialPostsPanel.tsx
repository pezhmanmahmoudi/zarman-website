"use client";

import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CalendarClock, CheckCircle, Clock3, Eye, Send, Sparkles, Trash2 } from "lucide-react";
import {
  announceSpecial, cancelPlanned, endSiteSpecial, getSocialPosts, postRatesNow, postStickerNow, previewSpecial, removeSpecial, resendSpecial, setSocialPostSwitch,
  type PostState, type Preview, type SocialPostsState, type SpecialPost, type Switch,
} from "@/app/actions/social-posts.actions";
import { AdminConfirmDialog } from "@/components/admin/ui/AdminConfirmDialog";
import { AdminToast } from "@/components/admin/ui/AdminToast";
import { useAdminFeedback } from "@/components/admin/ui/useAdminFeedback";
import { useAdminTransition } from "@/components/admin/ui/useAdminTransition";
import { PLACE_NAME, ratesNotice, specialNotice, type Notice } from "@/lib/social-posts/messages";
import type { PlannedPost, PlannedStatus } from "@/lib/social-posts/planned";
import type { Place } from "@/lib/social-posts/run";
import cardStyles from "@/styles/admin/AdminCards.module.css";
import formStyles from "@/styles/admin/AdminForms.module.css";
import styles from "@/styles/admin/SocialPosts.module.css";

type Direction = "ir_au" | "au_ir";
type Tone = "success" | "warning" | "danger" | "neutral";
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: "ir_au", label: "Iran → Australia" },
  { value: "au_ir", label: "Australia → Iran" },
];
const toman = (value: number) => `${value.toLocaleString("en-AU")} Toman`;
const STORIES: Place[] = ["instagram", "facebook"];
const placeUrl = (place: Place, messageId: string) =>
  place === "telegram" ? `https://t.me/ZarmanEx/${messageId}` : place === "instagram" ? "https://www.instagram.com/stories/zarmanex/" : "https://www.facebook.com/ZarmanEx";
const sydneyTime = (at: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(at));
const longDate = (date: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T00:00:00Z`));
const daysLeft = (until: string, today: string) => Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000);

function State({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const Icon = tone === "success" ? CheckCircle : tone === "neutral" ? Clock3 : AlertTriangle;
  return <p className={styles.state} data-tone={tone}><Icon size={15} aria-hidden="true" /><span>{children}</span></p>;
}

const link = (place: Place, messageId: string | null, text = "See it") => messageId && <a href={placeUrl(place, messageId)} target="_blank" rel="noreferrer">{text}</a>;
/** Whether the day's rates still have to go to a place, or its post shows other numbers. */
const unfinished = (post: PostState | null) => post?.status !== "sent" || !post.current || Boolean(post.error);

function RateState({ place, post }: { place: Place; post: PostState | null }) {
  if (!post) return null;
  const name = PLACE_NAME[place];
  if (post.status === "sending") return <State tone="warning">{name} did not confirm today&apos;s rates. Look there; if they are not there, send them again.</State>;
  if (post.error) return <State tone="danger">{post.status === "sent" ? `${name} still shows the earlier rates` : `Today's rates did not go out on ${name}`}: {post.error}</State>;
  if (post.status !== "sent") return null;
  return post.current
    ? <State tone="success">Today&apos;s rates are on {name}. {link(place, post.message_id)}</State>
    : <State tone="neutral">{name} keeps the first rates of today. {link(place, post.message_id)}</State>;
}

function PreviewCard({ preview, alt }: { preview: Preview; alt: string }) {
  return <div className={styles.preview}>
    {/* eslint-disable @next/next/no-img-element -- drawn on the server a moment ago, nothing to optimise */}
    <figure><img src={preview.image} alt={`${alt}, Telegram post`} width={800} height={800} /><figcaption>Telegram</figcaption></figure>
    <figure><img src={preview.story} alt={`${alt}, story`} width={540} height={960} /><figcaption>Instagram and Facebook story</figcaption></figure>
    {/* eslint-enable @next/next/no-img-element */}
    <p className={styles.caption} lang="fa">{preview.caption}</p>
  </div>;
}

const PLANNED: Record<PlannedStatus, { tone: Tone; text: string }> = {
  planned: { tone: "neutral", text: "Goes out by itself at this time." },
  preparing: { tone: "neutral", text: "Almost there: the file is being handed over." },
  publishing: { tone: "neutral", text: "Going out now." },
  published: { tone: "success", text: "Posted." },
  unconfirmed: { tone: "warning", text: "Not confirmed. Look there before posting it again." },
  failed: { tone: "danger", text: "Not posted." },
  cancelled: { tone: "neutral", text: "Cancelled." },
};

function PlannedItem({ post, disabled, onCancel }: { post: PlannedPost; disabled: boolean; onCancel: () => void }) {
  const { tone, text } = PLANNED[post.status];
  return <li>
    <div className={styles.planned}>
      <span>{sydneyTime(post.publish_at)}, {PLACE_NAME[post.place]} {post.kind}{post.song?.title && `, song: ${post.song.title}`}</span>
      <p lang="fa" dir="rtl">{post.caption.split("\n")[0]}</p>
      <State tone={tone}>{text}{post.error && ` ${post.error}`} <a href={post.permalink ?? post.media_url} target="_blank" rel="noreferrer">{post.permalink ? "See it" : "See the file"}</a></State>
    </div>
    {(post.status === "planned" || post.status === "preparing") && <button type="button" className={`${formStyles.btnSecondaryCompact} ${styles.delete}`} onClick={onCancel} disabled={disabled}><Trash2 size={14} aria-hidden="true" />Remove</button>}
  </li>;
}

export function SocialPostsPanel() {
  const [state, setState] = useState<SocialPostsState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [direction, setDirection] = useState<Direction>("ir_au");
  const [rate, setRate] = useState("");
  const [special, setSpecial] = useState<{ direction: Direction; rate: number; preview: Preview } | null>(null);
  const [specialError, setSpecialError] = useState("");
  const [pending, start] = useAdminTransition();
  const { confirm, showToast, dialogProps, toastProps } = useAdminFeedback();

  const load = useCallback(async () => {
    const next = await getSocialPosts();
    if ("error" in next) setLoadError(next.error);
    else { setLoadError(""); setState(next); }
  }, []);
  useEffect(() => { start(load); }, [load, start]);

  const tell = (notice: Notice | null) => showToast(notice ? { type: notice.tone, message: notice.text, duration: notice.tone === "success" ? undefined : 10000 } : { type: "warning", message: "Nothing needed to change." });
  const failed = (message: string) => showToast({ type: "error", message, duration: 10000 });

  if (loadError) return <div className={styles.stack}>
    <State tone="danger">{loadError}</State>
    <div><button type="button" className={formStyles.btnSecondary} onClick={() => start(load)} disabled={pending}>Try again</button></div>
  </div>;
  if (!state) return <State tone="neutral">Loading the social posts…</State>;

  const { sticker, rates, switches, warning } = state;
  const ready = state.installed && state.live;
  const canPost = { telegram: ready && state.telegram.ok, stories: ready && state.meta.ok };
  /** An unusual price needs one yes, which then counts for every place that is switched on. */
  const waiting: Place[] = warning ? [
    ...(switches.rates && canPost.telegram ? ["telegram" as const] : []), ...(switches.stories && canPost.stories ? STORIES : []),
  ].filter((place) => state.rate[place]?.status !== "sent") : [];

  const toggle = (name: Switch, on: boolean) => start(async () => {
    const result = await setSocialPostSwitch(name, on);
    if (result.error) failed(result.error);
    await load();
  });
  const postRates = (places: Place[]) => start(async () => {
    const result = await postRatesNow({ places, approvedKey: state.ratesKey ?? "", retry: places.some((place) => state.rate[place]?.status === "sending") });
    if ("error" in result) failed(result.error); else tell(ratesNotice(result));
    await load();
  });
  const sendSticker = () => start(async () => {
    const result = await postStickerNow({ retry: sticker?.status === "sending" });
    if ("error" in result) failed(result.error);
    else if (result.outcome === "sent") showToast({ type: "success", message: "The date sticker is in the channel." });
    else failed(result.detail ?? "The sticker was not posted. Refresh and look at its state.");
    await load();
  });
  const showSpecial = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(rate.replace(/[^\d]/g, ""));
    start(async () => {
      const result = await previewSpecial(direction, value);
      if ("error" in result) { setSpecial(null); setSpecialError(result.error); }
      else { setSpecialError(""); setSpecial({ direction, rate: value, preview: result }); }
    });
  };
  const sendSpecial = () => special && start(async () => {
    const result = await announceSpecial(special.direction, special.rate);
    if ("error" in result) failed(result.error);
    else {
      const notice = specialNotice(result);
      tell(notice);
      if (notice.tone === "success") { setSpecial(null); setRate(""); }
    }
    await load();
  });
  const sendAgain = ({ places }: SpecialPost) => start(async () => {
    const result = await resendSpecial(places.filter((post) => post.status === "sending").map(({ id }) => id));
    if ("error" in result) failed(result.error); else { const { tone, text } = specialNotice(result); showToast({ type: tone, message: text }); }
    await load();
  });
  const endOnSite = (way: Direction) => start(async () => {
    const result = await endSiteSpecial(way);
    if (result.error) failed(result.error); else showToast({ type: "success", message: "The website is back to the day's rate. The posts about it stay until you delete them." });
    await load();
  });
  const takeDown = ({ places, special: ended }: SpecialPost) => confirm({
    title: "Delete this special rate?",
    message: `It disappears from ${new Intl.ListFormat("en-AU").format(places.filter((post) => post.visible).map((post) => PLACE_NAME[post.place]))} for everyone${state.site[ended.direction] === ended.rate ? ", and the website goes back to the day's rate" : ""}. This cannot be undone.`,
    confirmLabel: "Delete", variant: "danger",
    onConfirm: async () => {
      const result = await removeSpecial(places.map(({ id }) => id));
      if (result.error) failed(result.error); else showToast({ type: "success", message: "The special rate is deleted." });
      await load();
    },
  });
  const cancelPost = (post: PlannedPost) => confirm({
    title: "Remove this post?",
    message: `It will not go out on ${PLACE_NAME[post.place]}.`,
    confirmLabel: "Remove", variant: "danger",
    onConfirm: async () => {
      const result = await cancelPlanned(post.id);
      if (result.error) failed(result.error); else showToast({ type: "success", message: "The post is removed." });
      await load();
    },
  });
  const ratesButton = (places: Place[], allowed: boolean) => {
    const open = places.filter((place) => unfinished(state.rate[place]));
    if (!allowed || !rates || !open.length || open.every((place) => waiting.includes(place))) return null;
    return <div><button type="button" className={formStyles.btnSecondary} onClick={() => postRates(open)} disabled={pending}>
      <Send size={16} aria-hidden="true" />{open.every((place) => state.rate[place]?.status === "sent") ? "Show the new rates instead" : "Post today's rates now"}
    </button></div>;
  };

  return <div className={styles.stack}>
    {!state.installed && <State tone="warning">The database update for this page (migration 85) is not installed yet, so nothing can be posted.</State>}
    {!state.live && <State tone="warning">This is a test copy of the site. Previews work, but only the live site can post.</State>}
    <State tone={state.telegram.ok ? "success" : "danger"}>{state.telegram.detail}</State>
    <State tone={state.meta.ok ? "success" : switches.stories ? "danger" : "neutral"}>{state.meta.detail}</State>

    <div className={styles.layout}>
      <section className={cardStyles.panel} aria-labelledby="social-daily">
        <div className={`${cardStyles.panelHeader} ${cardStyles.panelHeaderTight}`}>
          <h3 id="social-daily" className={`${cardStyles.panelTitle} ${cardStyles.panelTitleAccent}`}><Send size={18} aria-hidden="true" />Every day</h3>
        </div>
        <div className={`${cardStyles.panelBody} ${styles.stack}`}>
          <label className={formStyles.toggleRow}>
            <span className={formStyles.toggleInfo}>
              <span className={formStyles.toggleLabel}>Date sticker at 9:00 am</span>
              <span className={formStyles.toggleDesc}>Goes to Telegram by itself every morning, Sydney time.</span>
            </span>
            <span className={formStyles.switch}>
              <input type="checkbox" className={formStyles.switchInput} checked={switches.sticker} disabled={pending || !state.installed} onChange={(event) => toggle("sticker", event.target.checked)} />
              <span className={formStyles.switchSlider} />
            </span>
          </label>
          {sticker?.status === "sent" && <State tone="success">Today&apos;s sticker is posted. {link("telegram", sticker.message_id)}</State>}
          {sticker?.status === "pending" && sticker.error && <State tone="danger">Today&apos;s sticker did not go out: {sticker.error}</State>}
          {sticker?.status === "sending" && <State tone="warning">Telegram did not confirm today&apos;s sticker. Look at the channel; if it is not there, send it again.</State>}
          {state.stickersUntil && daysLeft(state.stickersUntil, state.today) < 30 && <State tone="warning">Stickers are ready until {longDate(state.stickersUntil)}. Ask for the next ones before then.</State>}
          {canPost.telegram && sticker?.status !== "sent" && <div>
            <button type="button" className={formStyles.btnSecondary} onClick={sendSticker} disabled={pending}><Send size={16} aria-hidden="true" />Post today&apos;s sticker now</button>
          </div>}

          <label className={formStyles.toggleRow}>
            <span className={formStyles.toggleInfo}>
              <span className={formStyles.toggleLabel}>Rates in Telegram when you save them</span>
              <span className={formStyles.toggleDesc}>Once a day, at the first save. Later changes are not announced.</span>
            </span>
            <span className={formStyles.switch}>
              <input type="checkbox" className={formStyles.switchInput} checked={switches.rates} disabled={pending || !state.installed} onChange={(event) => toggle("rates", event.target.checked)} />
              <span className={formStyles.switchSlider} />
            </span>
          </label>
          <RateState place="telegram" post={state.rate.telegram} />
          {ratesButton(["telegram"], canPost.telegram)}

          <label className={formStyles.toggleRow}>
            <span className={formStyles.toggleInfo}>
              <span className={formStyles.toggleLabel}>Rates as Instagram and Facebook stories</span>
              <span className={formStyles.toggleDesc}>Also once a day, at the first save. Special rates go there too.</span>
            </span>
            <span className={formStyles.switch}>
              <input type="checkbox" className={formStyles.switchInput} checked={switches.stories} disabled={pending || !state.installed || (!state.meta.ok && !switches.stories)} onChange={(event) => toggle("stories", event.target.checked)} />
              <span className={formStyles.switchSlider} />
            </span>
          </label>
          {STORIES.map((place) => <RateState key={place} place={place} post={state.rate[place]} />)}
          {ratesButton(STORIES, canPost.stories)}

          {warning && <State tone="warning">{warning}{waiting.length > 0 && " These rates only go out if you say so."}</State>}
          {waiting.length > 0 && <div><button type="button" className={formStyles.btnPrimary} onClick={() => postRates(waiting)} disabled={pending}><Send size={16} aria-hidden="true" />The rates are right, post them</button></div>}
          {!rates && <State tone="neutral">No rates have been saved today yet.</State>}
          {state.preview && <PreviewCard preview={state.preview} alt="Today's rates" />}
        </div>
      </section>

      <div className={styles.column}>
        <section className={cardStyles.panel} aria-labelledby="social-special">
          <div className={`${cardStyles.panelHeader} ${cardStyles.panelHeaderTight}`}>
            <div>
              <h3 id="social-special" className={`${cardStyles.panelTitle} ${cardStyles.panelTitleAccent}`}><Sparkles size={18} aria-hidden="true" />Special rate</h3>
              <p className={cardStyles.panelSubtitle}>Goes on the website (rate board, calculator and transfer form) and out as a post{switches.stories ? " and a story" : ""}. It ends when you end it, or when you save the next day&apos;s rates.</p>
            </div>
          </div>
          <div className={`${cardStyles.panelBody} ${styles.stack}`}>
            {!state.site.installed && <State tone="warning">The database update for special rates on the website (migration 87) is not installed yet.</State>}
            {DIRECTIONS.map(({ value, label }) => {
              const active = state.site[value];
              return active !== null && <div key={value} className={styles.onSite}>
                <State tone="success">On the website now: {label}, {toman(active)}.</State>
                {state.live && <button type="button" className={formStyles.btnSecondaryCompact} onClick={() => endOnSite(value)} disabled={pending}>End it</button>}
              </div>;
            })}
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
              <PreviewCard preview={special.preview} alt="The special rate" />
              <div className={styles.actions}>
                <button type="button" className={formStyles.btnPrimary} onClick={sendSpecial} disabled={pending || !canPost.telegram || !state.site.installed}><Send size={16} aria-hidden="true" />{pending ? "Posting…" : switches.stories ? "Start it and post everywhere" : "Start it and post on Telegram"}</button>
                <button type="button" className={formStyles.btnSecondary} onClick={() => setSpecial(null)} disabled={pending}>Cancel</button>
              </div>
            </>}
            {state.specials.length > 0 && <ul className={styles.list} aria-label="Recent special rates">
              {state.specials.map((item) => {
                const shown = item.places.filter((post) => post.visible), unclear = item.places.filter((post) => post.status === "sending");
                return <li key={item.places[0].id}>
                  <span>
                    {DIRECTIONS.find(({ value }) => value === item.special.direction)?.label}: {toman(item.special.rate)}
                    <small>
                      {new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(item.at))}
                      {item.places.every((post) => post.status === "removed") && ", deleted"}
                      {unclear.length > 0 && `, not confirmed on ${unclear.map((post) => PLACE_NAME[post.place]).join(" and ")}: look there, and if it is not there, send it again`}
                      {shown.map((post) => <Fragment key={post.id}>{link(post.place, post.messageId, PLACE_NAME[post.place])}</Fragment>)}
                    </small>
                  </span>
                  {unclear.length > 0 && state.live && state.site[item.special.direction] === item.special.rate && <button type="button" className={`${formStyles.btnSecondaryCompact} ${styles.delete}`} onClick={() => sendAgain(item)} disabled={pending}><Send size={14} aria-hidden="true" />Send again</button>}
                  {shown.length > 0 && state.live && <button type="button" className={`${formStyles.btnSecondaryCompact} ${styles.delete}`} onClick={() => takeDown(item)} disabled={pending}><Trash2 size={14} aria-hidden="true" />Delete</button>}
                </li>;
              })}
            </ul>}
          </div>
        </section>

        {state.planned.length > 0 && <section className={cardStyles.panel} aria-labelledby="social-planned">
          <div className={`${cardStyles.panelHeader} ${cardStyles.panelHeaderTight}`}>
            <div>
              <h3 id="social-planned" className={`${cardStyles.panelTitle} ${cardStyles.panelTitleAccent}`}><CalendarClock size={18} aria-hidden="true" />Planned posts</h3>
              <p className={cardStyles.panelSubtitle}>Photos and reels you approved, in Sydney time.</p>
            </div>
          </div>
          <div className={cardStyles.panelBody}>
            <ul className={`${styles.list} ${styles.plannedList}`}>
              {state.planned.map((post) => <PlannedItem key={post.id} post={post} disabled={pending} onCancel={() => cancelPost(post)} />)}
            </ul>
          </div>
        </section>}
      </div>
    </div>
    <AdminConfirmDialog {...dialogProps} />
    <AdminToast {...toastProps} />
  </div>;
}

"use client";

import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, ArrowUpRight, Check, Loader2, Trash2, X } from "lucide-react";
import {
  announceSpecial, cancelPlanned, endSiteSpecial, getSocialPosts, postRatesNow, postStickerNow, previewRates, previewSpecial, removeSpecial, resendSpecial, setSocialPostSwitch,
  type PostState, type Preview, type SocialPostsState, type SpecialPost, type Switch,
} from "@/app/actions/social-posts.actions";
import { AdminConfirmDialog } from "@/components/admin/ui/AdminConfirmDialog";
import { AdminDialog } from "@/components/admin/ui/AdminDialog";
import { AdminToast } from "@/components/admin/ui/AdminToast";
import { useAdminFeedback } from "@/components/admin/ui/useAdminFeedback";
import { useAdminTransition } from "@/components/admin/ui/useAdminTransition";
import { PLACE_NAME, ratesNotice, specialNotice, type Notice } from "@/lib/social-posts/messages";
import type { PlannedPost } from "@/lib/social-posts/planned";
import type { Place } from "@/lib/social-posts/run";
import cardStyles from "@/styles/admin/AdminCards.module.css";
import formStyles from "@/styles/admin/AdminForms.module.css";
import styles from "@/styles/admin/SocialPosts.module.css";

type Direction = "ir_au" | "au_ir";
type Shown = { title: string; preview: Preview; /** A special rate that starts from this preview. */ special?: { direction: Direction; rate: number } };
const DIRECTIONS: Direction[] = ["ir_au", "au_ir"];
const ROUTE: Record<Direction, string> = { ir_au: "Iran → Australia", au_ir: "Australia → Iran" };
const STORIES: Place[] = ["instagram", "facebook"];
const number = (value: number) => value.toLocaleString("en-AU");
const placeUrl = (place: Place, messageId: string) =>
  place === "telegram" ? `https://t.me/ZarmanEx/${messageId}` : place === "instagram" ? "https://www.instagram.com/stories/zarmanex/" : "https://www.facebook.com/ZarmanEx";
const sydney = (at: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", ...options }).format(new Date(at));
const longDate = (date: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T00:00:00Z`));
const daysLeft = (until: string, today: string) => Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000);

/** Something that needs a look. What is fine gets a tick, or nothing. */
const Note = ({ tone, children }: { tone: "warning" | "danger"; children: ReactNode }) =>
  <p className={styles.note} data-tone={tone}><AlertTriangle size={15} aria-hidden="true" /><span>{children}</span></p>;

/** The reason, after the name of the place unless it starts with it already. */
const because = (place: Place, error: string) => error.startsWith(PLACE_NAME[place]) ? error : `${PLACE_NAME[place]}: ${error}`;

/** Where something can be seen right now. The whole page says it this way. */
const Seen = ({ href, children }: { href?: string | null; children: ReactNode }) => <span className={styles.seen}>
  <Check size={14} strokeWidth={2.5} aria-label="On" />{href ? <a href={href} target="_blank" rel="noreferrer">{children}<ArrowUpRight size={13} aria-hidden="true" /></a> : children}
</span>;

function Row({ title, toggle, action, children }: { title: string; toggle: { on: boolean; disabled: boolean; set: (on: boolean) => void }; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <li className={styles.row}>
    <div><strong id={id}>{title}</strong><div className={styles.now}>{children}</div></div>
    {action}
    <label className={`${formStyles.switch} ${styles.switch}`}>
      <input type="checkbox" role="switch" className={formStyles.switchInput} aria-labelledby={id} checked={toggle.on} disabled={toggle.disabled} onChange={(event) => toggle.set(event.target.checked)} />
      <span className={formStyles.switchSlider} />
    </label>
  </li>;
}

/** The ticks of one daily post, and what went wrong with it. `idle` is said while it is nowhere yet. */
function DailyState({ posts, idle }: { posts: [Place, PostState | null][]; idle: string }) {
  const there = posts.filter(([, post]) => post?.status === "sent");
  const troubled = posts.filter(([, post]) => post && (post.status === "sending" || post.error));
  return <>
    {there.map(([place, post]) => <Seen key={place} href={post!.message_id && placeUrl(place, post!.message_id)}>{PLACE_NAME[place]}</Seen>)}
    {there.some(([, post]) => !post!.current) && <span>with earlier rates</span>}
    {!there.length && !troubled.length && <span>{idle}</span>}
    {troubled.map(([place, post]) => post!.status === "sending"
      ? <Note key={place} tone="warning">{PLACE_NAME[place]} did not confirm it. Look there before you post it again.</Note>
      : <Note key={place} tone="danger">{because(place, post!.error!)}</Note>)}
  </>;
}

function PreviewDialog({ shown, stories, posting, disabled, onPost, onClose }: { shown: Shown; stories: boolean; posting: boolean; disabled: boolean; onPost: () => void; onClose: () => void }) {
  const id = useId(), { title, preview, special } = shown;
  return <AdminDialog open onClose={onClose} dismissible={!posting} labelledBy={id} className={styles.dialog}>
    <header><h2 id={id}>{title}</h2><button type="button" onClick={onClose} disabled={posting} aria-label="Close" data-autofocus><X size={18} aria-hidden="true" /></button></header>
    <div className={styles.preview} data-stories={stories}>
      {/* eslint-disable @next/next/no-img-element -- drawn on the server a moment ago, nothing to optimise */}
      <figure><figcaption>Telegram</figcaption><img src={preview.image} alt={`${title}, Telegram post`} width={800} height={800} /><p lang="fa">{preview.caption}</p></figure>
      {stories && <figure><figcaption>Story</figcaption><img src={preview.story} alt={`${title}, story`} width={540} height={960} /></figure>}
      {/* eslint-enable @next/next/no-img-element */}
    </div>
    {special && <footer>
      <button type="button" className={formStyles.btnSecondary} onClick={onClose} disabled={posting}>Cancel</button>
      <button type="button" className={formStyles.btnPrimary} onClick={onPost} disabled={posting || disabled}>{posting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{posting ? "Posting…" : "Start and post"}</button>
    </footer>}
  </AdminDialog>;
}

function EndDialog({ rate, hasPosts, ending, onEnd, onClose }: { rate: number | undefined; hasPosts: boolean; ending: boolean; onEnd: (deletePosts: boolean) => void; onClose: () => void }) {
  const id = useId(), [deletePosts, setDeletePosts] = useState(false);
  return <AdminDialog open onClose={onClose} dismissible={!ending} labelledBy={id} className={`${styles.dialog} ${styles.small}`}>
    <header><h2 id={id}>End the special rate?</h2></header>
    <div className={styles.ask}>
      <p>The website goes back to {rate ? `${number(rate)} Toman` : "the day's rate"}.</p>
      {hasPosts && <label><input type="checkbox" checked={deletePosts} disabled={ending} onChange={(event) => setDeletePosts(event.target.checked)} />Also delete its posts</label>}
    </div>
    <footer>
      <button type="button" className={formStyles.btnSecondary} onClick={onClose} disabled={ending} data-autofocus>Cancel</button>
      <button type="button" className={formStyles.btnPrimary} onClick={() => onEnd(deletePosts)} disabled={ending}>{deletePosts ? "End and delete" : "End"}</button>
    </footer>
  </AdminDialog>;
}

function PlannedItem({ post, disabled, onRemove }: { post: PlannedPost; disabled: boolean; onRemove: () => void }) {
  const { status, error } = post, waiting = status === "planned" || status === "preparing";
  return <li className={styles.item}>
    <div>
      <strong>{sydney(post.publish_at, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</strong>
      <div className={styles.now}>
        {status === "published" ? <Seen href={post.permalink}>{PLACE_NAME[post.place]} {post.kind}</Seen>
          : <span>{PLACE_NAME[post.place]} <a href={post.media_url} target="_blank" rel="noreferrer">{post.kind}</a>{status === "publishing" && ", going out now"}{status === "cancelled" && ", removed"}</span>}
        {post.song?.title && <span>{post.song.title}</span>}
        {status === "unconfirmed" && <Note tone="warning">Not confirmed. Look there before you post it again.</Note>}
        {status === "failed" ? <Note tone="danger">Not posted. {error}</Note> : error && <Note tone="warning">{error}</Note>}
      </div>
      <p lang="fa" dir="rtl">{post.caption.split("\n")[0]}</p>
    </div>
    {waiting && <button type="button" className={styles.icon} onClick={onRemove} disabled={disabled} aria-label="Remove this post" title="Remove"><Trash2 size={16} aria-hidden="true" /></button>}
  </li>;
}

export function SocialPostsPanel() {
  const [state, setState] = useState<SocialPostsState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState<Direction>("ir_au");
  const [rate, setRate] = useState("");
  const [rateError, setRateError] = useState("");
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [posting, setPosting] = useState(false);
  const [ending, setEnding] = useState<Direction | null>(null);
  const [pending, start] = useAdminTransition();
  const { confirm, showToast, dialogProps, toastProps } = useAdminFeedback();

  const load = useCallback(async () => {
    const next = await getSocialPosts();
    if ("error" in next) setLoadError(next.error);
    else { setLoadError(""); setState(next); }
  }, []);
  useEffect(() => { start(load); }, [load, start]);

  const failed = (message: string) => showToast({ type: "error", message, duration: 10000 });
  const done = (message: string) => showToast({ type: "success", message });
  const tell = (notice: Notice | null) => showToast(notice ? { type: notice.tone, message: notice.text, duration: notice.tone === "success" ? undefined : 10000 } : { type: "warning", message: "Nothing needed to change." });

  if (loadError) return <div className={styles.stack}>
    <Note tone="danger">{loadError}</Note>
    <div><button type="button" className={formStyles.btnSecondary} onClick={() => start(load)} disabled={pending}>Try again</button></div>
  </div>;
  if (!state) return <p className={styles.loading} role="status"><Loader2 size={16} className="animate-spin" aria-hidden="true" />Loading…</p>;

  const { sticker, rates, switches, warning, site } = state;
  const ready = state.installed && state.live;
  const canPost = { telegram: ready && state.telegram.ok, stories: ready && state.meta.ok };
  /** An unusual price needs one yes, which then counts for every place that is switched on. */
  const waiting: Place[] = warning ? [
    ...(switches.rates && canPost.telegram ? ["telegram" as const] : []), ...(switches.stories && canPost.stories ? STORIES : []),
  ].filter((place) => state.rate[place]?.status !== "sent") : [];

  const live = DIRECTIONS.filter((way) => site[way] !== null);
  /** The posts about a special rate that is on the website now. It ends when new rates are saved, so a same one from another day is not it. */
  const about = (way: Direction) => state.specials.find(({ special, date }) => special.direction === way && special.rate === site[way] && (!rates || date === state.today));
  const postsOf = (way: Direction) => about(way)?.places ?? [];
  const earlier = state.specials.filter((item) => about(item.special.direction) !== item && item.places.some((post) => post.visible || post.status === "sending"));
  const open = DIRECTIONS.filter((way) => rates?.[way].open);
  const direction = open.includes(picked) ? picked : open[0] ?? picked;
  const day = rates?.[direction].rate;

  const toggle = (name: Switch, locked = false) => ({
    on: switches[name], disabled: pending || !state.installed || locked,
    set: (on: boolean) => start(async () => {
      const result = await setSocialPostSwitch(name, on);
      if (result.error) failed(result.error);
      await load();
    }),
  });
  const postRates = (places: Place[]) => start(async () => {
    const result = await postRatesNow({ places, approvedKey: state.ratesKey ?? "", retry: places.some((place) => state.rate[place]?.status === "sending") });
    if ("error" in result) failed(result.error); else tell(ratesNotice(result));
    await load();
  });
  const postSticker = () => start(async () => {
    const result = await postStickerNow({ retry: sticker?.status === "sending" });
    if ("error" in result) failed(result.error);
    else if (result.outcome === "sent") done("The date sticker is posted.");
    else failed(result.detail ?? "The sticker was not posted. Refresh and look again.");
    await load();
  });
  const showRates = () => start(async () => {
    const preview = await previewRates();
    if ("error" in preview) failed(preview.error); else setShown({ title: "Today's rates", preview });
  });
  const showSpecial = (event: FormEvent) => {
    event.preventDefault();
    const special = { direction, rate: Number(rate.replace(/\D/g, "")) };
    start(async () => {
      const preview = await previewSpecial(special.direction, special.rate);
      if ("error" in preview) setRateError(preview.error);
      else { setRateError(""); setShown({ title: `${ROUTE[special.direction]}, ${number(special.rate)} Toman`, preview, special }); }
    });
  };
  const startSpecial = ({ direction: way, rate: value }: NonNullable<Shown["special"]>) => {
    setPosting(true);
    start(async () => {
      try {
        const result = await announceSpecial(way, value);
        if ("error" in result) failed(result.error);
        else { tell(specialNotice(result)); setShown(null); setRate(""); setAdding(false); }
        await load();
      } finally { setPosting(false); }
    });
  };
  const sendAgain = (posts: SpecialPost["places"]) => start(async () => {
    const result = await resendSpecial(posts.filter((post) => post.status !== "sent").map(({ id }) => id));
    if ("error" in result) failed(result.error); else tell(specialNotice(result));
    await load();
  });
  const endSpecial = (way: Direction, deletePosts: boolean) => start(async () => {
    const result = deletePosts ? await removeSpecial(postsOf(way).map(({ id }) => id), true) : await endSiteSpecial(way);
    if (result.error) failed(result.error); else done(deletePosts ? "The special rate has ended and its posts are deleted." : "The special rate has ended.");
    setEnding(null);
    await load();
  });
  const deletePosts = ({ places }: SpecialPost) => confirm({
    title: "Delete these posts?",
    message: `They disappear from ${new Intl.ListFormat("en-AU").format(places.filter((post) => post.visible).map((post) => PLACE_NAME[post.place]))}. This cannot be undone.`,
    confirmLabel: "Delete", variant: "danger",
    onConfirm: async () => {
      const result = await removeSpecial(places.map(({ id }) => id));
      if (result.error) failed(result.error); else done("The posts are deleted.");
      await load();
    },
  });
  const removePlanned = (post: PlannedPost) => confirm({
    title: "Remove this post?",
    message: `It will not go out on ${PLACE_NAME[post.place]}.`,
    confirmLabel: "Remove", variant: "danger",
    onConfirm: async () => {
      const result = await cancelPlanned(post.id);
      if (result.error) failed(result.error); else done("The post is removed.");
      await load();
    },
  });

  const small = `${formStyles.btnSecondary} ${formStyles.btnSecondaryCompact}`;
  /** A button only where something is left to do by hand. */
  const ratesAction = (places: Place[], allowed: boolean) => {
    const left = places.filter((place) => { const post = state.rate[place]; return post?.status !== "sent" || !post.current || post.error; });
    if (!allowed || !rates || !left.length || left.every((place) => waiting.includes(place))) return null;
    return <button type="button" className={small} onClick={() => postRates(left)} disabled={pending}>{left.every((place) => state.rate[place]?.status === "sent") ? "Update" : "Post"}</button>;
  };
  const ratesIdle = (on: boolean, places: Place[]) => !rates ? "When you save today's rates"
    : places.some((place) => waiting.includes(place)) ? "Waiting for your yes"
    : on && places.includes("telegram") && switches.sticker && !state.stickerDue ? "At 9:00 am" : "Not posted";
  const seen = (posts: SpecialPost["places"]) => posts.filter((post) => post.visible).map((post) => <Seen key={post.id} href={post.messageId && placeUrl(post.place, post.messageId)}>{PLACE_NAME[post.place]}</Seen>);

  return <div className={styles.stack}>
    {!state.installed && <Note tone="warning">The database update for this page (migration 85) is not installed yet, so nothing can be posted.</Note>}
    {!site.installed && <Note tone="warning">The database update for special rates (migration 87) is not installed yet.</Note>}
    {!state.live && <Note tone="warning">This is a test copy. Only the live site can post.</Note>}
    {!state.telegram.ok && <Note tone="danger">{state.telegram.detail}</Note>}
    {!state.meta.ok && <Note tone={switches.stories ? "danger" : "warning"}>{state.meta.detail}</Note>}

    <div className={styles.layout}>
      <section className={`${cardStyles.panel} ${styles.card}`} aria-labelledby="social-special">
        <header>
          <h3 id="social-special">Special rate</h3>
          {live.length > 0 && open.length > 0 && <button type="button" className={small} onClick={() => { setAdding(!adding); setRate(""); setRateError(""); }} disabled={pending}>{adding ? "Cancel" : "New rate"}</button>}
        </header>
        {live.map((way) => {
          const posts = postsOf(way), missing = posts.filter((post) => post.status !== "sent");
          return <div key={way} className={styles.live}>
            <div>
              <p className={styles.price}>{number(site[way]!)} <small>Toman</small></p>
              <p className={styles.route}>{ROUTE[way]}, until the next daily rate</p>
            </div>
            {state.live && <button type="button" className={small} onClick={() => setEnding(way)} disabled={pending}>End</button>}
            <div className={styles.now}><Seen href="/fa/rates">Website</Seen>{seen(posts)}</div>
            {missing.length > 0 && <div className={styles.again}>
              <div>{missing.map((post) => post.status === "sending"
                ? <Note key={post.id} tone="warning">{PLACE_NAME[post.place]} did not confirm it. Look there; if it is missing, send it again.</Note>
                : <Note key={post.id} tone="danger">{because(post.place, post.error ?? "not posted.")}</Note>)}</div>
              {state.live && <button type="button" className={small} onClick={() => sendAgain(posts)} disabled={pending}>Send again</button>}
            </div>}
          </div>;
        })}
        {!rates ? !live.length && <p className={styles.empty}><a href="#platform">Save today&apos;s rates</a> first.</p>
          : !open.length ? !live.length && <p className={styles.empty}>Both directions are off.</p>
          : (!live.length || adding) && <form className={styles.form} onSubmit={showSpecial}>
            <fieldset className={styles.directions} aria-label="Direction">
              {DIRECTIONS.map((way) => <label key={way}>
                <input type="radio" name="special-direction" value={way} checked={direction === way} disabled={!rates[way].open} onChange={() => { setPicked(way); setRateError(""); }} />
                {ROUTE[way]}<span>{rates[way].open ? `Today ${number(rates[way].rate)}` : "Off"}</span>
              </label>)}
            </fieldset>
            <div className={styles.entry}>
              <div className={styles.amount}>
                <input id="special-rate" className={formStyles.input} inputMode="numeric" autoComplete="off" placeholder={day ? `e.g. ${number(day + (direction === "ir_au" ? -1500 : 1500))}` : undefined} value={rate}
                  aria-label="Special rate in Toman" aria-invalid={Boolean(rateError)} aria-describedby={rateError ? "special-rate-error" : undefined}
                  onChange={(event) => { const digits = event.target.value.replace(/\D/g, "").slice(0, 7); setRate(digits && number(Number(digits))); setRateError(""); }} />
                <span aria-hidden="true">Toman</span>
              </div>
              <button type="submit" className={formStyles.btnPrimary} disabled={pending || !rate}>Preview</button>
            </div>
            {rateError && <span id="special-rate-error" className={formStyles.errorText} role="alert">{rateError}</span>}
          </form>}
        {earlier.length > 0 && <details className={styles.earlier}>
          <summary>Earlier</summary>
          <ul>{earlier.map((item) => <li key={item.places[0].id} className={styles.item}>
            <div>
              <strong>{number(item.special.rate)}</strong>
              <div className={styles.now}><span>{ROUTE[item.special.direction]}, {sydney(item.at, { day: "numeric", month: "short" })}</span>{seen(item.places)}</div>
              {item.places.filter((post) => post.status === "sending").map((post) => <Note key={post.id} tone="warning">{PLACE_NAME[post.place]} did not confirm it. Look there.</Note>)}
            </div>
            {state.live && item.places.some((post) => post.visible) && <button type="button" className={styles.icon} onClick={() => deletePosts(item)} disabled={pending} aria-label={`Delete the posts about ${number(item.special.rate)}`} title="Delete"><Trash2 size={16} aria-hidden="true" /></button>}
          </li>)}</ul>
        </details>}
      </section>

      <section className={`${cardStyles.panel} ${styles.card}`} aria-labelledby="social-daily">
        <header>
          <h3 id="social-daily">Automatic posts</h3>
          {rates && <button type="button" className={small} onClick={showRates} disabled={pending}>Preview</button>}
        </header>
        <ul>
          <Row title="Date sticker" toggle={toggle("sticker")}
            action={canPost.telegram && sticker?.status !== "sent" && (state.stickerDue || !switches.sticker || sticker?.error) ? <button type="button" className={small} onClick={postSticker} disabled={pending}>Post</button> : null}>
            <DailyState posts={[["telegram", sticker]]} idle={switches.sticker && !state.stickerDue ? "At 9:00 am" : "Not posted"} />
          </Row>
          <Row title="Rate post" toggle={toggle("rates")} action={ratesAction(["telegram"], canPost.telegram)}>
            <DailyState posts={[["telegram", state.rate.telegram]]} idle={ratesIdle(switches.rates, ["telegram"])} />
          </Row>
          <Row title="Rate stories" toggle={toggle("stories", !state.meta.ok && !switches.stories)} action={ratesAction(STORIES, canPost.stories)}>
            <DailyState posts={STORIES.map((place) => [place, state.rate[place]])} idle={ratesIdle(switches.stories, STORIES)} />
          </Row>
        </ul>
        {waiting.length > 0 && <div className={styles.again}>
          <Note tone="warning">{warning}</Note>
          <button type="button" className={`${formStyles.btnPrimary} ${formStyles.btnSecondaryCompact}`} onClick={() => postRates(waiting)} disabled={pending}>Post anyway</button>
        </div>}
        {state.stickersUntil && daysLeft(state.stickersUntil, state.today) < 30 && <Note tone="warning">Stickers are ready until {longDate(state.stickersUntil)}. Ask for the next ones before then.</Note>}
      </section>

      {state.planned.length > 0 && <section className={`${cardStyles.panel} ${styles.card} ${styles.wide}`} aria-labelledby="social-planned">
        <header><h3 id="social-planned">Planned posts</h3></header>
        <ul>{state.planned.map((post) => <PlannedItem key={post.id} post={post} disabled={pending} onRemove={() => removePlanned(post)} />)}</ul>
      </section>}
    </div>

    {shown && <PreviewDialog shown={shown} stories={!shown.special || switches.stories} posting={posting} disabled={pending || !canPost.telegram || !site.installed} onPost={() => shown.special && startSpecial(shown.special)} onClose={() => setShown(null)} />}
    {ending && <EndDialog rate={rates?.[ending].rate} hasPosts={postsOf(ending).some((post) => post.visible)} ending={pending} onEnd={(remove) => endSpecial(ending, remove)} onClose={() => setEnding(null)} />}
    <AdminConfirmDialog {...dialogProps} />
    <AdminToast {...toastProps} />
  </div>;
}

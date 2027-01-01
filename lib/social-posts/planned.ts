import { NotSent } from "./run";

/**
 * Photos and reels for the Instagram profile and the Facebook page, each with its own time. A
 * post is a row in planned_posts, put there once Pezhman has approved it. The database calls the
 * site every minute while there is work (migration 86), and each call moves a post on:
 * planned, preparing (the network fetches the file, nobody sees it), publishing, published.
 */
export type PlannedPlace = "instagram" | "facebook";
/** Named by title and artist until the site has looked up Instagram's own id. Volumes are 1 to 100. */
export type Song = { id?: string; title?: string; artist?: string; song_volume?: number; video_volume?: number };
export type PlannedStatus = "planned" | "preparing" | "publishing" | "published" | "unconfirmed" | "failed" | "cancelled";
export type PlannedPost = {
  id: string; place: PlannedPlace; kind: "photo" | "reel"; media_url: string; cover_url: string | null; caption: string;
  song: Song | null; publish_at: string; status: PlannedStatus;
  /** What the network calls the file while it is being prepared. */
  container_id: string | null;
  post_id: string | null; permalink: string | null; error: string | null; updated_at: string;
};
export type PlannedPatch = Partial<Pick<PlannedPost, "status" | "song" | "container_id" | "post_id" | "permalink" | "error">>;

/** One network. Until `publish` nobody can see anything, so an error before it is never a doubtful one. */
export type Publisher = {
  /** Null: this kind of post needs no preparation. */
  prepare(post: PlannedPost): Promise<string | null>;
  /** True once the prepared file can be published. */
  prepared(post: PlannedPost): Promise<boolean>;
  /** `live: false` when the network still has to finish it. */
  publish(post: PlannedPost): Promise<{ postId: string; live: boolean }>;
  live(post: PlannedPost): Promise<boolean>;
  permalink(postId: string): Promise<string>;
};
export type PlannedDeps = {
  now(): Date;
  canPost(): boolean;
  due(before: Date): Promise<PlannedPost[]>;
  /** Changes the row only if it is still in the state it was read in. Null: another call was first. */
  move(post: PlannedPost, patch: PlannedPatch): Promise<PlannedPost | null>;
  findSong(song: Song): Promise<Song>;
  publishers: Record<PlannedPlace, Publisher>;
};

const MINUTE = 60_000;
/** The file is handed over this long before its time, so the post itself is punctual. */
export const PREPARE_AHEAD_MS = 10 * MINUTE;
/** A post that could not go out within this time is not published at some odd hour. */
export const TOO_LATE_MS = 60 * MINUTE;
/** A call that has not answered for this long has died. */
const STUCK_AFTER_MS = 3 * MINUTE;
const CONFIRM_WITHIN_MS = 30 * MINUTE;

const messageOf = (error: unknown) => error instanceof Error ? error.message : "Unknown error";

/** One step for one post. Null when there is nothing to do now. */
export async function advance(deps: PlannedDeps, post: PlannedPost): Promise<PlannedPost | null> {
  const now = deps.now().getTime(), due = Date.parse(post.publish_at), age = now - Date.parse(post.updated_at);
  const network = deps.publishers[post.place];
  const fail = (error: string) => deps.move(post, { status: "failed", error });
  const late = now > due + TOO_LATE_MS;

  if (post.status === "planned") {
    if (late) return fail(post.error ?? "Its time passed before it could be posted.");
    if (post.song && !post.song.id) {
      try {
        return await deps.move(post, { song: await deps.findSong(post.song), error: null });
      } catch (error) {
        if (error instanceof NotSent) return fail(error.message);
        await deps.move(post, { error: messageOf(error) });
        return null;
      }
    }
    if (now < due - PREPARE_AHEAD_MS) return null;
    const claimed = await deps.move(post, { status: "preparing", container_id: null, error: null });
    if (!claimed) return null;
    try {
      // An empty id is a post that needs no preparation; null means the answer never came.
      return await deps.move(claimed, { container_id: await network.prepare(claimed) ?? "" });
    } catch (error) {
      if (error instanceof NotSent) return deps.move(claimed, { status: "failed", error: error.message });
      await deps.move(claimed, { status: "planned", error: messageOf(error) });
      return null;
    }
  }

  if (post.status === "preparing") {
    if (late) return fail(post.error ?? "The network did not get the file ready in time.");
    if (post.container_id === null) return age > STUCK_AFTER_MS ? deps.move(post, { status: "planned" }) : null;
    if (now < due) return null;
    try {
      if (!(await network.prepared(post))) return null;
    } catch (error) {
      return error instanceof NotSent ? fail(error.message) : null;
    }
    const claimed = await deps.move(post, { status: "publishing" });
    if (!claimed) return null;
    try {
      const { postId, live } = await network.publish(claimed);
      return await deps.move(claimed, live
        ? { status: "published", post_id: postId, permalink: await network.permalink(postId).catch(() => null), error: null }
        : { post_id: postId });
    } catch (error) {
      // After an unclear answer it may well be out there, so it is never sent again by itself.
      return deps.move(claimed, { status: error instanceof NotSent ? "failed" : "unconfirmed", error: messageOf(error) });
    }
  }

  if (post.status === "publishing") {
    if (!post.post_id) return age > STUCK_AFTER_MS ? deps.move(post, { status: "unconfirmed", error: "The site lost the answer." }) : null;
    try {
      if (await network.live(post)) return await deps.move(post, { status: "published", permalink: await network.permalink(post.post_id).catch(() => null), error: null });
    } catch (error) {
      if (error instanceof NotSent) return fail(error.message);
    }
    return age > CONFIRM_WITHIN_MS ? deps.move(post, { status: "unconfirmed", error: "The network took the post but did not say that it is visible." }) : null;
  }
  return null;
}

/** Every post that has something to do, each as far as it can go now. */
export async function runPlannedPosts(deps: PlannedDeps): Promise<Partial<Record<PlannedStatus, number>>> {
  if (!deps.canPost()) return {};
  const counts: Partial<Record<PlannedStatus, number>> = {};
  const posts = await deps.due(new Date(deps.now().getTime() + PREPARE_AHEAD_MS));
  await Promise.all(posts.map(async (first) => {
    let post = first;
    try {
      for (let next = await advance(deps, post); next; next = await advance(deps, post)) post = next;
    } catch (error) { console.error("[planned posts]", first.id, error); }
    counts[post.status] = (counts[post.status] ?? 0) + 1;
  }));
  return counts;
}

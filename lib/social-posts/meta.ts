import "server-only";
import { chooseSong, type FoundSong } from "./song";
import { NotSent } from "./run";
import type { PlannedPost, Publisher, Song } from "./planned";

/**
 * Stories, photos and reels on the Facebook page and its Instagram account, straight through
 * Meta's own API.
 * One token is enough (META_ACCESS_TOKEN): it belongs to our own Meta app, which needs no app
 * review for our own accounts. The page's token and the Instagram account are looked up with it.
 */
const VERSION = "v26.0";
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const PAGE_ID = process.env.FACEBOOK_PAGE_ID?.trim() || "1213546311835244";

const token = () => process.env.META_ACCESS_TOKEN?.trim() || "";
export const metaConfigured = () => Boolean(token());

type Fields = Record<string, string>;
async function graph<T>(method: "GET" | "POST" | "DELETE", path: string, accessToken: string, fields: Fields = {}, photo?: Buffer): Promise<T> {
  if (!accessToken) throw new NotSent("Instagram and Facebook are not connected yet (META_ACCESS_TOKEN is missing in Vercel).");
  const url = new URL(`${GRAPH}/${path}`);
  let body: FormData | undefined;
  if (method === "POST") {
    body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    if (photo) body.set("source", new Blob([new Uint8Array(photo)], { type: "image/jpeg" }), "story.jpg");
  } else for (const [key, value] of Object.entries(fields)) url.searchParams.set(key, value);
  const response = await fetch(url, { method, body, headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  const reply = await response.json().catch(() => null) as (T & { error?: { message?: string; error_user_msg?: string } }) | null;
  const problem = reply?.error && (reply.error.error_user_msg || reply.error.message);
  // A clear "no" means nothing was posted; a server error or an unreadable answer leaves that open.
  if (problem && response.status < 500) throw new NotSent(problem);
  if (!response.ok || !reply || problem) throw new Error(`Meta did not confirm (${response.status}).`);
  return reply;
}

type Accounts = { pageToken: string; pageName: string; instagram: { id: string; username: string } | null };
async function accounts(): Promise<Accounts> {
  const page = await graph<{ name: string; access_token?: string; instagram_business_account?: { id: string; username: string } }>(
    "GET", PAGE_ID, token(), { fields: "name,access_token,instagram_business_account{id,username}" });
  return { pageToken: page.access_token || token(), pageName: page.name, instagram: page.instagram_business_account ?? null };
}

const instagramAccount = async () => {
  const { instagram } = await accounts();
  if (!instagram) throw new NotSent("No Instagram business account is linked to the Facebook page.");
  return instagram;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Instagram fetches the picture itself, so it needs a public address. */
export async function postInstagramStory(imageUrl: string): Promise<string> {
  const instagram = await instagramAccount();
  const container = await graph<{ id: string }>("POST", `${instagram.id}/media`, token(), { image_url: imageUrl, media_type: "STORIES" })
    // Preparing a story shows nothing to anyone, so any failure here is a clear one.
    .catch((error: Error) => { throw new NotSent(error.message); });
  for (let attempt = 0; attempt < 15; attempt++) {
    const { status_code: status } = await graph<{ status_code: string }>("GET", container.id, token(), { fields: "status_code" })
      .catch(() => ({ status_code: "IN_PROGRESS" }));
    if (status === "FINISHED") return (await graph<{ id: string }>("POST", `${instagram.id}/media_publish`, token(), { creation_id: container.id })).id;
    if (status !== "IN_PROGRESS") throw new NotSent(`Instagram could not use the picture (${status}).`);
    await wait(2_000);
  }
  throw new NotSent("Instagram took too long to prepare the picture.");
}

/** Answers with the photo's id, which is also what taking the story down needs. */
export async function postFacebookStory(image: Buffer): Promise<string> {
  const { pageToken } = await accounts();
  const photo = await graph<{ id: string }>("POST", `${PAGE_ID}/photos`, pageToken, { published: "false" }, image)
    .catch((error: Error) => { throw new NotSent(error.message); });
  await graph("POST", `${PAGE_ID}/photo_stories`, pageToken, { photo_id: photo.id });
  return photo.id;
}

export const deleteInstagramStory = (id: string) => graph("DELETE", id, token());
export const deleteFacebookStory = async (id: string) => graph("DELETE", id, (await accounts()).pageToken);

/** Whether stories can go out, for the admin page. */
export async function metaConnection(): Promise<{ ok: boolean; detail: string }> {
  if (!metaConfigured()) return { ok: false, detail: "Instagram and Facebook are not connected yet." };
  try {
    const { pageName, instagram } = await accounts();
    return instagram
      ? { ok: true, detail: `Connected to @${instagram.username} on Instagram and ${pageName} on Facebook.` }
      : { ok: false, detail: `${pageName} is connected, but no Instagram business account is linked to it.` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Meta did not answer." };
  }
}

/** Asking how far a file is changes nothing, so a refused question is simply asked again. */
async function ask<T>(id: string, accessToken: string, fields: string) {
  return graph<T>("GET", id, accessToken, { fields }).catch((error: Error) => { throw new Error(error.message); });
}

/** Looking up the accounts comes before the post itself: if that fails, nothing went out. */
const beforePosting = <T,>(lookup: Promise<T>) => lookup.catch((error: Error) => { throw new NotSent(error.message); });

/** Photos and reels on the profile. Instagram fetches the files itself: pictures must be JPEG. */
export const instagramPublisher: Publisher = {
  async prepare({ kind, media_url, cover_url, caption, song }) {
    const fields: Fields = kind === "photo" ? { image_url: media_url, caption } : { media_type: "REELS", video_url: media_url, caption, share_to_feed: "true" };
    if (cover_url) fields.cover_url = cover_url;
    if (song?.id) fields.audio_configuration = JSON.stringify({ audio_id: song.id, audio_volume: song.song_volume ?? 100, video_volume: song.video_volume ?? 100 });
    return (await graph<{ id: string }>("POST", `${(await instagramAccount()).id}/media`, token(), fields)).id;
  },
  async prepared({ container_id }) {
    const { status_code: state, status } = await ask<{ status_code: string; status?: string }>(container_id!, token(), "status_code,status");
    if (state === "ERROR" || state === "EXPIRED") throw new NotSent(`Instagram could not use the file: ${status || state}`);
    return state === "FINISHED";
  },
  async publish({ container_id }) {
    const { id } = await beforePosting(instagramAccount());
    return { postId: (await graph<{ id: string }>("POST", `${id}/media_publish`, token(), { creation_id: container_id! })).id, live: true };
  },
  live: async () => true,
  permalink: async (id) => (await ask<{ permalink: string }>(id, token(), "permalink")).permalink,
};

type Phase = { status?: string; error?: { message?: string }; errors?: { message?: string }[] };
type VideoStatus = { video_status?: string; uploading_phase?: Phase; processing_phase?: Phase; publishing_phase?: Phase };
async function videoStatus(id: string): Promise<VideoStatus> {
  const { status } = await ask<{ status: VideoStatus }>(id, (await accounts()).pageToken, "status");
  for (const phase of [status.uploading_phase, status.processing_phase, status.publishing_phase]) {
    const problem = phase?.error?.message ?? phase?.errors?.[0]?.message;
    if (problem || phase?.status === "error") throw new NotSent(`Facebook could not use the video: ${problem ?? "no reason given"}`);
  }
  if (status.video_status === "error") throw new NotSent("Facebook could not use the video.");
  return status;
}

/** A photo goes out in one call. A reel is fetched first, then published, then processed once more. */
export const facebookPublisher: Publisher = {
  async prepare({ kind, media_url }) {
    if (kind === "photo") return null;
    const { pageToken } = await accounts();
    const { video_id } = await graph<{ video_id: string }>("POST", `${PAGE_ID}/video_reels`, pageToken, { upload_phase: "start" });
    const response = await fetch(`https://rupload.facebook.com/video-upload/${VERSION}/${video_id}`, {
      method: "POST", headers: { Authorization: `OAuth ${pageToken}`, file_url: media_url }, cache: "no-store", signal: AbortSignal.timeout(30_000),
    });
    const reply = await response.json().catch(() => null) as { success?: boolean; debug_info?: { message?: string } } | null;
    if (!response.ok || !reply?.success) throw new Error(`Facebook did not take the video: ${reply?.debug_info?.message ?? response.status}`);
    return video_id;
  },
  prepared: async ({ kind, container_id }) => kind === "photo" || (await videoStatus(container_id!)).uploading_phase?.status === "complete",
  async publish({ kind, media_url, caption, container_id }: PlannedPost) {
    const { pageToken } = await beforePosting(accounts());
    if (kind === "photo") {
      const photo = await graph<{ id: string; post_id?: string }>("POST", `${PAGE_ID}/photos`, pageToken, { url: media_url, caption });
      return { postId: photo.post_id ?? photo.id, live: true };
    }
    await graph("POST", `${PAGE_ID}/video_reels`, pageToken, { upload_phase: "finish", video_id: container_id!, video_state: "PUBLISHED", description: caption });
    return { postId: container_id!, live: false };
  },
  live: async ({ post_id }) => (await videoStatus(post_id!)).publishing_phase?.status === "complete",
  permalink: async (id) => `https://www.facebook.com/${id.includes("_") ? id : `reel/${id}`}`,
};

/** Looks a song up in the part of Instagram's library that may be used from outside the app. */
export async function findSong(song: Song): Promise<Song> {
  const { id } = await instagramAccount();
  const search = async (words: string) => {
    const { audio } = await graph<{ audio?: FoundSong[] }>("GET", "ig_audio", token(), { audio_type: "music", user_id: id, search_query: words });
    // An answer in another shape must not read as "this song is not there".
    if (!audio) throw new Error("Instagram answered the song search in a way the site does not know.");
    return audio;
  };
  const found = (await Promise.all([search(`${song.title} ${song.artist}`), search(song.title ?? "")])).flat();
  return chooseSong(song, [...new Map(found.map((one) => [one.audio_id, one])).values()]);
}

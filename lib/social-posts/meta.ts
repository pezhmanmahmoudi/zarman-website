import "server-only";
import { NotSent } from "./run";

/**
 * Stories on the Facebook page and its Instagram account, straight through Meta's own API.
 * One token is enough (META_ACCESS_TOKEN): it belongs to our own Meta app, which needs no app
 * review for our own accounts. The page's token and the Instagram account are looked up with it.
 */
const GRAPH = "https://graph.facebook.com/v26.0";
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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Instagram fetches the picture itself, so it needs a public address. */
export async function postInstagramStory(imageUrl: string): Promise<string> {
  const { instagram } = await accounts();
  if (!instagram) throw new NotSent("No Instagram business account is linked to the Facebook page.");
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

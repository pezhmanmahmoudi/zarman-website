import "server-only";
import { facebookPublisher, findSong, instagramPublisher } from "./meta";
import type { PlannedDeps, PlannedPost } from "./planned";
import { canPostFromHere, channelDb } from "./store";

const COLUMNS = "id,place,kind,media_url,cover_url,caption,song,publish_at,status,container_id,post_id,permalink,error,updated_at";
const NOT_INSTALLED = ["42P01", "PGRST205"]; // no such table: migration 86 is still to come

export const plannedDeps: PlannedDeps = {
  now: () => new Date(),
  canPost: canPostFromHere,
  async due(before) {
    const { data, error } = await channelDb().from("planned_posts").select(COLUMNS).in("status", ["planned", "preparing", "publishing"]).order("publish_at").limit(100);
    if (error && NOT_INSTALLED.includes(error.code)) return [];
    if (error) throw error;
    // A song is looked up as soon as the post is planned, so a wrong name shows up early.
    return (data as PlannedPost[]).filter(({ status, publish_at, song }) => status !== "planned" || Date.parse(publish_at) <= before.getTime() || (song !== null && !song.id));
  },
  async move(post, patch) {
    const { data, error } = await channelDb().from("planned_posts").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", post.id).eq("status", post.status).eq("updated_at", post.updated_at).select(COLUMNS).maybeSingle();
    if (error) throw error;
    return data as PlannedPost | null;
  },
  findSong,
  publishers: { instagram: instagramPublisher, facebook: facebookPublisher },
};

/** What is still to come, the next one first, then what went out or went wrong lately. */
export async function listPlannedPosts(): Promise<PlannedPost[]> {
  const lately = new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString();
  const { data, error } = await channelDb().from("planned_posts").select(COLUMNS).neq("status", "cancelled").gte("publish_at", lately)
    .order("publish_at", { ascending: false }).limit(30);
  if (error && NOT_INSTALLED.includes(error.code)) return [];
  if (error) throw error;
  const posts = data as PlannedPost[], toCome = ({ status }: PlannedPost) => ["planned", "preparing", "publishing"].includes(status);
  return [...posts.filter(toCome).reverse(), ...posts.filter((post) => !toCome(post))];
}

/** False when it is already on its way out. */
export async function cancelPlannedPost(id: string): Promise<boolean> {
  const { data, error } = await channelDb().from("planned_posts").update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id).in("status", ["planned", "preparing"]).select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

import { NextResponse, type NextRequest } from "next/server";
import { renderRateStory, renderSpecialStory } from "@/lib/social-posts/images";
import { readStory } from "@/lib/social-posts/story-link";

// The story picture Instagram fetches while a story is being posted. Only addresses the site
// signed itself are drawn (lib/social-posts/story-link.ts).
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const story = readStory(searchParams.get("d"), searchParams.get("s"), process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
  if (!story) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const image = "special" in story ? await renderSpecialStory(story.special) : await renderRateStory(story.rates, story.date);
  return new NextResponse(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" } });
}

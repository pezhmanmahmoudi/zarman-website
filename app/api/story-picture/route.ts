import { NextResponse, type NextRequest } from "next/server";
import { renderRateImage, renderRateStory, renderSpecialImage, renderSpecialStory } from "@/lib/social-posts/images";
import { readPicture } from "@/lib/social-posts/story-link";

// The picture Instagram or Telegram fetches while it is being posted. Only addresses the site
// signed itself are drawn (lib/social-posts/story-link.ts).
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const picture = readPicture(searchParams.get("d"), searchParams.get("s"), process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
  if (!picture) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const image = await ("square" in picture
    ? "special" in picture ? renderSpecialImage(picture.special) : renderRateImage(picture.rates)
    : "special" in picture ? renderSpecialStory(picture.special) : renderRateStory(picture.rates, picture.date));
  return new NextResponse(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" } });
}

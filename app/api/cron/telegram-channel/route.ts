import { NextResponse } from "next/server";
import { morningRun } from "@/lib/social-posts/run";
import { channelDeps } from "@/lib/social-posts/store";

// The Telegram channel's morning call: the date sticker at 9:00 Sydney, then any rates saved
// before it. The database calls it at 9:00 sharp (migration 85); the two Vercel cron jobs in
// vercel.json are the back-up. It needs no secret: a call outside the morning does nothing, and
// one inside it can only bring out the day's own post, which the database allows once.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { sticker, rates } = await morningRun(channelDeps("telegram"));
    console.info("[telegram channel morning]", sticker, rates);
    return NextResponse.json({ sticker: sticker.outcome, rates: rates.outcome }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[telegram channel morning]", error);
    return NextResponse.json({ error: "Not finished" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

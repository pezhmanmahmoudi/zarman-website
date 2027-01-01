import { NextResponse } from "next/server";
import { runPlannedPosts } from "@/lib/social-posts/planned";
import { plannedDeps } from "@/lib/social-posts/planned-store";

// Moves the planned Instagram and Facebook posts on. The database calls it every minute while a
// post has something to do (migration 86). It needs no secret: a call only carries out what is
// already planned for now, and the database lets each post go out once.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json(await runPlannedPosts(plannedDeps), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[planned posts]", error);
    return NextResponse.json({ error: "Not finished" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

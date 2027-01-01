import { createHmac, timingSafeEqual } from "node:crypto";
import type { ChannelRates, SpecialRate } from "./images";

/**
 * The public address of a story picture, for Instagram to fetch. The address carries the numbers
 * and a signature, so the site draws only pictures it asked for itself and stores nothing.
 */
export type Story = { rates: ChannelRates; date: string } | { special: SpecialRate };

const sign = (data: string, secret: string) => createHmac("sha256", `story-picture:${secret}`).update(data).digest("base64url");

export function storyPath(story: Story, secret: string) {
  const data = Buffer.from(JSON.stringify(story)).toString("base64url");
  return `/api/story-picture?d=${data}&s=${sign(data, secret)}`;
}

export function readStory(data: string | null, signature: string | null, secret: string): Story | null {
  if (!data || !signature || !secret) return null;
  const expected = Buffer.from(sign(data, secret)), given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as Story;
}

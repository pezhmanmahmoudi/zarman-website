import type { Place, PlaceResult } from "./run";

export type Notice = { tone: "success" | "warning"; text: string };
export const PLACE_NAME: Record<Place, string> = { telegram: "Telegram", instagram: "Instagram", facebook: "Facebook" };

const names = (results: PlaceResult[]) => new Intl.ListFormat("en-AU").format(results.map(({ place }) => PLACE_NAME[place]));

/** What happened to the day's rates in each place, in one notice. Null: nothing worth saying. */
export function ratesNotice(results: PlaceResult[], storiesFollow = false): Notice | null {
  const having = (...outcomes: PlaceResult["outcome"][]) => results.filter(({ outcome }) => outcomes.includes(outcome));
  const good: string[] = [], bad: string[] = [];
  const held = having("held"), closed = having("closed");
  if (held.length) bad.push(`Not posted yet. ${held[0].detail} If it is right, post it from the Social posts tab.`);
  if (closed.length) bad.push("Nothing posted: both directions are switched off.");
  for (const { place, detail } of having("failed")) bad.push(`${PLACE_NAME[place]} did not take the post: ${detail}`);
  const unclear = having("unconfirmed");
  if (unclear.length) bad.push(`${names(unclear)} did not confirm the post. Look there, then open the Social posts tab.`);
  const sent = having("sent"), updated = having("updated");
  if (sent.length) good.push(`Today's rates are posted on ${names(sent)}.`);
  if (updated.length) good.push(`The new rates are on ${names(updated)}.`);
  if (having("posted").length) good.push("Today's rates were already posted, so this change was not announced.");
  if (having("waiting").length) good.push("Telegram gets these rates at 9:00 am, right after the date sticker.");
  if (storiesFollow && !held.length && !closed.length) good.push("The Instagram and Facebook stories follow in a minute.");
  const text = [...good, ...bad].join(" ");
  return text ? { tone: bad.length ? "warning" : "success", text } : null;
}

/** What happened to a special rate in each place, once it is on the website. */
export function specialNotice(results: PlaceResult[]): Notice {
  const having = (outcome: PlaceResult["outcome"]) => results.filter((result) => result.outcome === outcome);
  const good = ["The website now uses the special rate."], bad: string[] = [];
  const sent = having("sent"), there = having("unchanged"), unclear = having("unconfirmed");
  if (sent.length) good.push(`It is announced on ${names(sent)}.`);
  if (there.length) good.push(`It was already announced on ${names(there)} today.`);
  for (const { place, detail } of having("failed")) bad.push(`${PLACE_NAME[place]} did not take it: ${detail}`);
  if (unclear.length) bad.push(`${names(unclear)} did not confirm it. Look there before trying again.`);
  if (having("no_rate").length) bad.push("Save today's rates first.");
  return { tone: bad.length ? "warning" : "success", text: [...good, ...bad].join(" ") };
}

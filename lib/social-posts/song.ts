import { NotSent } from "./run";
import type { Song } from "./planned";

/** A song as Instagram's library answers it. */
export type FoundSong = { audio_id: string; title?: string | null; display_artist?: string | null };

const plain = (text?: string | null) => (text ?? "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const named = ({ title, display_artist }: FoundSong) => `${title ?? "?"}, ${display_artist ?? "?"}`;

/**
 * The song that was asked for, never a similar one: the artist must fit, and the title must be the
 * same or the same with an addition ("The Return" finds "The Return (feat. DOSE)").
 */
export function chooseSong(song: Song, found: FoundSong[]): Song {
  const title = plain(song.title), artist = plain(song.artist);
  const byArtist = found.filter(({ display_artist }) => plain(display_artist).includes(artist));
  const match = byArtist.find((one) => plain(one.title) === title) ?? byArtist.find((one) => plain(one.title).startsWith(`${title} `));
  if (!match) {
    const others = found.slice(0, 5).map((one) => `${named(one)} (${one.audio_id})`).join("; ");
    throw new NotSent(`Instagram does not offer "${song.title}" by ${song.artist}. ${others ? `It offers: ${others}` : "It found nothing like it."}`);
  }
  return { ...song, id: match.audio_id, title: match.title ?? song.title, artist: match.display_artist ?? song.artist };
}

/**
 * Notes: the person marks a stretch of the film, tags it, says what they think. Saved to .film/aicut-notes.json,
 * where the AI reads them (python3 -m api.notes <project>) — no need to describe the moment again in a chat.
 *
 * Each end is anchored to the main clip under it (clip id + offset) as well as the film time and the second of the
 * source file, so a note stays on its picture when the film is cut afterwards.
 */
import {Durations, Film, clips, length, mainTrack} from "./model";

export type Anchor = {t: number; clip?: string; offset?: number; src?: string; srcT?: number};

export type Note = {
  id: string;
  created: number;
  from: Anchor;
  to: Anchor;
  tags: string[];
  verdict: "good" | "bad" | null;
  text: string;
  done?: boolean;
  about: string[]; // what plays in the stretch when the note is made: effect pages, sounds, main clips
};

export const TAGS = ["删掉", "太长", "太突兀", "节奏", "画面", "贴纸", "片名", "音乐", "音效", "字幕", "片头", "喜欢"];

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function anchorAt(f: Film, d: Durations, t: number): Anchor {
  const main = clips(f.tracks[mainTrack(f)]);
  const c = main.find((m) => m.at - 1e-3 <= t && t < m.at + length(m, d) - 1e-3) ?? (t > 0 ? main.find((m) => Math.abs(m.at + length(m, d) - t) < 1e-3) : undefined);
  if (!c) return {t: r3(t)};
  const offset = t - c.at;
  if (c.tag !== "video") return {t: r3(t), clip: c.id, offset: r3(offset)}; // a still has no "second of the source"
  return {t: r3(t), clip: c.id, offset: r3(offset), src: c.src, srcT: r3(c.in + offset * c.speed)};
}

/** Where an anchor is on the film now: on its clip if the clip is still there, else where it was. */
export function timeOf(f: Film, a: Anchor): number {
  if (a.clip) {
    for (const tr of f.tracks) for (const c of clips(tr)) if (c.id === a.clip) return c.at + (a.offset ?? 0);
  }
  return a.t;
}

/** Ids of everything that plays in [t0, t1]: effects first (they are what notes are usually about), then pictures. */
export function playing(f: Film, d: Durations, t0: number, t1: number): string[] {
  const mi = mainTrack(f);
  const fx: string[] = [];
  const pics: string[] = [];
  f.tracks.forEach((tr, i) => {
    for (const c of clips(tr)) {
      const a = c.at, b = c.at + length(c, d);
      if (a < t1 - 1e-3 && b > t0 + 1e-3) (i === mi ? pics : fx).push(c.id);
    }
  });
  return [...fx, ...pics];
}

export function newNote(f: Film, d: Durations, t0: number, t1: number): Note {
  const [a, b] = t0 <= t1 ? [t0, t1] : [t1, t0];
  return {
    id: `n${Date.now().toString(36)}`,
    created: Date.now() / 1000,
    from: anchorAt(f, d, a),
    to: anchorAt(f, d, b),
    tags: [],
    verdict: null,
    text: "",
    about: playing(f, d, a, b),
  };
}

/** Re-anchor a note's ends, e.g. after the person drags its start or end. */
export function moveNote(f: Film, d: Durations, n: Note, t0: number, t1: number): Note {
  const [a, b] = t0 <= t1 ? [t0, t1] : [t1, t0];
  return {...n, from: anchorAt(f, d, a), to: anchorAt(f, d, b), about: playing(f, d, a, b)};
}

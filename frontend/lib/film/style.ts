/**
 * 风格参考 on the film: the matched library track under the whole film, and cuts suggested from the reference's pace.
 */
import {Clip, Durations, Film, clips, filmLength, get, length, mainTrack} from "./model";
import {cutRange, speedRange} from "./ops";
import type {Features, Suggestion} from "./suggest";
import type {StyleCard} from "./api";
import {tx} from "../i18n";

const MUSIC = "style-music"; // the track the panel's music goes on: <section data-aicut-fx="style-music">

export const styleMusicTrack = (f: Film) => f.tracks.findIndex((t) => get(t.attrs, "data-aicut-fx") === MUSIC);

/** The library track under the whole film, quiet enough to talk over, fading in and out. Replaces the panel's last one. */
export function setStyleMusic(f: Film, d: Durations, src: string | null, seconds = 0, volume = 0.3): Film {
  const ti = styleMusicTrack(f);
  let out = f;
  if (ti >= 0) out = {...f, tracks: f.tracks.filter((_, i) => i !== ti), between: f.between.filter((_, i) => i !== ti)};
  if (!src) return out;
  const total = filmLength(out, d);
  const clip: Clip = {
    kind: "clip",
    tag: "audio",
    id: "style-music",
    src,
    in: 0,
    out: Math.min(seconds || total, total),
    at: 0,
    speed: 1,
    attrs: [
      ["volume", String(volume)],
      ["overrides", JSON.stringify([{fade: [1, 3]}])],
    ],
  };
  return {...out, tracks: [...out.tracks, {attrs: [["data-aicut-fx", MUSIC]], items: [clip]}], between: [...out.between, "\n"]};
}

export const styleMusicSrc = (f: Film) => {
  const ti = styleMusicTrack(f);
  return ti >= 0 ? clips(f.tracks[ti])[0]?.src ?? null : null;
};

/** The background track's level (0–1.5), or null when there is none. */
export const styleMusicVolume = (f: Film): number | null => {
  const ti = styleMusicTrack(f);
  const c = ti >= 0 ? clips(f.tracks[ti])[0] : undefined;
  return c ? Number(get(c.attrs, "volume") ?? 1) : null;
};

export function setStyleMusicVolume(f: Film, volume: number): Film {
  const ti = styleMusicTrack(f);
  if (ti < 0) return f;
  const v = String(Math.round(volume * 100) / 100);
  const tracks = f.tracks.map((t, i) =>
    i !== ti ? t : {...t, items: t.items.map((c) => (c.kind === "clip" ? {...c, attrs: [...c.attrs.filter(([k]) => k !== "volume"), ["volume", v] as [string, string]]} : c))},
  );
  return {...f, tracks};
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

/**
 * Main shots much longer than the reference's: keep a short piece or speed it up. Shots where someone talks most of
 * the time are left alone (the pace of talk is not a style to copy).
 */
export function paceSuggestions(film: Film, d: Durations, features: Record<string, Features>, card: StyleCard, ignored: Set<string>): Suggestion[] {
  const r = card.rhythm;
  const long = Math.max(2.5, r.median * 2.5, r.p90 * 1.5);
  const keep = Math.round(Math.max(1.5, r.median * 1.5) * 10) / 10;
  const out: Suggestion[] = [];
  for (const c of clips(film.tracks[mainTrack(film)])) {
    if (c.tag !== "video" || c.speed !== 1) continue;
    const len = length(c, d);
    if (len < long) continue;
    const f = features[c.src];
    if (f) {
      const end = c.in + len;
      const talk = f.speech.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, end) - Math.max(a, c.in)), 0);
      if (talk > len * 0.3) continue;
    }
    const key = `pace:${card.id}:${c.id}:${c.in.toFixed(1)}`;
    if (ignored.has(key)) continue;
    const from = c.at, to = c.at + len;
    const x = Math.min(4, Math.max(1.5, Math.round((len / keep) * 2) / 2));
    out.push({
      key,
      rule: "pace",
      clip: c.id,
      from,
      to,
      title: tx("比参考慢：这个镜头 {s} 秒", {s: len.toFixed(1)}),
      detail: tx("{from}–{to}。参考视频平均 {avg} 秒一切。", {from: fmt(from), to: fmt(to), avg: r.avg}),
      actions: [
        {label: tx("只留 {keep} 秒", {keep}), run: (g, dd) => cutRange(g, dd, from + keep, to)},
        {label: tx("{x}× 加速", {x}), run: (g, dd) => speedRange(g, dd, from, to, x)},
      ],
    });
  }
  return out;
}

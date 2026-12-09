/**
 * Suggestions from the user's own habits, as plain rules over what the editor knows of each shot.
 *
 * Rules come from the glacier film's four rounds of cuts: long stretches of one unchanging framing were cut to a
 * few seconds; walking with nobody talking was sped up or cut; cuts were moved off the middle of a sentence.
 * Each rule's threshold moves with how often its suggestions are taken (the edit log), so a rule that keeps
 * being ignored gets quieter.
 */
import {Clip, Durations, Film, clips, isMuted, length, mainTrack} from "./model";
import {cutRange, speedRange, trim} from "./ops";
import {tx, txList} from "../i18n";

export type Features = {
  step: number;
  words: [string, number, number][];
  speech: [number, number][];
  motion: number[];
  same: number[];
};

export type Habits = Record<string, {accepted: number; ignored: number}>;

export type Rule = "learned" | "static" | "silent" | "midline" | "pace";

export type Action = {label: string; run: (f: Film, d: Durations) => Film};

export type Suggestion = {
  key: string; // stable across reloads while the shot is unchanged, so an ignored one stays ignored
  rule: Rule;
  clip: string;
  from: number; // film seconds
  to: number;
  title: string;
  detail: string;
  actions: Action[];
};

export const RULE_NAMES: Record<Rule, string> = {learned: "按你的习惯", static: "构图长时间不变", silent: "没人说话、一直在走", midline: "切在一句话中间", pace: "参考节奏"};

const BASE = {
  static: 8, // seconds of one framing, nobody talking, before it is too long
  silent: 10, // seconds of walking with nobody talking
  midline: 0.3, // seconds a cut must be inside a sentence to count
};
const KEEP_STATIC = 3; // seconds of a long unchanging framing worth keeping
const SAME = 0.9; // alike to two seconds before
const WALKING = 6; // mean picture change per half second while the camera walks

/** A rule that is mostly ignored waits for more before it speaks; one mostly taken speaks sooner. */
export function scale(rule: Rule, h: Habits): number {
  const s = h[rule];
  const n = s ? s.accepted + s.ignored : 0;
  if (!s || n < 4) return 1;
  const rate = s.accepted / n;
  return rate < 0.3 ? 1.6 : rate < 0.5 ? 1.25 : rate > 0.8 ? 0.85 : 1;
}

const speaking = (f: Features, t: number) => f.speech.some(([a, b]) => a - 0.2 <= t && t <= b + 0.2);

/** Runs of consecutive samples (indices i0..i1 inclusive) where `ok` holds. */
function runs(n0: number, n1: number, ok: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = n0; i <= n1 + 1; i++) {
    if (i <= n1 && ok(i)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      out.push([start, i - 1]);
      start = -1;
    }
  }
  return out;
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

function forClip(c: Clip, f: Features, d: Durations, h: Habits): Suggestion[] {
  const out: Suggestion[] = [];
  const len = length(c, d);
  const end = c.in + len * c.speed;
  const film = (src: number) => c.at + (src - c.in) / c.speed;
  const i0 = Math.ceil(c.in / f.step);
  const i1 = Math.min(Math.floor(end / f.step), f.same.length - 1);

  if (c.speed === 1) {
    // one framing for a long time, nobody talking
    const tStatic = BASE.static * scale("static", h);
    const still = runs(i0, i1, (i) => f.same[i] > SAME && !speaking(f, i * f.step));
    const covered: [number, number][] = [];
    for (const [a, b] of still) {
      const s0 = Math.max(c.in, a * f.step - 2); // alike to two seconds before: it started then
      const s1 = Math.min(end, (b + 1) * f.step);
      if (s1 - s0 < tStatic) continue;
      const from = film(s0), to = film(s1), keepTo = from + KEEP_STATIC;
      covered.push([s0, s1]);
      out.push({
        key: `static:${c.id}:${s0.toFixed(1)}`,
        rule: "static",
        clip: c.id,
        from,
        to,
        title: tx("同一构图 {s} 秒", {s: (s1 - s0).toFixed(0)}),
        detail: tx("{from}–{to} 画面几乎不变、没人说话。留前 {keep} 秒就够了。", {from: fmt(from), to: fmt(to), keep: KEEP_STATIC}),
        actions: [
          {label: tx("只留 {keep} 秒", {keep: KEEP_STATIC}), run: (g, dd) => cutRange(g, dd, keepTo, to)},
          {label: tx("其余 4× 加速"), run: (g, dd) => speedRange(g, dd, keepTo, to, 4)},
        ],
      });
    }

    // walking with nobody talking
    const tSilent = BASE.silent * scale("silent", h);
    const quiet = runs(i0, i1, (i) => !speaking(f, i * f.step) && !covered.some(([a, b]) => a <= i * f.step && i * f.step < b));
    for (const [a, b] of quiet) {
      const s0 = Math.max(c.in, a * f.step), s1 = Math.min(end, (b + 1) * f.step);
      if (s1 - s0 < tSilent) continue;
      const m = f.motion.slice(a, b + 1);
      const mean = m.reduce((x, y) => x + y, 0) / Math.max(1, m.length);
      if (mean < WALKING) continue;
      const from = film(s0), to = film(s1);
      out.push({
        key: `silent:${c.id}:${s0.toFixed(1)}`,
        rule: "silent",
        clip: c.id,
        from,
        to,
        title: tx("{s} 秒没人说话，一直在走", {s: (s1 - s0).toFixed(0)}),
        detail: tx("{from}–{to} 只有赶路的画面。加速能保留“在走”的感觉又不拖。", {from: fmt(from), to: fmt(to)}),
        actions: [
          {label: tx("2× 加速"), run: (g, dd) => speedRange(g, dd, from, to, 2)},
          {label: tx("删掉"), run: (g, dd) => cutRange(g, dd, from, to)},
        ],
      });
    }
  }

  // a cut in the middle of a sentence (only where the shot's own sound is heard)
  const inside = BASE.midline * scale("midline", h);
  for (const edge of isMuted(c) ? [] : (["in", "out"] as const)) {
    const t = edge === "in" ? c.in : end;
    const span = f.speech.find(([a, b]) => a + inside < t && t < b - inside);
    if (!span) continue;
    const [a, b] = span;
    const ft = film(t);
    if (edge === "out" && b - t <= 3) {
      const target = ft + (b + 0.15 - t) / c.speed;
      out.push({
        key: `midline:${c.id}:out:${t.toFixed(2)}`,
        rule: "midline",
        clip: c.id,
        from: ft - 0.5,
        to: target,
        title: tx("结尾切在一句话中间"),
        detail: tx("{at} 这句话还没说完。延长 {s} 秒让它说完，或者提前到这句开始前。", {at: fmt(ft), s: (b + 0.15 - t).toFixed(1)}),
        actions: [
          {label: tx("延长到说完"), run: (g, dd) => trim(g, dd, c.id, "out", target)},
          {label: tx("提前到这句之前"), run: (g, dd) => trim(g, dd, c.id, "out", ft - (t - a + 0.1) / c.speed)},
        ],
      });
    }
    if (edge === "in" && t - a <= 3) {
      out.push({
        key: `midline:${c.id}:in:${t.toFixed(2)}`,
        rule: "midline",
        clip: c.id,
        from: ft,
        to: ft + 0.5,
        title: tx("开头切在一句话中间"),
        detail: tx("{at} 这句话 {s} 秒前就开始了。从这句开头切进来更完整。", {at: fmt(ft), s: (t - a).toFixed(1)}),
        actions: [{label: tx("从这句开头开始"), run: (g, dd) => trim(g, dd, c.id, "in", ft - (t - a + 0.1) / c.speed)}],
      });
    }
  }
  return out;
}

export function suggest(
  film: Film,
  d: Durations,
  features: Record<string, Features>,
  habits: Habits,
  ignored: Set<string>,
): Suggestion[] {
  const out: Suggestion[] = [];
  for (const c of clips(film.tracks[mainTrack(film)])) {
    const f = features[c.src];
    if (!f || c.tag !== "video") continue;
    for (const s of forClip(c, f, d, habits)) if (!ignored.has(s.key)) out.push(s);
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Speech as film-time spans on one main clip, for the timeline's speech bar. */
export function speechOn(c: Clip, f: Features | undefined, d: Durations): [number, number][] {
  if (!f) return [];
  const end = c.in + length(c, d) * c.speed;
  return f.speech
    .filter(([a, b]) => b > c.in && a < end)
    .map(([a, b]) => [c.at + (Math.max(a, c.in) - c.in) / c.speed, c.at + (Math.min(b, end) - c.in) / c.speed]);
}

export type ClipOdds = {start: number; step: number; p: number[]; why: string[][]};

/**
 * From the learned model: stretches of a main clip the user would likely cut (probability ≥ `level` for at
 * least `shortest` seconds), with the reasons the model gives most often in that stretch.
 */
export function learned(film: Film, d: Durations, odds: Record<string, ClipOdds>, ignored: Set<string>, level = 0.6, shortest = 3): Suggestion[] {
  const out: Suggestion[] = [];
  for (const c of clips(film.tracks[mainTrack(film)])) {
    const o = odds[c.id];
    if (!o || c.tag !== "video") continue;
    // the odds were computed for the clip as saved; use the part that still lines up with its in/out
    const film_ = (src: number) => c.at + (src - c.in) / c.speed;
    const end = c.in + length(c, d) * c.speed;
    const idx = (t: number) => Math.round((t - o.start) / o.step);
    const lo = Math.max(0, idx(c.in)), hi = Math.min(o.p.length - 1, idx(end) - 1);
    for (const [a, b] of runs(lo, hi, (i) => o.p[i] >= level)) {
      const s0 = o.start + a * o.step, s1 = o.start + (b + 1) * o.step;
      if (s1 - s0 < shortest) continue;
      const count: Record<string, number> = {};
      for (let i = a; i <= b; i++) for (const r of o.why[i] ?? []) count[r] = (count[r] ?? 0) + 1;
      const why = Object.entries(count).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([r]) => r);
      const mean = o.p.slice(a, b + 1).reduce((x, y) => x + y, 0) / (b - a + 1);
      const from = film_(s0), to = film_(s1);
      const key = `learned:${c.id}:${s0.toFixed(1)}`;
      if (ignored.has(key)) continue;
      out.push({
        key,
        rule: "learned",
        clip: c.id,
        from,
        to,
        title: tx("你可能会删这 {s} 秒（{p}%）", {s: (s1 - s0).toFixed(0), p: Math.round(mean * 100)}),
        detail: tx("{from}–{to}。根据你以前的删改：{why}。", {from: fmt(from), to: fmt(to), why: why.length ? txList(why.map((w) => tx(w))) : tx("这类画面你常删")}),
        actions: [
          {label: tx("删掉"), run: (g, dd) => cutRange(g, dd, from, to)},
          {label: tx("2× 加速"), run: (g, dd) => speedRange(g, dd, from, to, 2)},
        ],
      });
    }
  }
  return out;
}

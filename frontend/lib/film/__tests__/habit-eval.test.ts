// How well the suggestion rules predict what the user really cut, on the glacier film's last round of edits:
// suggestions are made on the version the user started that round from, and compared, in each file's own
// seconds, with what the user then removed. Runs only where that project and its analysis exist.
import {existsSync, readFileSync, readdirSync} from "fs";
import {expect, it} from "vitest";
import {Durations, Film, clips, length, mainTrack, parseFilm} from "../model";
import {linkLayers} from "../ops";
import {Features, suggest} from "../suggest";

const P = `${process.env.HOME}/Movies/OpenFilm/Projects/glacier-mycut/.film`;
const BEFORE = `${P}/film.before-punch.html`; // what the user opened for round 4 (plus the punch layer)
const AFTER = `${P}/learn/user-cut-3.html`; // what they saved
const here = existsSync(BEFORE) && existsSync(AFTER) && existsSync(`${P}/aicut-analysis`);

type Span = [number, number];
const D: Durations = {};

function sourceSpans(f: Film, src: string): Span[] {
  return clips(f.tracks[mainTrack(f)])
    .filter((c) => c.src === src && c.out !== null)
    .map((c) => [c.in, c.out!] as Span);
}

const overlap = (a: Span[], b: Span[]) =>
  a.reduce((s, [x, y]) => s + b.reduce((t, [u, v]) => t + Math.max(0, Math.min(y, v) - Math.max(x, u)), 0), 0);
const total = (a: Span[]) => a.reduce((s, [x, y]) => s + y - x, 0);

/** Source stretches present before and gone after (cut, or sped up past recognition: speed ≥ 2 counts as cut). */
function removed(before: Film, after: Film, src: string): Span[] {
  const keptAt1x = clips(after.tracks[mainTrack(after)]).filter((c) => c.src === src && c.out !== null && c.speed < 2).map((c) => [c.in, c.out!] as Span);
  const out: Span[] = [];
  for (const [a, b] of sourceSpans(before, src)) {
    let pieces: Span[] = [[a, b]];
    for (const [u, v] of keptAt1x) pieces = pieces.flatMap(([x, y]) => (v <= x || u >= y ? [[x, y] as Span] : ([[x, Math.max(x, u)], [Math.min(y, v), y]] as Span[]).filter(([p, q]) => q - p > 0.05)));
    out.push(...pieces);
  }
  return out;
}

it.skipIf(!here)("suggestions vs. the user's own round-4 cuts", () => {
  const features: Record<string, Features> = {};
  for (const f of readdirSync(`${P}/aicut-analysis`)) features[f.replace(/\.json$/, "").replace(/__/g, "/")] = JSON.parse(readFileSync(`${P}/aicut-analysis/${f}`, "utf8"));
  const before = linkLayers(parseFilm(readFileSync(BEFORE, "utf8")), D);
  const after = parseFilm(readFileSync(AFTER, "utf8"));
  const src = "assets/rough.MOV";
  const cut = removed(before, after, src);
  const sugg = suggest(before, D, features, {}, new Set()).filter((s) => s.rule !== "midline");
  // suggestion ranges back to source seconds
  const main = clips(before.tracks[mainTrack(before)]);
  const sSpans: Span[] = sugg.flatMap((s) => {
    const c = main.find((m) => m.id === s.clip)!;
    if (c.src !== src) return [];
    const toSrc = (t: number) => c.in + (t - c.at) * c.speed;
    return [[toSrc(s.from), toSrc(s.to)] as Span];
  });
  const hit = overlap(sSpans, cut);
  const precision = hit / Math.max(1e-9, total(sSpans));
  const recall = hit / Math.max(1e-9, total(cut));
  const perRule = sugg.map((s) => `${s.rule} ${s.from.toFixed(1)}-${s.to.toFixed(1)}`);
  console.log(
    `user cut ${total(cut).toFixed(1)} s in ${cut.length} places; ${sugg.length} suggestions over ${total(sSpans).toFixed(1)} s\n` +
      `precision ${(precision * 100).toFixed(0)}% (of what was suggested, the user cut)  ` +
      `recall ${(recall * 100).toFixed(0)}% (of what the user cut, was suggested)\n` + perRule.join("\n"),
  );
  void length;
  expect(Number.isFinite(precision)).toBe(true);
});

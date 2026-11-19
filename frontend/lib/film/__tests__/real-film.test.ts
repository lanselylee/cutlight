// Runs only on a machine that has the glacier project (the film these operations were designed on).
import {existsSync, readFileSync} from "fs";
import {expect, it} from "vitest";
import {clips, findClip, mainTrack, parseFilm, serializeFilm, length} from "../model";
import {linkLayers, remove} from "../ops";
const P = process.env.HOME + "/Movies/OpenFilm/Projects/glacier-mycut/film.html";
const here = existsSync(P);
const html = here ? readFileSync(P, "utf8") : "";
const D: Record<string, number> = {"title/glacier.html": 2.69, "title/chapter-1.html": 3.4, "title/chapter-2.html": 3.4, "title/chapter-3.html": 3.4, "title/chapter-4.html": 3.4, "fx/punch-left.html": 1, "fx/punch-right.html": 1};
for (const f of ["fast-reverse-corridor-whoosh-f7e09d","cinematic-trailer-hit-febe9b","body-drop-muted-thud-9c55ce","cinematic-gate-whoosh-c8a543","deep-cinematic-sub-thud-1f2410","fabric-whoosh-hit-04973e","boxing-glove-hit-ca4eb5"]) D[`assets/${f}.mp3`] = 2.48;
D["assets/body-drop-muted-thud-9c55ce.mp3"] = 1; D["assets/cinematic-gate-whoosh-c8a543.mp3"] = 0.6;
it.skipIf(!here)("round-trips the real glacier film byte for byte", () => {
  expect(serializeFilm(parseFilm(html))).toBe(html);
});
it.skipIf(!here)("deleting s30 closes up and every layer follows", () => {
  const f = linkLayers(parseFilm(html), D);
  const main = clips(f.tracks[mainTrack(f)]);
  const s30 = findClip(f, "s30")!; const len = length(s30, D);
  const before = Object.fromEntries(f.tracks.flatMap(clips).map((c) => [c.id, c.at]));
  const g = remove(f, D, ["s30"]);
  const moved: string[] = [];
  for (const c of g.tracks.flatMap(clips)) {
    const exp = before[c.id] > s30.at ? before[c.id] - len : before[c.id];
    if (Math.abs(c.at - exp) > 0.002) moved.push(`${c.id} ${before[c.id]} -> ${c.at} (expected ${exp.toFixed(3)})`);
  }
  const lost = f.tracks.flatMap(clips).filter((c) => !findClip(g, c.id)).map((c) => c.id);
  expect(moved).toEqual([]);
});

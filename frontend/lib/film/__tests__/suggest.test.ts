import {describe, expect, it} from "vitest";
import {clips, findClip, mainTrack, parseFilm} from "../model";
import {cutRange, linkLayers, speedRange, trim} from "../ops";
import {Features, scale, speechOn, suggest} from "../suggest";

const HTML = `<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080"></head><body>
<section>
  <video id="a" src="v.mp4#t=0,30"></video>
  <video id="b" src="v.mp4#t=40,50" at="30"></video>
</section>
<section data-aicut="sfx">
  <audio id="hit" src="hit.mp3" at="36" volume="1"></audio>
</section>
</body></html>
`;
const D = {"hit.mp3": 1, "v.mp4": 60};
const load = () => linkLayers(parseFilm(HTML), D);
const main = (f: ReturnType<typeof load>) => clips(f.tracks[mainTrack(f)]).map((c) => [c.id, c.in, c.out, c.at, c.speed]);

// 60 s of features at 0.5 s: 0–5 s talk; 5–20 s one framing (same≈1), still; 20–35 s walking (big motion);
// 45.5–47.2 s someone talking across the end of nothing; 49–51.5 s a sentence that b's end (50 s) cuts in two
function features(): Features {
  const n = 120, same: number[] = [], motion: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i * 0.5;
    same.push(t >= 7 && t < 20 ? 0.97 : 0.3);
    motion.push(t >= 20 && t < 35 ? 12 : 2);
  }
  return {step: 0.5, words: [], speech: [[0, 5], [49, 51.5]], same, motion};
}

describe("ops for suggestions", () => {
  it("cutRange removes a stretch inside one clip and closes up", () => {
    const f = cutRange(load(), D, 10, 20);
    expect(main(f)).toEqual([["a", 0, 10, 0, 1], ["a-b-b", 20, 30, 10, 1], ["b", 40, 50, 20, 1]]);
    expect(findClip(f, "hit")!.at).toBe(26);
  });
  it("speedRange plays a stretch faster and mutes it", () => {
    const f = speedRange(load(), D, 20, 30, 2);
    const fast = clips(f.tracks[0]).find((c) => c.speed === 2)!;
    expect([fast.in, fast.out, fast.at]).toEqual([20, 30, 20]);
    expect(fast.attrs.some(([k]) => k === "muted")).toBe(true);
    expect(findClip(f, "b")!.at).toBe(25);
  });
  it("trim can pull an end out into the rest of the file", () => {
    const f = trim(load(), D, "b", "out", 41.7);
    expect(findClip(f, "b")!.out).toBe(51.7);
  });
});

describe("suggest", () => {
  const all = () => suggest(load(), D, {"v.mp4": features()}, {}, new Set());
  it("finds the long unchanging framing, the silent walk and the cut sentence", () => {
    const s = all();
    expect(s.map((x) => x.rule)).toEqual(["static", "silent", "midline"]);
    const [st, si, mid] = s;
    expect([st.from, st.to]).toEqual([5, 20]);
    expect([si.from, si.to]).toEqual([20, 30]);
    expect(mid.clip).toBe("b");
  });
  it("its actions do what they say", () => {
    const [st, si, mid] = all();
    const keep = st.actions[0].run(load(), D);
    expect(main(keep)[0]).toEqual(["a", 0, 8, 0, 1]); // kept 3 s of the 15 s framing
    const fast = si.actions[0].run(load(), D);
    expect(clips(fast.tracks[0]).some((c) => c.speed === 2 && c.in === 20 && c.out === 30)).toBe(true);
    const longer = mid.actions[0].run(load(), D);
    expect(findClip(longer, "b")!.out).toBe(51.65); // to the end of the sentence + 0.15
  });
  it("ignored suggestions stay away; a rule mostly ignored needs more", () => {
    const keys = new Set(all().map((s) => s.key));
    expect(suggest(load(), D, {"v.mp4": features()}, {}, keys)).toEqual([]);
    expect(scale("static", {static: {accepted: 1, ignored: 5}})).toBeGreaterThan(1);
    const ten = features();
    ten.same = ten.same.map((v, i) => (i * 0.5 >= 15 && i * 0.5 < 20 ? 0.3 : v)); // the framing now lasts 10 s
    const rules = (h: Parameters<typeof suggest>[3]) => suggest(load(), D, {"v.mp4": ten}, h, new Set()).map((s) => s.rule);
    expect(rules({})).toContain("static"); // 10 s ≥ 8 s
    expect(rules({static: {accepted: 0, ignored: 6}})).not.toContain("static"); // needs 8 × 1.6 = 12.8 s now
  });
  it("speech bars land on film time", () => {
    const f = load();
    expect(speechOn(findClip(f, "b")!, features(), D)).toEqual([[39, 40]]);
  });
});

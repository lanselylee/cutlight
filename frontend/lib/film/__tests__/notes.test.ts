import {describe, expect, it} from "vitest";
import {parseFilm} from "../model";
import {linkLayers, remove} from "../ops";
import {anchorAt, newNote, timeOf} from "../notes";

const HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=1080, height=1920"></head><body>
<section data-aicut-fx="doodles">
  <iframe id="d-fox" src="fx/d-fox.html#t=0,2" at="13"></iframe>
</section>
<section data-aicut="main">
  <video id="a" src="assets/r.MOV#t=0,10"></video>
  <video id="b" src="assets/r.MOV#t=20,30" at="10"></video>
  <video id="c" src="assets/r.MOV#t=40,50" at="20" speed="2"></video>
</section>
<section data-aicut-fx="sounds">
  <audio id="pop" src="assets/sfx/pop.mp3#t=0,0.5" at="13"></audio>
</section>
</body></html>`;

describe("notes", () => {
  const f = linkLayers(parseFilm(HTML), {});

  it("anchors an end to the main clip under it, with the second of the source file", () => {
    expect(anchorAt(f, {}, 12.5)).toEqual({t: 12.5, clip: "b", offset: 2.5, src: "assets/r.MOV", srcT: 22.5});
    expect(anchorAt(f, {}, 21).srcT).toBe(42); // 2x clip: one film second is two source seconds
  });

  it("lists what plays in the stretch, effects first", () => {
    const n = newNote(f, {}, 12, 14);
    expect(n.about).toEqual(["d-fox", "pop", "b"]);
  });

  it("stays on its picture when an earlier clip is deleted", () => {
    const n = newNote(f, {}, 12, 14);
    const g = remove(f, {}, ["a"]); // b now starts at 0
    expect(timeOf(g, n.from)).toBeCloseTo(2);
    expect(timeOf(g, n.to)).toBeCloseTo(4);
  });

  it("falls back to where it was when its clip is gone", () => {
    const n = newNote(f, {}, 12, 14);
    const g = remove(f, {}, ["b"]);
    expect(timeOf(g, n.from)).toBe(12);
  });
});

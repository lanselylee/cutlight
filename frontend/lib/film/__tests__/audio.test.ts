import {describe, expect, it} from "vitest";
import {clips, findClip, get, isMuted, parseFilm, serializeFilm} from "../model";
import {remove, split} from "../ops";
import {kindVolume, replaceSound, restoreSound, setKindVolume, soundOf} from "../audio";

const HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=1080, height=1920"></head><body>
<section data-aicut="main">
  <video id="a" src="assets/r.MOV#t=0,10"></video>
  <video id="b" src="assets/r.MOV#t=20,30" at="10" muted></video>
  <video id="c" src="assets/r.MOV#t=40,50" at="20"></video>
</section>
</body></html>`;
const f0 = parseFilm(HTML);
const clean = [{kind: "clean" as const, files: {"assets/r.MOV": ".film/aicut-audio/r.voice-60.flac"}, volume: 1, made: "voice:60"}];

describe("replacing a clip's sound", () => {
  it("mutes the clip and plays a stand-in in step with it", () => {
    const f = replaceSound(f0, {}, ["a", "c"], clean);
    expect(isMuted(findClip(f, "a")!)).toBe(true);
    const s = findClip(f, "c-clean")!;
    expect([s.src, s.in, s.out, s.at, get(s.attrs, "data-mirror")]).toEqual([".film/aicut-audio/r.voice-60.flac", 40, 50, 20, "c"]);
    expect(soundOf(f, "a")).toEqual([{kind: "clean", made: "voice:60"}]);
  });

  it("follows the clip when an earlier one is deleted, and splits with it", () => {
    let f = replaceSound(f0, {}, ["a", "b", "c"], clean);
    f = remove(f, {}, ["a"]);
    expect(findClip(f, "c-clean")!.at).toBe(10);
    expect(findClip(f, "a-clean")).toBeUndefined();
    f = split(f, {}, "c", 15);
    const halves = f.tracks.flatMap(clips).filter((c) => get(c.attrs, "data-mirror")?.startsWith("c"));
    expect(halves.map((c) => [c.in, c.out])).toEqual([[40, 45], [45, 50]]);
  });

  it("gives the sound back, and keeps muted what the person muted", () => {
    const f = restoreSound(replaceSound(f0, {}, ["a", "b", "c"], clean), {});
    expect(isMuted(findClip(f, "a")!)).toBe(false);
    expect(isMuted(findClip(f, "b")!)).toBe(true);
    expect(f.tracks.length).toBe(1);
    expect(serializeFilm(f)).toBe(serializeFilm(f0));
  });

  it("a voice/music split replaces cleaning, and its volumes are set per kind", () => {
    let f = replaceSound(f0, {}, ["a"], clean);
    f = replaceSound(f, {}, ["a"], [
      {kind: "voice", files: {"assets/r.MOV": "v.flac"}, volume: 1, made: "split"},
      {kind: "music", files: {"assets/r.MOV": "m.flac"}, volume: 0.5, made: "split"},
    ]);
    expect(soundOf(f, "a").map((s) => s.kind).sort()).toEqual(["music", "voice"]);
    expect(kindVolume(f, "music")).toBe(0.5);
    expect(kindVolume(setKindVolume(f, "music", 0), "music")).toBe(0);
  });
});

import {describe, expect, it} from "vitest";
import {clips, findClip, parseFilm, serializeFilm} from "../model";
import {clipAt, linkLayers, remove, split, toggleMute, trim} from "../ops";

const HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
<style>
@keyframes turn{from{rotate:-90deg}to{rotate:-90deg}}
</style>
</head>
<body>
<section data-aicut="title">
  <iframe id="chapter" src="title/ch.html" at="12"></iframe>
</section>
<section>
  <video id="a" src="assets/r.MOV#t=0,10"></video>
  <video id="b" src="assets/r.MOV#t=20,30" at="10" muted></video>
  <video id="c" src="assets/r.MOV#t=40,50" at="20" style="left: 420px; animation: turn 1s linear infinite both"></video>
</section>
<section data-aicut="sfx">
  <audio id="hit" src="assets/hit.mp3" at="24" volume="1.1"></audio>
  <audio id="fx" src="assets/fx.mp3" at="15" overrides='[{"fade":[0.6,0.6]}]'></audio>
</section>
<section data-aicut="cave-sound">
  <audio id="b-sound" src="assets/stems/clean.wav#t=20,30" at="10"></audio>
</section>
</body>
</html>
`;
const D = {"title/ch.html": 3, "assets/hit.mp3": 2, "assets/fx.mp3": 2};
const load = () => linkLayers(parseFilm(HTML), D);
const at = (f: ReturnType<typeof load>, id: string) => findClip(f, id)?.at;

describe("film.html round trip", () => {
  it("keeps every attribute and element it does not edit", () => {
    const out = serializeFilm(parseFilm(HTML));
    expect(out).toBe(HTML);
  });
  it("links layers: attach by position, mirror by exact twin", () => {
    const f = load();
    const html = serializeFilm(f);
    expect(html).toContain('id="chapter" src="title/ch.html" at="12" data-attach="b@2"');
    expect(html).toContain('id="hit" src="assets/hit.mp3" at="24" volume="1.1" data-attach="c@4"');
    expect(html).toContain('data-mirror="b"');
    expect(html).toContain(`overrides='[{"fade":[0.6,0.6]}]'`);
  });
});

describe("delete joins up", () => {
  it("closes the gap and carries attached sounds", () => {
    const f = remove(load(), D, ["a"]);
    expect(at(f, "b")).toBe(0);
    expect(at(f, "c")).toBe(10);
    expect(at(f, "hit")).toBe(14);
    expect(at(f, "chapter")).toBe(2);
    expect(at(f, "b-sound")).toBe(0);
  });
  it("removes what was laid on the deleted clip, and its mirror — but a title moves to the next shot", () => {
    const f = remove(load(), D, ["b"]);
    expect(at(f, "chapter")).toBe(10); // was 2 s into b; now opens c, which took b's place
    expect(findClip(f, "fx")).toBeUndefined(); // 3 s after the title: a sound of the shot, not of the title
    expect(findClip(f, "fx")).toBeUndefined();
    expect(findClip(f, "b-sound")).toBeUndefined();
    expect(at(f, "c")).toBe(10);
    expect(at(f, "hit")).toBe(14);
  });
});

describe("titles keep their own sounds", () => {
  it("a whoosh that starts with a title moves with it", () => {
    const html = HTML.replace('<audio id="hit"', '<audio id="whoosh" src="assets/hit.mp3" at="12.05"></audio>\n  <audio id="hit"');
    const f = remove(linkLayers(parseFilm(html), D), D, ["b"]);
    expect(at(f, "chapter")).toBe(10);
    expect(at(f, "whoosh")).toBe(10.05);
  });
});

describe("split", () => {
  it("cuts the file at the right second and moves later layers to the second half", () => {
    const f = split(load(), D, "b", 13);
    const b = findClip(f, "b")!, b2 = findClip(f, "b-b")!;
    expect([b.in, b.out, b.at]).toEqual([20, 23, 10]);
    expect([b2.in, b2.out, b2.at]).toEqual([23, 30, 13]);
    expect(serializeFilm(f)).toContain('id="chapter" src="title/ch.html" at="12" data-attach="b@2"');
    expect(serializeFilm(f)).toContain('data-attach="b-b@2"'); // fx at 15 → second half, offset 2
  });
  it("splits a mirror with its clip, and deleting the middle keeps them in step", () => {
    let f = split(load(), D, "b", 13);
    f = split(f, D, "b-b", 16);
    f = remove(f, D, ["b-b"]);
    const sounds = clips(f.tracks[3]);
    const pics = ["b", "b-b-b"].map((id) => findClip(f, id)!);
    expect(sounds.map((s) => [s.in, s.out, s.at])).toEqual(pics.map((p) => [p.in, p.out, p.at]));
    expect(at(f, "c")).toBe(17);
  });
  it("honours speed", () => {
    const f0 = parseFilm(HTML.replace('<video id="c" src="assets/r.MOV#t=40,50" at="20"', '<video id="c" src="assets/r.MOV#t=40,50" at="20" speed="2"'));
    const f = split(linkLayers(f0, D), D, "c", 22);
    expect(findClip(f, "c")!.out).toBe(44);
    expect(findClip(f, "c-b")!.at).toBe(22);
  });
});

describe("trim and mute", () => {
  it("trimming an end ripples the rest", () => {
    const f = trim(load(), D, "a", "out", 6);
    expect(findClip(f, "a")!.out).toBe(6);
    expect(at(f, "b")).toBe(6);
    expect(at(f, "hit")).toBe(20);
  });
  it("trimming a start keeps attached sounds on their picture", () => {
    const f = trim(load(), D, "c", "in", 22);
    expect(findClip(f, "c")!.in).toBe(42);
    expect(at(f, "hit")).toBe(22); // was 4 s into c, now 2 s into the shorter c
  });
  it("mute toggles the clip and its mirror", () => {
    const f = toggleMute(load(), "a");
    expect(serializeFilm(f)).toContain('<video id="a" src="assets/r.MOV#t=0,10" muted>');
    const g = toggleMute(load(), "b");
    expect(serializeFilm(g)).toContain('<video id="b" src="assets/r.MOV#t=20,30" at="10" data-attach'.slice(0, 40));
    expect(clipAt(g, D, 11)!.id).toBe("b");
  });
});

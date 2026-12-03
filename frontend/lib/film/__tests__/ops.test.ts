import {describe, expect, it} from "vitest";
import {clips, findClip, parseFilm, serializeFilm} from "../model";
import {captionTrack, clipAt, linkLayers, moveClip, moveLayer, remove, setCaptions, split, splitLayer, toggleMute, trim} from "../ops";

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

describe("splitLayer", () => {
  it("cuts a long overlay in two; the second half carries on its clock, attached where it starts, and can go alone", () => {
    const html = HTML.replace('<iframe id="chapter" src="title/ch.html" at="12"></iframe>', '<iframe id="badge" src="fx/b.html#t=0,28" at="1"></iframe>');
    const f = linkLayers(parseFilm(html), D);
    const g = splitLayer(f, D, "badge", 15);
    const a = findClip(g, "badge")!;
    const b = findClip(g, "badge-b")!;
    expect([a.in, a.out, a.at]).toEqual([0, 14, 1]);
    expect([b.in, b.out, b.at]).toEqual([14, 28, 15]);
    expect(serializeFilm(g)).toContain('data-attach="b@5"');
    const h = remove(g, D, ["badge-b"]);
    expect(findClip(h, "badge-b")).toBeUndefined();
    expect(findClip(h, "badge")!.out).toBe(14);
    expect(splitLayer(f, D, "a", 5)).toBe(f); // main clips are not layers
  });
});

describe("moveLayer", () => {
  it("adds up drags on a page clip, clears when back home, and leaves videos alone", () => {
    const f = load();
    const g = moveLayer(moveLayer(f, "chapter", 30.4, -12), "chapter", 10, 2);
    expect(serializeFilm(g)).toContain('data-move="40,-10"');
    expect(serializeFilm(moveLayer(g, "chapter", -40, 10))).not.toContain("data-move");
    expect(moveLayer(f, "a", 5, 5)).toEqual(f);
  });
});

describe("moveClip", () => {
  it("drops a layer onto a free track, or onto a new track when it clashes; empty tracks go", () => {
    const f = load();
    const n = f.tracks.length;
    // the chapter page (track 0) onto the sfx track at 2 s: free there, so it joins that track
    const sfx = f.tracks.findIndex((t) => t.attrs.some(([k, v]) => k === "data-aicut" && v === "sfx"));
    const g = moveClip(f, D, "chapter", 2, {track: sfx});
    expect(g.tracks.length).toBe(n - 1); // its old track is now empty and gone
    expect(findClip(g, "chapter")!.at).toBe(2);
    expect(serializeFilm(g)).toContain('data-attach="a@2"');
    // onto the sfx track where "fx" plays (15 s, 2 s long): a clash, so a new track above it
    const h = moveClip(f, D, "chapter", 15.5, {track: sfx});
    expect(h.tracks.length).toBe(n);
    // straight onto a new track at the top
    const k = moveClip(f, D, "hit", 3, {newAt: 0});
    expect(clips(k.tracks[0]).map((c) => c.id)).toEqual(["hit"]);
    expect(k.between.length).toBe(k.tracks.length);
  });
});

describe("setCaptions", () => {
  it("lays lines on the main clips that play them, cut at the film's cuts, and takes them off again", () => {
    const f = load();
    const pages = [
      {id: "c000", page: "fx/cap/v1/c000.html", from: 8, to: 12}, // spans the a|… cut: a plays 0–10 of r.MOV
      {id: "c001", page: "fx/cap/v1/c001.html", from: 22, to: 24}, // inside b (20–30, but b is muted) → nothing
      {id: "c002", page: "fx/cap/v1/c002.html", from: 41, to: 43}, // inside c (40–50) → film 21–23
    ];
    const g = setCaptions(f, D, "assets/r.MOV", pages);
    const ti = captionTrack(g);
    expect(ti).toBe(0);
    const cs = clips(g.tracks[0]);
    expect(cs.map((c) => [c.id, c.in, c.out, c.at])).toEqual([
      ["c000-a", 0, 2, 8],
      ["c002-c", 0, 2, 21],
    ]);
    expect(captionTrack(setCaptions(g, D, "assets/r.MOV", []))).toBe(-1);
    expect(setCaptions(g, D, "assets/r.MOV", pages).tracks.length).toBe(g.tracks.length); // replaced, not added
  });
});

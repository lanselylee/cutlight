/**
 * Editing operations. Each is a pure function Film -> Film; undo keeps the films it replaced.
 *
 * The rule that makes deletes "join up": the main track is laid end to end (ripple), and everything on the
 * other tracks is attached to the main clip under it (`data-attach="<id>@<offset>"`), so it moves with that
 * clip and goes when it goes. A sound that stands in for a clip's own sound (`data-mirror="<id>"`) keeps the
 * clip's in/out/at/speed.
 */
import {Clip, Durations, Film, Raw, Track, clips, get, isMuted, length, mainTrack, set} from "./model";

const EPS = 1e-3;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export type Attach = {to: string; offset: number};

export function attachOf(c: Clip): Attach | null {
  const v = get(c.attrs, "data-attach");
  if (!v) return null;
  const i = v.lastIndexOf("@");
  return {to: v.slice(0, i), offset: Number(v.slice(i + 1))};
}

const withAttach = (c: Clip, a: Attach | null): Clip => ({
  ...c,
  attrs: set(c.attrs, "data-attach", a ? `${a.to}@${r3(a.offset)}` : undefined),
});

const mirrorOf = (c: Clip) => get(c.attrs, "data-mirror") ?? null;

function mapClips(f: Film, fn: (c: Clip, track: number) => Clip | null): Film {
  return {
    ...f,
    tracks: f.tracks.map((t, ti) => ({
      ...t,
      items: t.items.flatMap<Clip | Raw>((it) => {
        if (it.kind !== "clip") return [it];
        const c = fn(it, ti);
        return c ? [c] : [];
      }),
    })),
  };
}

/**
 * Give every clip off the main track its place: a mirror if it plays exactly where a main clip plays and as
 * long, else attached to the main clip under its start. Clips already marked keep their marks.
 */
export function linkLayers(f: Film, d: Durations): Film {
  const mi = mainTrack(f);
  const main = clips(f.tracks[mi]);
  return mapClips(f, (c, ti) => {
    if (ti === mi || attachOf(c) || mirrorOf(c)) return c;
    const twin = main.find(
      (m) => c.tag === "audio" && Math.abs(m.at - c.at) < EPS && Math.abs(length(m, d) - length(c, d)) < 0.01,
    );
    if (twin) return {...c, attrs: set(c.attrs, "data-mirror", twin.id)};
    const under = main.find((m) => m.at - EPS <= c.at && c.at < m.at + length(m, d) - EPS);
    return under ? withAttach(c, {to: under.id, offset: c.at - under.at}) : c;
  });
}

/** Lay the main track end to end from its first clip, then put every attached and mirroring clip back. */
export function reflow(f: Film, d: Durations, start?: number): Film {
  const mi = mainTrack(f);
  let t = start ?? clips(f.tracks[mi])[0]?.at ?? 0;
  const placed = new Map<string, Clip>();
  const main: Track = {
    ...f.tracks[mi],
    items: f.tracks[mi].items.map((it) => {
      if (it.kind !== "clip") return it;
      const c = {...it, at: r3(t)};
      t += length(c, d);
      placed.set(c.id, c);
      return c;
    }),
  };
  const out: Film = {...f, tracks: f.tracks.map((tr, i) => (i === mi ? main : tr))};
  return mapClips(out, (c, ti) => {
    if (ti === mi) return c;
    const m = mirrorOf(c);
    if (m) {
      const p = placed.get(m);
      return p ? {...c, in: p.in, out: p.out, at: p.at, speed: p.speed} : null;
    }
    const a = attachOf(c);
    if (!a) return c;
    const p = placed.get(a.to);
    if (!p || a.offset < -EPS || a.offset > length(p, d) + EPS) return null; // its picture is gone
    return {...c, at: r3(p.at + a.offset)};
  });
}

function uniqueId(f: Film, base: string): string {
  const taken = new Set(f.tracks.flatMap((t) => clips(t).map((c) => c.id)));
  let id = `${base}-b`;
  while (taken.has(id)) id += "-b";
  return id;
}

/** Cut a main-track clip in two at film time t. Attached clips after the cut go with the second half. */
export function split(f: Film, d: Durations, id: string, t: number): Film {
  const mi = mainTrack(f);
  const c = clips(f.tracks[mi]).find((x) => x.id === id);
  if (!c) return f;
  const local = t - c.at;
  if (local <= EPS || local >= length(c, d) - EPS) return f;
  const cut = r3(c.in + local * c.speed);
  const end = c.out ?? d[c.src];
  const second: Clip = {...c, id: uniqueId(f, c.id), in: cut, out: end ?? null, at: r3(t)};
  const first: Clip = {...c, out: cut};
  let out: Film = {
    ...f,
    tracks: f.tracks.map((tr, i) =>
      i !== mi ? tr : {...tr, items: tr.items.flatMap((it) => (it.kind === "clip" && it.id === id ? [first, second] : [it]))},
    ),
  };
  // mirrors split with it; attached clips past the cut move to the second half
  out = {
    ...out,
    tracks: out.tracks.map((tr, ti) =>
      ti === mi
        ? tr
        : {
            ...tr,
            items: tr.items.flatMap<Clip | Raw>((it) => {
              if (it.kind !== "clip") return [it];
              if (mirrorOf(it) === id) {
                const b = {...it, id: uniqueId(out, it.id), attrs: set(it.attrs, "data-mirror", second.id)};
                return [it, b];
              }
              const a = attachOf(it);
              if (a?.to === id && a.offset >= local - EPS) return [withAttach(it, {to: second.id, offset: a.offset - local})];
              return [it];
            }),
          },
    ),
  };
  return reflow(out, d);
}

/**
 * Cut a clip off the main track (a badge, a sticker, a music bed) in two at film time t. The second half picks up its
 * file or page clock where the first stops, and is attached to the main clip under t, so each half can then be
 * deleted or moved on its own. Page clips are told their stretch (film.clip), so each half bows in and out.
 */
export function splitLayer(f: Film, d: Durations, id: string, t: number): Film {
  const mi = mainTrack(f);
  const ti = f.tracks.findIndex((tr, i) => i !== mi && clips(tr).some((c) => c.id === id));
  if (ti < 0) return f;
  const c = clips(f.tracks[ti]).find((x) => x.id === id)!;
  const local = t - c.at;
  if (local <= EPS || local >= length(c, d) - EPS) return f;
  const cut = r3(c.in + local * c.speed);
  const end = c.out ?? d[c.src] ?? null;
  const under = clipAt(f, d, t);
  let second: Clip = {...c, id: uniqueId(f, c.id), in: cut, out: end, at: r3(t), attrs: set(c.attrs, "data-mirror", undefined)};
  second = withAttach(second, under ? {to: under.id, offset: t - under.at} : null);
  const first: Clip = {...c, out: cut};
  return {
    ...f,
    tracks: f.tracks.map((tr, i) =>
      i !== ti ? tr : {...tr, items: tr.items.flatMap((it) => (it.kind === "clip" && it.id === id ? [first, second] : [it]))},
    ),
  };
}

/** Remove clips; on the main track the rest closes up and what was attached to them goes too. */
/** Titles (pages on a `data-aicut="title"` track) mark a place in the story, not a moment of one shot. */
const isTitle = (f: Film, ti: number, c: Clip) => c.tag === "iframe" && get(f.tracks[ti].attrs, "data-aicut") === "title";

/**
 * Remove clips; on the main track the rest closes up and what was attached to them goes too — except titles,
 * which move to the start of the next shot that stays.
 */
export function remove(f: Film, d: Durations, ids: string[]): Film {
  const gone = new Set(ids);
  const main = clips(f.tracks[mainTrack(f)]);
  const start = main[0]?.at ?? 0; // the film still starts where it did
  const survivor = (id: string) => {
    const i = main.findIndex((m) => m.id === id);
    return main.slice(i + 1).find((m) => !gone.has(m.id)) ?? [...main.slice(0, i)].reverse().find((m) => !gone.has(m.id));
  };
  // titles that lose their shot, and the sounds that start with them (a whoosh on a chapter card)
  const titles: {parent: string; at: number}[] = [];
  f.tracks.forEach((t, ti) =>
    clips(t).forEach((c) => {
      const a = attachOf(c);
      if (a && gone.has(a.to) && isTitle(f, ti, c)) titles.push({parent: a.to, at: c.at});
    }),
  );
  const titleOf = (c: Clip, a: Attach) => titles.find((t) => t.parent === a.to && Math.abs(c.at - t.at) <= 0.5);
  const kept = mapClips(f, (c) => {
    if (gone.has(c.id)) return null;
    const a = attachOf(c);
    const t = a && gone.has(a.to) ? titleOf(c, a) : undefined;
    if (a && t) {
      const next = survivor(a.to);
      return next ? withAttach(c, {to: next.id, offset: c.at - t.at}) : null;
    }
    return c;
  });
  return reflow(kept, d, start);
}

/** Move a main clip's start (edge "in") or end (edge "out") to film time t. */
export function trim(f: Film, d: Durations, id: string, edge: "in" | "out", t: number): Film {
  const mi = mainTrack(f);
  const c = clips(f.tracks[mi]).find((x) => x.id === id);
  if (!c) return f;
  const len = length(c, d);
  const full = d[c.src];
  const room = full !== undefined ? (full - c.in) / c.speed : Infinity; // how far the end can be pulled out
  const local = Math.min(Math.max(t - c.at, 0), room);
  let out: Film;
  if (edge === "out") {
    const newOut = r3(c.in + local * c.speed);
    if (local <= EPS) return remove(f, d, [id]);
    out = mapClips(f, (x) => (x.id === id ? {...x, out: newOut} : x));
  } else {
    // dragging the start can also extend it back into the file, down to 0
    const shift = t - c.at;
    const newIn = r3(Math.max(0, c.in + shift * c.speed));
    const moved = (newIn - c.in) / c.speed;
    if ((c.out ?? full ?? Infinity) - newIn <= EPS) return remove(f, d, [id]);
    out = mapClips(f, (x) => {
      if (x.id === id) return {...x, in: newIn, out: x.out ?? full ?? null};
      const a = attachOf(x);
      return a?.to === id ? withAttach(x, {to: id, offset: a.offset - moved}) : x;
    });
  }
  void len;
  return reflow(out, d);
}

/** Mute or unmute a clip and the sounds that stand in for its own. */
export function toggleMute(f: Film, id: string): Film {
  const c = f.tracks.flatMap(clips).find((x) => x.id === id);
  if (!c) return f;
  const mute = !isMuted(c);
  return mapClips(f, (x) => {
    if (x.id !== id && mirrorOf(x) !== id) return x;
    let attrs = set(x.attrs, "muted", mute ? null : undefined);
    if (!mute && get(attrs, "volume") === "0") attrs = set(attrs, "volume", undefined);
    return {...x, attrs};
  });
}

/** The main clip under film time t. */
export function clipAt(f: Film, d: Durations, t: number): Clip | undefined {
  return clips(f.tracks[mainTrack(f)]).find((c) => c.at - EPS <= t && t < c.at + length(c, d) - EPS);
}

/** Set a main clip's speed. Sped-up clips are muted (their sound would chirp); attached layers keep their place. */
export function setSpeed(f: Film, d: Durations, id: string, x: number): Film {
  const c = f.tracks.flatMap(clips).find((k) => k.id === id);
  if (!c || x <= 0) return f;
  const ratio = c.speed / x;
  const out = mapClips(f, (k) => {
    if (k.id === id) {
      let attrs = x === 1 ? k.attrs : set(k.attrs, "muted", null);
      if (x === 1 && get(k.attrs, "muted") === null) attrs = set(attrs, "muted", undefined);
      return {...k, speed: x, attrs};
    }
    const a = attachOf(k);
    return a?.to === id ? withAttach(k, {to: id, offset: a.offset * ratio}) : k;
  });
  return reflow(out, d);
}

/** Cut film time [t0, t1) out of the main track (both ends inside one clip or at its edges). */
export function cutRange(f: Film, d: Durations, t0: number, t1: number): Film {
  const mid = isolate(f, d, t0, t1);
  return mid ? remove(mid.film, d, [mid.id]) : f;
}

/** Play film time [t0, t1) at x times speed. */
export function speedRange(f: Film, d: Durations, t0: number, t1: number, x: number): Film {
  const mid = isolate(f, d, t0, t1);
  return mid ? setSpeed(mid.film, d, mid.id, x) : f;
}

/** Split so that [t0, t1) is one main clip of its own; t1 is clamped to the end of the clip under t0. */
function isolate(f: Film, d: Durations, t0: number, t1: number): {film: Film; id: string} | null {
  const c = clipAt(f, d, t0 + EPS);
  if (!c) return null;
  const end = Math.min(t1, c.at + length(c, d));
  if (end - t0 < 0.05) return null;
  let g = split(f, d, c.id, t0);
  const mid = clipAt(g, d, t0 + EPS)!;
  g = split(g, d, mid.id, end);
  return {film: g, id: clipAt(g, d, t0 + EPS)!.id};
}

/** Move what a page clip draws (a caption, a badge, a sticker) by dx, dy film pixels; kept as data-move="dx,dy". */
export function moveLayer(f: Film, id: string, dx: number, dy: number): Film {
  return mapClips(f, (c) => {
    if (c.id !== id || c.tag !== "iframe") return c;
    const [x, y] = String(get(c.attrs, "data-move") ?? "").split(",").map(Number);
    const nx = Math.round((Number.isFinite(x) ? x : 0) + dx), ny = Math.round((Number.isFinite(y) ? y : 0) + dy);
    return {...c, attrs: set(c.attrs, "data-move", nx || ny ? `${nx},${ny}` : undefined)};
  });
}

export type Dest = {track: number} | {newAt: number}; // onto a track, or onto a new track inserted at that index

/**
 * Drag a layer (anything off the main track) in time and onto another track, as in 剪映: straight onto a track if it
 * fits there, onto a new track when it would overlap what is there (or when dropped above / between tracks). It is
 * attached anew to the main clip under its new start. A layer track left empty goes away.
 */
export function moveClip(f: Film, d: Durations, id: string, at: number, dest: Dest): Film {
  const mi = mainTrack(f);
  const from = f.tracks.findIndex((tr, i) => i !== mi && clips(tr).some((c) => c.id === id));
  if (from < 0) return f;
  const c0 = clips(f.tracks[from]).find((c) => c.id === id)!;
  const len = length(c0, d);
  const t = r3(Math.max(0, at));
  const under = clipAt(f, d, t);
  const c = withAttach({...c0, at: t, attrs: set(c0.attrs, "data-mirror", undefined)}, under ? {to: under.id, offset: t - under.at} : null);
  const fits = (ti: number) =>
    ti !== mi &&
    ti >= 0 &&
    ti < f.tracks.length &&
    clips(f.tracks[ti]).every((o) => o.id === id || o.at + length(o, d) <= t + EPS || o.at >= t + len - EPS);
  // where it goes, in the tracks as they are now; a clash means a new track just above the one aimed at
  let insertAt: number | null = null;
  let onto: number | null = null;
  if ("track" in dest) {
    if (fits(dest.track)) onto = dest.track;
    else insertAt = Math.max(0, Math.min(dest.track, f.tracks.length));
  } else insertAt = Math.max(0, Math.min(dest.newAt, f.tracks.length));
  // take it out
  let tracks: Track[] = f.tracks.map((tr, i) => (i !== from ? tr : {...tr, items: tr.items.filter((it) => !(it.kind === "clip" && it.id === id))}));
  let between = [...f.between];
  const put = (tr: Track): Track => {
    const items = [...tr.items];
    const k = items.findIndex((it) => it.kind === "clip" && it.at > c.at);
    items.splice(k < 0 ? items.length : k, 0, c);
    return {...tr, items};
  };
  if (onto !== null) tracks = tracks.map((tr, i) => (i === onto ? put(tr) : tr));
  else {
    const kindAttrs = f.tracks[from].attrs.filter(([k]) => k !== "id"); // same kind of layer as where it came from
    tracks.splice(insertAt!, 0, put({attrs: kindAttrs, items: []}));
    between.splice(insertAt!, 0, "\n");
  }
  // a layer track left with no clips goes (never the main one)
  const keep = tracks.map((tr) => tr === tracks[mainTrackOf(tracks)] || clips(tr).length > 0);
  between = between.filter((_, i) => keep[i] ?? true);
  tracks = tracks.filter((_, i) => keep[i]);
  return {...f, tracks, between};
}

const mainTrackOf = (tracks: Track[]) => mainTrack({tracks} as Film);

const CAPTIONS = "captions"; // the 识别字幕 track: <section data-aicut-fx="captions">

export const captionTrack = (f: Film) => f.tracks.findIndex((t) => get(t.attrs, "data-aicut-fx") === CAPTIONS);

/**
 * Lay subtitle pages on the film (replacing any there): each line goes on the main clips that play its stretch of
 * the footage `src` (with their own sound: not muted, at normal speed), cut where the film cuts, attached to its clip.
 * `pages` carry footage seconds; an empty list just takes the subtitles off.
 */
export function setCaptions(f: Film, d: Durations, src: string, pages: {id: string; page: string; from: number; to: number}[]): Film {
  const old = captionTrack(f);
  let tracks = [...f.tracks];
  let between = [...f.between];
  if (old >= 0) {
    tracks.splice(old, 1);
    between.splice(old, 1);
  }
  if (!pages.length) return {...f, tracks, between};
  const g: Film = {...f, tracks, between};
  const main = clips(g.tracks[mainTrack(g)]).filter((c) => c.tag === "video" && c.src === src && !isMuted(c) && c.speed === 1);
  const items: Clip[] = [];
  for (const c of main) {
    const cin = c.in, cout = c.out ?? d[c.src] ?? Infinity;
    for (const p of pages) {
      const a = Math.max(p.from, cin), b = Math.min(p.to, cout);
      if (b - a < 0.25) continue;
      const at = r3(c.at + (a - cin));
      items.push({
        kind: "clip", tag: "iframe", id: `${p.id}-${c.id}`, src: p.page, in: r3(a - p.from), out: r3(b - p.from), at, speed: 1,
        attrs: [["data-attach", `${c.id}@${r3(at - c.at)}`]],
      });
    }
  }
  items.sort((x, y) => x.at - y.at);
  tracks = [{attrs: [["data-aicut-fx", CAPTIONS]], items}, ...tracks];
  between = ["\n", ...between];
  return {...f, tracks, between};
}

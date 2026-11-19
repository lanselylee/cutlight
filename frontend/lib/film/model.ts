/**
 * film.html (the OpenFilm format) as plain data, and back.
 *
 * Only what the editor changes is modelled (where a clip sits, which part of its file it plays, its speed,
 * muting); every other attribute and every element it does not know is kept as it was, in order, so a film
 * saved here still opens in OpenFilm.
 */

export type Attr = [name: string, value: string | null]; // null: a bare attribute such as `muted`

export type ClipTag = "video" | "audio" | "iframe" | "img";

export type Clip = {
  kind: "clip";
  tag: ClipTag;
  id: string;
  src: string; // path without the #t fragment
  in: number; // seconds into the file
  out: number | null; // null: to the file's (or page's) end, which the film reads from `durations`
  at: number; // where on the film it starts
  speed: number;
  attrs: Attr[]; // everything else, in order (id/src/at/speed are written from the fields above)
  orig?: {src: string; at?: string; speed?: string}; // as written in the file, reused while unchanged
};

export type Raw = {kind: "raw"; text: string}; // an element or text the editor does not touch

export type Track = {attrs: Attr[]; items: (Clip | Raw)[]};

export type Film = {
  head: string; // everything up to and including <body>
  tail: string; // everything after the last section
  between: string[]; // text between sections (between[i] precedes tracks[i]); keeps the file's layout
  tracks: Track[];
  width: number;
  height: number;
};

/** Seconds of media per src, for clips whose fragment has no end (sounds, pages, whole videos). */
export type Durations = Record<string, number>;

const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

export function parseAttrs(s: string): Attr[] {
  const out: Attr[] = [];
  for (const m of s.matchAll(ATTR_RE)) {
    const v = m[2] ?? m[3] ?? m[4];
    out.push([m[1], v === undefined ? null : decode(v)]);
  }
  return out;
}

function decode(v: string): string {
  return v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

export function attrsText(attrs: Attr[]): string {
  return attrs
    .map(([k, v]) => {
      if (v === null) return ` ${k}`;
      if (!v.includes('"')) return ` ${k}="${v.replace(/&/g, "&amp;")}"`;
      if (!v.includes("'")) return ` ${k}='${v}'`;
      return ` ${k}="${v.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
    })
    .join("");
}

export const get = (attrs: Attr[], name: string): string | null | undefined => attrs.find(([k]) => k === name)?.[1];

export function set(attrs: Attr[], name: string, value: string | null | undefined): Attr[] {
  const i = attrs.findIndex(([k]) => k === name);
  if (value === undefined) return i < 0 ? attrs : attrs.filter((_, j) => j !== i);
  if (i < 0) return [...attrs, [name, value]];
  return attrs.map((a, j) => (j === i ? [name, value] : a));
}

const CLIP_RE = /<(video|audio|iframe|img)\b([^>]*)>(?:\s*<\/\1>)?/y;

function parseClip(tag: ClipTag, attrText: string): Clip | null {
  const attrs = parseAttrs(attrText);
  const id = get(attrs, "id");
  const srcFull = get(attrs, "src");
  if (!id || !srcFull) return null;
  const [src, frag] = srcFull.split("#");
  let tin = 0;
  let tout: number | null = null;
  const m = frag?.match(/^t=([\d.]*)(?:,([\d.]+))?$/);
  if (m) {
    tin = m[1] ? Number(m[1]) : 0;
    tout = m[2] ? Number(m[2]) : null;
  }
  const rest = attrs.filter(([k]) => k !== "id" && k !== "src" && k !== "at" && k !== "speed");
  return {
    kind: "clip",
    tag,
    id,
    src,
    in: tin,
    out: tout,
    at: Number(get(attrs, "at") ?? 0),
    speed: Number(get(attrs, "speed") ?? 1),
    attrs: rest,
    orig: {src: srcFull, at: get(attrs, "at") ?? undefined, speed: get(attrs, "speed") ?? undefined},
  };
}

export function parseFilm(html: string): Film {
  const bodyOpen = html.indexOf("<body");
  const bodyEnd = html.indexOf(">", bodyOpen) + 1;
  const head = html.slice(0, bodyEnd);
  const vp = head.match(/<meta name="viewport" content="width=(\d+), height=(\d+)"/);
  const tracks: Track[] = [];
  const between: string[] = [];
  const secRe = /<section\b([^>]*)>([\s\S]*?)<\/section>/g;
  let last = bodyEnd;
  let m: RegExpExecArray | null;
  while ((m = secRe.exec(html))) {
    between.push(html.slice(last, m.index));
    tracks.push({attrs: parseAttrs(m[1]), items: parseItems(m[2])});
    last = m.index + m[0].length;
  }
  return {
    head,
    tail: html.slice(last),
    between,
    tracks,
    width: vp ? Number(vp[1]) : 1920,
    height: vp ? Number(vp[2]) : 1080,
  };
}

function parseItems(body: string): (Clip | Raw)[] {
  const items: (Clip | Raw)[] = [];
  let i = 0;
  let rawStart = 0;
  const flush = (end: number) => {
    const text = body.slice(rawStart, end);
    if (text.trim()) items.push({kind: "raw", text: text.trim()});
  };
  while (i < body.length) {
    const lt = body.indexOf("<", i);
    if (lt < 0) break;
    CLIP_RE.lastIndex = lt;
    const m = CLIP_RE.exec(body);
    const clip = m && parseClip(m[1] as ClipTag, m[2]);
    if (m && clip) {
      flush(lt);
      items.push(clip);
      i = rawStart = lt + m[0].length;
    } else {
      i = lt + 1;
    }
  }
  flush(body.length);
  return items;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const num = (x: number) => String(r3(x));

function sameSrc(c: Clip, written: string): boolean {
  const [src, frag] = written.split("#");
  const m = frag?.match(/^t=([\d.]*)(?:,([\d.]+))?$/);
  const tin = m?.[1] ? Number(m[1]) : 0;
  const tout = m?.[2] ? Number(m[2]) : null;
  return src === c.src && r3(tin) === r3(c.in) && (tout === null ? c.out === null : c.out !== null && r3(tout) === r3(c.out));
}

export function clipText(c: Clip): string {
  const frag = c.out !== null ? `#t=${num(c.in)},${num(c.out)}` : c.in > 0 ? `#t=${num(c.in)}` : "";
  const o = c.orig;
  const attrs: Attr[] = [["id", c.id], ["src", o && sameSrc(c, o.src) ? o.src : c.src + frag]];
  if (o?.at !== undefined && r3(Number(o.at)) === r3(c.at)) attrs.push(["at", o.at]);
  else if (r3(c.at) !== 0) attrs.push(["at", num(c.at)]);
  if (o?.speed !== undefined && Number(o.speed) === c.speed) attrs.push(["speed", o.speed]);
  else if (c.speed !== 1) attrs.push(["speed", num(c.speed)]);
  const open = `<${c.tag}${attrsText([...attrs, ...c.attrs])}>`;
  return c.tag === "img" ? open : `${open}</${c.tag}>`;
}

export function serializeFilm(f: Film): string {
  let out = f.head;
  f.tracks.forEach((t, i) => {
    out += f.between[i] ?? "\n";
    const lines = t.items.map((it) => "  " + (it.kind === "clip" ? clipText(it) : it.text));
    out += `<section${attrsText(t.attrs)}>\n${lines.join("\n")}${lines.length ? "\n" : ""}</section>`;
  });
  return out + f.tail;
}

// ---------------------------------------------------------------- reading a clip

export const clips = (t: Track): Clip[] => t.items.filter((i): i is Clip => i.kind === "clip");

/** How long the clip lasts on the film. */
export function length(c: Clip, d: Durations = {}): number {
  const end = c.out ?? d[c.src];
  if (end === undefined) return 0;
  return Math.max(0, (end - c.in) / (c.speed || 1));
}

export const end = (c: Clip, d: Durations = {}) => c.at + length(c, d);

export const isMuted = (c: Clip) => get(c.attrs, "muted") !== undefined || get(c.attrs, "volume") === "0";

/** The picture track everything else is laid on: the one with the most video clips. */
export function mainTrack(f: Film): number {
  let best = 0;
  let n = -1;
  f.tracks.forEach((t, i) => {
    const k = clips(t).filter((c) => c.tag === "video").length;
    if (k > n) [best, n] = [i, k];
  });
  return best;
}

export function filmLength(f: Film, d: Durations = {}): number {
  let e = 0;
  for (const t of f.tracks) for (const c of clips(t)) e = Math.max(e, end(c, d));
  return e;
}

export const findClip = (f: Film, id: string): Clip | undefined => {
  for (const t of f.tracks) for (const c of clips(t)) if (c.id === id) return c;
  return undefined;
};

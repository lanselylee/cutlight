"use client";
/**
 * A film.html as a Remotion composition: the same component previews in the Player and (M3) renders.
 * Tracks paint like OpenFilm: the first <section> is on top.
 */
import {CSSProperties, useEffect, useRef, useState} from "react";
import {AbsoluteFill, Audio, Img, Sequence, Video, useCurrentFrame, useVideoConfig} from "remotion";
import {Clip, Durations, Film, clips, get, isMuted, length} from "./model";

export type FilmProps = {
  film: Film;
  durations: Durations;
  /** URL the browser loads for a project path (a proxy for big videos when one is ready). */
  urls: Record<string, string>;
  base: string; // URL prefix for project files
  css: string; // the film's own <style>: keyframes used by clips
  grade?: string; // 风格参考's colour as a CSS filter on every picture (the export uses the exact LUT)
};

/** Where the person dragged a page's drawing to: `data-move="dx,dy"` in film pixels (0,0 = where the page puts it). */
export function moveOf(c: Clip): [number, number] {
  const [x, y] = String(get(c.attrs, "data-move") ?? "").split(",").map(Number);
  return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
}

const camel = (k: string) => k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function parseStyle(s: string | null | undefined): CSSProperties {
  const out: Record<string, string> = {};
  for (const decl of (s ?? "").split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) out[camel(decl.slice(0, i))] = decl.slice(i + 1).trim();
  }
  return out as CSSProperties;
}

function fadeOf(c: Clip): [number, number] {
  try {
    const o = JSON.parse(get(c.attrs, "overrides") ?? "[]") as {at?: string; fade?: [number, number]}[];
    return o.find((e) => !e.at && e.fade)?.fade ?? [0, 0];
  } catch {
    return [0, 0];
  }
}

function gain(c: Clip, d: Durations, local: number): number {
  const [fi, fo] = fadeOf(c);
  const len = length(c, d);
  let g = Number(get(c.attrs, "volume") ?? 1);
  if (fi > 0) g *= Math.min(1, local / fi);
  if (fo > 0) g *= Math.min(1, Math.max(0, (len - local) / fo));
  return Math.max(0, g);
}

const pictureStyle = (c: Clip): CSSProperties => {
  const own = parseStyle(get(c.attrs, "style"));
  const boxed = own.left !== undefined || own.width !== undefined;
  return {
    position: "absolute",
    ...(boxed ? {} : {left: 0, top: 0, width: "100%", height: "100%"}),
    objectFit: "contain",
    ...own,
  };
};

/** A page clip: an iframe whose window.film.frame(t) draws each frame, t on the page's own clock. The page is also told
 *  which stretch of its clock this clip plays (`film.clip = {from, to}`), so a page cut in two can bow in and out at
 *  the cut rather than vanish mid-air. */
function FilmPage({id, src, tin, tout, move, film}: {id: string; src: string; tin: number; tout: number | null; move: [number, number]; film: Film}) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(false), [src]); // a rewritten page reloads: wait for it again before drawing

  const latest = useRef(0);
  latest.current = tin + frame / fps;
  useEffect(() => {
    if (!ready) return;
    const w = ref.current?.contentWindow as (Window & {film?: {frame: (t: number) => unknown}}) | null;
    w?.film?.frame(tin + frame / fps);
  }, [frame, fps, tin, ready]);
  // a page that finished loading while the player jumped can be left drawn at an older time; frame(t) is pure,
  // so drawing the current time again now and then puts it right
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => {
      const w = ref.current?.contentWindow as (Window & {film?: {frame: (t: number) => unknown}}) | null;
      w?.film?.frame(latest.current);
    }, 300);
    return () => clearInterval(id);
  }, [ready]);

  const onLoad = async () => {
    const w = ref.current?.contentWindow as (Window & {film?: {ready?: unknown; clip?: unknown}}) | null;
    for (let i = 0; i < 100 && !w?.film; i++) await new Promise((r) => setTimeout(r, 50));
    if (w?.film) w.film.clip = {from: tin, to: tout};
    const r = w?.film?.ready;
    try {
      await (typeof r === "function" ? (r as () => Promise<unknown>)() : r);
    } catch {
      /* draw anyway */
    }
    setReady(true);
  };

  return (
    <iframe
      ref={ref}
      src={src}
      onLoad={onLoad}
      data-clip={id} // the editor finds a page by its clip to outline and drag what it draws
      style={{position: "absolute", left: move[0], top: move[1], width: film.width, height: film.height, border: 0, background: "transparent", pointerEvents: "none"}}
    />
  );
}

function ClipView({c, p}: {c: Clip; p: FilmProps}) {
  const {fps} = useVideoConfig();
  const url = p.urls[c.src] ?? p.base + c.src;
  const end = c.out ?? p.durations[c.src];
  const trim = {trimBefore: Math.round(c.in * fps), trimAfter: end !== undefined ? Math.round(end * fps) : undefined};
  const muted = isMuted(c);
  if (c.tag === "video")
    return (
      <Video
        src={url}
        {...trim}
        playbackRate={c.speed}
        muted={muted}
        volume={(f) => gain(c, p.durations, f / fps)}
        style={{...pictureStyle(c), filter: p.grade}}
        pauseWhenBuffering
      />
    );
  if (c.tag === "audio")
    return muted ? null : <Audio src={url} {...trim} playbackRate={c.speed} volume={(f) => gain(c, p.durations, f / fps)} />;
  if (c.tag === "img") return <Img src={url} style={{...pictureStyle(c), filter: p.grade}} />;
  return <FilmPage id={c.id} src={url} tin={c.in} tout={c.out} move={moveOf(c)} film={p.film} />;
}

export function FilmComposition(p: FilmProps) {
  const {fps} = useVideoConfig();
  const tracks = [...p.film.tracks].reverse(); // later sections paint underneath
  return (
    <AbsoluteFill style={{background: "#000", overflow: "hidden"}}>
      <style>{p.css}</style>
      {tracks.map((t, ti) => (
        <AbsoluteFill key={ti}>
          {clips(t).map((c) => {
            const frames = Math.max(1, Math.round(length(c, p.durations) * fps));
            return (
              <Sequence key={c.id} from={Math.round(c.at * fps)} durationInFrames={frames} premountFor={fps}>
                <ClipView c={c} p={p} />
              </Sequence>
            );
          })}
        </AbsoluteFill>
      ))}
    </AbsoluteFill>
  );
}

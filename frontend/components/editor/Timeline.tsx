"use client";
import {MouseEvent as RMouseEvent, useEffect, useRef, useState} from "react";
import {Clip, Durations, Film, clips, get, isMuted, length, mainTrack} from "@/lib/film/model";
import type {Dest} from "@/lib/film/ops";
import {tx} from "@/lib/i18n";
import {AudioLines, Captions, FileVideo, Image as ImageIcon, Music, Sparkles, Tag, Type, VolumeX, type LucideIcon} from "lucide-react";

type Props = {
  film: Film;
  durations: Durations;
  total: number;
  pxPerSec: number;
  playhead: number;
  selected: string[];
  onSeek: (t: number) => void;
  onSelect: (ids: string[]) => void;
  onTrim: (id: string, edge: "in" | "out", t: number) => void;
  speech?: (c: Clip) => [number, number][]; // film-time spans where someone talks
  marks?: {from: number; to: number; active: boolean}[]; // suggestions
  odds?: (c: Clip) => {start: number; step: number; p: number[]} | undefined; // how likely each bit gets cut
  notes?: {id: string; from: number; to: number; label: string; verdict: "good" | "bad" | null; active: boolean; done?: boolean}[];
  onPickNote?: (id: string) => void;
  /** a layer dragged to a new time and/or track (剪映-style: up/down finds or makes a track) */
  onMoveClip?: (id: string, at: number, dest: Dest) => void;
};

type Move = {id: string; x0: number; y0: number; at0: number; len: number; from: number; tag: string; moved: boolean; at: number; dest: Dest | null};

/** A red strip whose strength is the chance of a cut, as one CSS gradient (no element per sample). */
function heat(c: Clip, o: {start: number; step: number; p: number[]}, len: number): string {
  const stops: string[] = [];
  const n = Math.max(1, Math.round(len / o.step));
  for (let k = 0; k < n; k++) {
    const i = Math.round((c.in + k * o.step * c.speed - o.start) / o.step);
    const p = o.p[i] ?? 0;
    const a = p < 0.4 ? 0 : (p - 0.4) / 0.6;
    stops.push(`rgba(224,138,122,${a.toFixed(2)}) ${((k / n) * 100).toFixed(2)}% ${(((k + 1) / n) * 100).toFixed(2)}%`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** Clip looks by tag: fill, edge, label colour. */
const LOOK: Record<string, {fill: string; edge: string; text: string}> = {
  video: {fill: "linear-gradient(180deg,#4b7b98,#3a6580)", edge: "#8fb8d4", text: "#f1f6f8"},
  audio: {fill: "linear-gradient(180deg,#5d8a62,#4a7350)", edge: "#a3c99a", text: "#f2f8ee"},
  iframe: {fill: "linear-gradient(180deg,#b5924d,#9a7a3b)", edge: "#e6c278", text: "#fffaf0"},
  img: {fill: "linear-gradient(180deg,#7c70b2,#685d9b)", edge: "#bcb1e6", text: "#f6f3ff"},
};
const ROW = 30;
const MAIN_ROW = 54;
const LABEL_W = 124;
const NOTE_ROW = 22;
const RULER = 28;

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

const FX_NAMES: Record<string, string> = {titles: "片名", doodles: "贴纸", sounds: "音效", opener: "片头音乐", music: "音乐", captions: "字幕"};

const FX_ICONS: Record<string, LucideIcon> = {titles: Type, doodles: Sparkles, sounds: AudioLines, opener: Music, music: Music, captions: Captions};

/** The icon at the head of a track: what kind of thing is on it. */
function trackIcon(f: Film, i: number, main: number): LucideIcon {
  if (i === main) return FileVideo;
  const fx = get(f.tracks[i].attrs, "data-aicut-fx");
  if (fx && FX_ICONS[fx]) return FX_ICONS[fx];
  const tags = clips(f.tracks[i]).map((c) => c.tag);
  if (tags.length && tags.every((t) => t === "audio")) return Music;
  if (tags.includes("img")) return ImageIcon;
  return Type;
}

function trackName(f: Film, i: number, main: number): string {
  if (i === main) return tx("主轨");
  const fx = get(f.tracks[i].attrs, "data-aicut-fx");
  if (fx) return FX_NAMES[fx] ? tx(FX_NAMES[fx]) : fx;
  const tag = get(f.tracks[i].attrs, "data-aicut") ?? get(f.tracks[i].attrs, "data-fx");
  return tag ? String(tag) : tx("轨道 {n}", {n: i + 1});
}

export function Timeline(p: Props) {
  const main = mainTrack(p.film);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{id: string; edge: "in" | "out"; t: number; x0: number; moved: boolean} | null>(null);
  const width = Math.max(p.total, 1) * p.pxPerSec + LABEL_W + 200;
  const [mv, setMv] = useState<Move | null>(null);

  const timeAt = (clientX: number) => {
    const el = scroller.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft - LABEL_W;
    return Math.max(0, x / p.pxPerSec);
  };

  // keep the playhead in view while playing
  useEffect(() => {
    const el = scroller.current;
    if (!el || drag) return;
    const x = p.playhead * p.pxPerSec + LABEL_W;
    if (x < el.scrollLeft + LABEL_W || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - LABEL_W - 80;
  }, [p.playhead, p.pxPerSec, drag]);

  useEffect(() => {
    if (!drag) return;
    // a press that does not move is a click (select), not a trim
    const move = (e: MouseEvent) =>
      setDrag((d) => d && (d.moved || Math.abs(e.clientX - d.x0) > 3 ? {...d, t: timeAt(e.clientX), moved: true} : d));
    const up = () => {
      setDrag((d) => {
        if (d?.moved) p.onTrim(d.id, d.edge, d.t);
        return null;
      });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up, {once: true});
    return () => window.removeEventListener("mousemove", move);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id, drag?.edge]);

  const clickClip = (e: RMouseEvent, c: Clip) => {
    e.stopPropagation();
    if (e.shiftKey || e.metaKey) p.onSelect(p.selected.includes(c.id) ? p.selected.filter((x) => x !== c.id) : [...p.selected, c.id]);
    else p.onSelect([c.id]);
    p.onSeek(timeAt(e.clientX));
  };

  // overlapping notes stack in lanes, so none hides another
  const lanes: number[] = [];
  const laneEnds: number[] = [];
  for (const n of [...(p.notes ?? [])].sort((x, y) => x.from - y.from)) {
    let k = laneEnds.findIndex((e) => e <= n.from + 1e-3);
    if (k < 0) k = laneEnds.push(0) - 1;
    laneEnds[k] = n.to;
    lanes[p.notes!.indexOf(n)] = k;
  }
  const noteRow = Math.max(1, laneEnds.length) * (NOTE_ROW - 4) + 4;
  const rowH = (i: number) => (i === main ? MAIN_ROW : ROW);
  const rowTop = (i: number) => RULER + noteRow + p.film.tracks.slice(0, i).reduce((a, _, k) => a + rowH(k), 0);

  /** Where a pointer at this content y would drop a layer: onto a track (its middle), or a new track (near an edge). */
  const destAt = (y: number, tag: string): Dest => {
    const n = p.film.tracks.length;
    if (y < rowTop(0) + rowH(0) * 0.25) return {newAt: 0};
    for (let i = 0; i < n; i++) {
      const top = rowTop(i), h = rowH(i);
      if (y < top || y >= top + h) continue;
      const r = (y - top) / h;
      if (r < 0.25) return {newAt: i};
      if (r > 0.75) return {newAt: i + 1};
      return i === main ? {newAt: tag === "audio" ? main + 1 : main} : {track: i};
    }
    return {newAt: n};
  };
  const clampDest = (d: Dest, tag: string): Dest => {
    // pictures (pages, images) must stay above the main track, or the footage would hide them
    if (tag === "audio") return d;
    if ("newAt" in d) return {newAt: Math.min(d.newAt, main)};
    return d.track > main ? {newAt: main} : d;
  };

  useEffect(() => {
    if (!mv) return;
    const el = scroller.current!;
    const move = (e: MouseEvent) =>
      setMv((m) => {
        if (!m) return m;
        const dx = e.clientX - m.x0, dy = e.clientY - m.y0;
        if (!m.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return m;
        let at = Math.max(0, m.at0 + dx / p.pxPerSec);
        const ph = p.playhead; // snap the start or the end to the playhead
        if (Math.abs(at - ph) * p.pxPerSec < 6) at = ph;
        else if (Math.abs(at + m.len - ph) * p.pxPerSec < 6) at = ph - m.len;
        const y = e.clientY - el.getBoundingClientRect().top + el.scrollTop;
        let dest = clampDest(destAt(y, m.tag), m.tag);
        if ("track" in dest) {
          // a track with something already there at that time: it will go on a new track, so show that
          const busy = clips(p.film.tracks[dest.track]).some((o) => o.id !== m.id && o.at < at + m.len - 1e-3 && o.at + length(o, p.durations) > at + 1e-3);
          if (busy) dest = {newAt: dest.track};
        }
        return {...m, moved: true, at, dest};
      });
    const up = () =>
      setMv((m) => {
        if (m?.moved && m.dest) {
          const same = "track" in m.dest && m.dest.track === m.from && Math.abs(m.at - m.at0) < 1e-3;
          if (!same) p.onMoveClip?.(m.id, m.at, m.dest);
        }
        return null;
      });
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up, {once: true});
    return () => window.removeEventListener("mousemove", move);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mv?.id]);

  const ticks: number[] = [];
  const step = p.pxPerSec > 40 ? 1 : p.pxPerSec > 12 ? 5 : p.pxPerSec > 4 ? 10 : 30;
  for (let t = 0; t <= p.total + step; t += step) ticks.push(t);
  const minor = step / 5; // small marks between the labelled ones

  return (
    <div
      ref={scroller}
      className="relative h-full select-none overflow-auto bg-ed-bg text-[11px] text-ed-sub"
      onMouseDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).dataset.edge) p.onSeek(timeAt(e.clientX));
      }}
    >
      <div style={{width}} className="relative">
        {/* ruler */}
        <div className="sticky top-0 z-30 flex border-b border-ed-line bg-ed-panel" style={{height: RULER}}>
          <div className="sticky left-0 z-10 shrink-0 border-r border-ed-line bg-ed-panel" style={{width: LABEL_W}} />
          <div
            className="relative flex-1"
            style={{
              backgroundImage: `repeating-linear-gradient(to right, rgb(var(--ed-line2)) 0 1px, transparent 1px ${minor * p.pxPerSec}px)`,
              backgroundSize: "100% 5px",
              backgroundRepeat: "repeat-x",
              backgroundPosition: "0 100%",
            }}
          >
            {ticks.map((t) => (
              <div key={t} className="absolute bottom-0 h-full border-l border-ed-line2 pl-1.5 pt-1 text-[10px] tabular-nums text-ed-mute" style={{left: t * p.pxPerSec}}>
                {fmt(t)}
              </div>
            ))}
          </div>
        </div>
        {/* the person's notes */}
        <div className="relative flex border-b border-ed-line" style={{height: noteRow}}>
          <div className="sticky left-0 z-10 flex shrink-0 items-center gap-2 border-r border-ed-line bg-ed-panel px-3 text-monet-sun/90" style={{width: LABEL_W}}>
            <Tag size={13} />
            {tx("标注")}
          </div>
          <div className="relative flex-1">
            {p.notes?.map((n, ni) => (
              <div
                key={n.id}
                title={n.label}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  p.onPickNote?.(n.id);
                }}
                className={`absolute h-4 cursor-pointer overflow-hidden whitespace-nowrap rounded-full px-2 text-[10px] font-medium leading-4 text-black/85 shadow-sm ${
                  n.active ? "ring-2 ring-white" : ""
                } ${n.done ? "opacity-35" : ""}`}
                style={{
                  left: n.from * p.pxPerSec,
                  top: 3 + (lanes[ni] ?? 0) * (NOTE_ROW - 4),
                  width: Math.max(4, (n.to - n.from) * p.pxPerSec - 1),
                  background: n.verdict === "bad" ? "#e08a7a" : n.verdict === "good" ? "#86ad7c" : "#e6c278",
                }}
              >
                {n.label}
              </div>
            ))}
          </div>
        </div>
        {p.film.tracks.map((tr, i) => {
          const h = i === main ? MAIN_ROW : ROW;
          const Icon = trackIcon(p.film, i, main);
          return (
            <div key={i} className={`relative flex border-b border-ed-line ${i === main ? "bg-white/[0.02]" : ""}`} style={{height: h}}>
              <div
                className={`sticky left-0 z-10 flex shrink-0 items-center gap-2 overflow-hidden border-r border-ed-line bg-ed-panel px-3 ${i === main ? "font-medium text-ed-text" : "text-ed-mute"}`}
                style={{width: LABEL_W}}
              >
                <Icon size={13} className="shrink-0" />
                <span className="truncate">{trackName(p.film, i, main)}</span>
              </div>
              <div className="relative flex-1">
                {clips(tr).map((c) => {
                  const len = length(c, p.durations);
                  const sel = p.selected.includes(c.id);
                  const look = LOOK[c.tag] ?? LOOK.video;
                  return (
                    <div
                      key={c.id}
                      title={`${c.id}  ${fmt(c.at)}–${fmt(c.at + len)}  ${c.src}`}
                      onMouseDown={(e) => {
                        clickClip(e, c);
                        if (i !== main && p.onMoveClip && e.button === 0 && !e.shiftKey && !e.metaKey)
                          setMv({id: c.id, x0: e.clientX, y0: e.clientY, at0: c.at, len, from: i, tag: c.tag, moved: false, at: c.at, dest: null});
                      }}
                      className={`absolute top-[3px] overflow-hidden rounded-[5px] px-1.5 text-[10.5px] font-medium leading-[22px] ${sel ? "z-[5] brightness-110" : "hover:brightness-110"}`}
                      style={{
                        left: c.at * p.pxPerSec,
                        width: Math.max(2, len * p.pxPerSec - 1),
                        height: h - 6,
                        background: look.fill,
                        boxShadow: sel ? "inset 0 0 0 2px #fffdf6, 0 0 0 2px rgb(var(--accent) / .85)" : `inset 0 1px 0 ${look.edge}, inset 0 0 0 1px ${look.edge}55`,
                        color: look.text,
                        opacity: mv?.moved && mv.id === c.id ? 0.35 : isMuted(c) && c.tag !== "iframe" ? 0.5 : 1,
                        cursor: i !== main && p.onMoveClip ? "grab" : undefined,
                      }}
                    >
                      {i === main &&
                        (() => {
                          const o = p.odds?.(c);
                          return o ? (
                            <div className="pointer-events-none absolute left-0 top-0 h-1.5 w-full" style={{background: heat(c, o, len)}} />
                          ) : null;
                        })()}
                      {i === main &&
                        p.speech?.(c).map(([a, b], k) => (
                          <div
                            key={k}
                            className="pointer-events-none absolute bottom-1 h-1 rounded-full bg-monet-sun/80"
                            style={{left: (a - c.at) * p.pxPerSec, width: Math.max(1, (b - a) * p.pxPerSec)}}
                          />
                        ))}
                      <span className="flex items-center gap-1 whitespace-nowrap">
                        {isMuted(c) && <VolumeX size={11} className="shrink-0" />}
                        {c.speed !== 1 && <span className="rounded bg-black/30 px-1 text-[9.5px]">{c.speed}×</span>}
                        {c.id}
                      </span>
                      {i === main &&
                        len * p.pxPerSec >= 24 &&
                        (["in", "out"] as const).map((edge) => (
                          <div
                            key={edge}
                            data-edge={edge}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              p.onSelect([c.id]);
                              setDrag({id: c.id, edge, t: edge === "in" ? c.at : c.at + len, x0: e.clientX, moved: false});
                            }}
                            className="absolute top-0 h-full w-2 cursor-ew-resize hover:bg-white/50"
                            style={{[edge === "in" ? "left" : "right"]: 0}}
                          />
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {p.marks?.map((m, k) => (
          <div
            key={k}
            className={`pointer-events-none absolute h-1 rounded-full ${m.active ? "bg-accent" : "bg-accent/45"}`}
            style={{top: RULER + noteRow + 1, left: LABEL_W + m.from * p.pxPerSec, width: Math.max(2, (m.to - m.from) * p.pxPerSec)}}
          />
        ))}
        {mv?.moved && mv.dest && (
          "track" in mv.dest ? (
            <div
              className="pointer-events-none absolute z-20 rounded-[5px] border-2 border-dashed border-white bg-white/15"
              style={{left: LABEL_W + mv.at * p.pxPerSec, top: rowTop(mv.dest.track) + 3, width: Math.max(4, mv.len * p.pxPerSec), height: rowH(mv.dest.track) - 6}}
            />
          ) : (
            <div className="pointer-events-none absolute z-20" style={{left: 0, top: rowTop(mv.dest.newAt) - 2, width: "100%"}}>
              <div className="h-0.5 bg-accent" />
              <div
                className="absolute -top-2 rounded-[5px] border-2 border-dashed border-accent bg-accent/25 px-1.5 text-[10px] text-white"
                style={{left: LABEL_W + mv.at * p.pxPerSec, width: Math.max(40, mv.len * p.pxPerSec), height: 18}}
              >
                {tx("新轨道")}
              </div>
            </div>
          )
        )}
        {drag && (
          <div className="pointer-events-none absolute top-0 h-full w-px bg-monet-sun" style={{left: LABEL_W + drag.t * p.pxPerSec}} />
        )}
        <div className="pointer-events-none absolute top-0 z-40 h-full w-px bg-ed-text shadow-[0_0_8px_rgb(var(--ed-text)/.35)]" style={{left: LABEL_W + p.playhead * p.pxPerSec}}>
          <div className="sticky top-0 -ml-[5.5px] h-0 w-0 border-x-[6px] border-t-[9px] border-x-transparent border-t-ed-text" style={{marginTop: RULER - 9}} />
        </div>
      </div>
    </div>
  );
}

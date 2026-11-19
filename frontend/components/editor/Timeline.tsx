"use client";
import {MouseEvent as RMouseEvent, useEffect, useRef, useState} from "react";
import {Clip, Durations, Film, clips, get, isMuted, length, mainTrack} from "@/lib/film/model";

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
};

/** A red strip whose strength is the chance of a cut, as one CSS gradient (no element per sample). */
function heat(c: Clip, o: {start: number; step: number; p: number[]}, len: number): string {
  const stops: string[] = [];
  const n = Math.max(1, Math.round(len / o.step));
  for (let k = 0; k < n; k++) {
    const i = Math.round((c.in + k * o.step * c.speed - o.start) / o.step);
    const p = o.p[i] ?? 0;
    const a = p < 0.4 ? 0 : (p - 0.4) / 0.6;
    stops.push(`rgba(239,68,68,${a.toFixed(2)}) ${((k / n) * 100).toFixed(2)}% ${(((k + 1) / n) * 100).toFixed(2)}%`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

const COLORS: Record<string, string> = {video: "#3b82f6", audio: "#10b981", iframe: "#f59e0b", img: "#a855f7"};
const ROW = 26;
const MAIN_ROW = 46;
const LABEL_W = 92;
const NOTE_ROW = 22;

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

const FX_NAMES: Record<string, string> = {titles: "片名", doodles: "贴纸", sounds: "音效", opener: "片头音乐"};

function trackName(f: Film, i: number, main: number): string {
  if (i === main) return "主轨";
  const fx = get(f.tracks[i].attrs, "data-aicut-fx");
  if (fx) return FX_NAMES[fx] ?? fx;
  const tag = get(f.tracks[i].attrs, "data-aicut") ?? get(f.tracks[i].attrs, "data-fx");
  return tag ? String(tag) : `轨道 ${i + 1}`;
}

export function Timeline(p: Props) {
  const main = mainTrack(p.film);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{id: string; edge: "in" | "out"; t: number; x0: number; moved: boolean} | null>(null);
  const width = Math.max(p.total, 1) * p.pxPerSec + LABEL_W + 200;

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

  const ticks: number[] = [];
  const step = p.pxPerSec > 40 ? 1 : p.pxPerSec > 12 ? 5 : p.pxPerSec > 4 ? 10 : 30;
  for (let t = 0; t <= p.total + step; t += step) ticks.push(t);

  return (
    <div
      ref={scroller}
      className="relative h-full select-none overflow-auto bg-neutral-950 text-[11px] text-neutral-300"
      onMouseDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).dataset.edge) p.onSeek(timeAt(e.clientX));
      }}
    >
      <div style={{width}} className="relative">
        {/* ruler */}
        <div className="sticky top-0 h-6 border-b border-neutral-800" style={{marginLeft: LABEL_W}}>
          {ticks.map((t) => (
            <div key={t} className="absolute top-0 h-full border-l border-neutral-700 pl-1 text-neutral-500" style={{left: t * p.pxPerSec}}>
              {fmt(t)}
            </div>
          ))}
        </div>
        {/* the person's notes */}
        <div className="relative flex border-b border-neutral-900" style={{height: NOTE_ROW}}>
          <div className="sticky left-0 z-10 flex w-[92px] shrink-0 items-center bg-neutral-950 px-2 text-amber-300/80">标注</div>
          <div className="relative flex-1">
            {p.notes?.map((n) => (
              <div
                key={n.id}
                title={n.label}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  p.onPickNote?.(n.id);
                }}
                className={`absolute top-[3px] h-4 cursor-pointer overflow-hidden whitespace-nowrap rounded-sm px-1 text-[10px] leading-4 text-black ${
                  n.active ? "ring-2 ring-white" : ""
                } ${n.done ? "opacity-40" : ""}`}
                style={{
                  left: n.from * p.pxPerSec,
                  width: Math.max(4, (n.to - n.from) * p.pxPerSec - 1),
                  background: n.verdict === "bad" ? "#f87171" : n.verdict === "good" ? "#34d399" : "#fbbf24",
                }}
              >
                {n.label}
              </div>
            ))}
          </div>
        </div>
        {p.film.tracks.map((tr, i) => {
          const h = i === main ? MAIN_ROW : ROW;
          return (
            <div key={i} className="relative flex border-b border-neutral-900" style={{height: h}}>
              <div className="sticky left-0 z-10 flex w-[92px] shrink-0 items-center truncate bg-neutral-950 px-2 text-neutral-500">
                {trackName(p.film, i, main)}
              </div>
              <div className="relative flex-1">
                {clips(tr).map((c) => {
                  const len = length(c, p.durations);
                  const sel = p.selected.includes(c.id);
                  return (
                    <div
                      key={c.id}
                      title={`${c.id}  ${fmt(c.at)}–${fmt(c.at + len)}  ${c.src}`}
                      onMouseDown={(e) => clickClip(e, c)}
                      className={`absolute top-[3px] overflow-hidden rounded-sm px-1 leading-5 text-white ${sel ? "ring-2 ring-white" : ""}`}
                      style={{
                        left: c.at * p.pxPerSec,
                        width: Math.max(2, len * p.pxPerSec - 1),
                        height: h - 6,
                        background: COLORS[c.tag],
                        opacity: isMuted(c) && c.tag !== "iframe" ? 0.55 : 0.9,
                      }}
                    >
                      {i === main &&
                        (() => {
                          const o = p.odds?.(c);
                          return o ? (
                            <div className="pointer-events-none absolute left-0 top-0 h-2 w-full" style={{background: heat(c, o, len)}} />
                          ) : null;
                        })()}
                      {i === main &&
                        p.speech?.(c).map(([a, b], k) => (
                          <div
                            key={k}
                            className="pointer-events-none absolute bottom-0 h-1.5 rounded-sm bg-yellow-300/90"
                            style={{left: (a - c.at) * p.pxPerSec, width: Math.max(1, (b - a) * p.pxPerSec)}}
                          />
                        ))}
                      <span className="whitespace-nowrap">
                        {c.speed !== 1 ? `${c.speed}× ` : ""}
                        {isMuted(c) ? "🔇 " : ""}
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
                            className="absolute top-0 h-full w-1.5 cursor-ew-resize hover:bg-white/40"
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
            className={`pointer-events-none absolute h-1.5 rounded-sm ${m.active ? "bg-fuchsia-400" : "bg-fuchsia-400/40"}`}
            style={{top: 24 + NOTE_ROW, left: LABEL_W + m.from * p.pxPerSec, width: Math.max(2, (m.to - m.from) * p.pxPerSec)}}
          />
        ))}
        {drag && (
          <div className="pointer-events-none absolute top-0 h-full w-px bg-yellow-300" style={{left: LABEL_W + drag.t * p.pxPerSec}} />
        )}
        <div className="pointer-events-none absolute top-0 z-20 h-full w-px bg-red-500" style={{left: LABEL_W + p.playhead * p.pxPerSec}} />
      </div>
    </div>
  );
}

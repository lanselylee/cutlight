"use client";
/**
 * 识别字幕: turn the voice into subtitle lines, pick a look from the 字幕样式 library, fix any line by hand.
 * Every change rewrites the line pages and lays them on the film again as one undoable edit (saved with 保存).
 */
import {useEffect, useRef, useState} from "react";
import {CaptionLine, CaptionPage, CaptionStyle, CaptionsState, captionsPages, captionsRecognize, captionsState, fileUrl} from "@/lib/film/api";
import {tx, txList} from "@/lib/i18n";

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

type Props = {
  project: string;
  /** whether the film has subtitles on it now */
  onFilm: boolean;
  /** footage second under the playhead (to highlight the line being said), or null */
  footageT: number | null;
  /** lay these pages on the film (an empty list takes subtitles off) */
  onPages: (src: string, pages: CaptionPage[], why: string) => void;
  /** jump to a footage second */
  onSeekFootage: (t: number) => void;
};

/** A style swatch drawn with the same fonts and colours the page uses. */
export function Swatch({s, on, project, onClick}: {s: CaptionStyle; on: boolean; project: string; onClick: () => void}) {
  void project;
  const stroke = s.stroke ? {WebkitTextStroke: `${(s.strokeW ?? 0.16) * 18}px ${s.stroke}`, paintOrder: "stroke fill"} : {};
  return (
    <button
      onClick={onClick}
      title={tx(s.name)}
      className={`flex h-12 flex-col items-center justify-center rounded bg-[linear-gradient(135deg,#8a9bb0,#c9b8a0)] ${on ? "ring-2 ring-pink-400" : "hover:ring-1 hover:ring-neutral-400"}`}
    >
      <span
        className="whitespace-nowrap rounded-full px-1.5 leading-6"
        style={{
          fontFamily: `"${s.font}"`,
          fontWeight: s.weight ?? 400,
          fontSize: 17,
          color: s.fill,
          letterSpacing: `${s.track ?? 0.05}em`,
          background: s.plate ? `${s.plate}${Math.round((s.plateAlpha ?? 0.9) * 255).toString(16).padStart(2, "0")}` : undefined,
          textShadow: s.shadow ? "0 1px 3px rgba(42,30,22,.6)" : undefined,
          ...stroke,
        }}
      >
        {tx("字幕样例")}
      </span>
      <span className="text-[10px] text-white/90 [text-shadow:0_1px_2px_#000]">{tx(s.name)}</span>
    </button>
  );
}

export function CaptionsPanel({project, onFilm, footageT, onPages, onSeekFootage}: Props) {
  const [st, setSt] = useState<CaptionsState | null>(null);
  const [lines, setLines] = useState<CaptionLine[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const wasRunning = useRef(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    captionsState(project).then((s) => {
      setSt(s);
      setLines(s.lines);
    }, () => setSt(null));
  }, [project]);

  // the project's fonts, so the swatches look like the real thing
  const fonts = st ? [...new Set(st.styles.map((s) => s.font))] : [];
  const fontCss = fonts.map((f) => `@font-face{font-family:"${f}";src:url("${fileUrl(project, `_aicut/fonts/${f}.ttf`)}")}`).join("");

  const lay = async (body: Parameters<typeof captionsPages>[1], why: string) => {
    setBusy(tx("生成字幕…"));
    setErr(null);
    try {
      const r = await captionsPages(project, body);
      onPages(r.src, r.pages, why);
      setSt((s) => (s ? {...s, ...body} as CaptionsState : s));
    } catch (e) {
      setErr(tx("字幕没生成：{e}", {e: String(e)}));
    } finally {
      setBusy(null);
    }
  };

  // recognition runs on the server: poll, then lay the new lines on the film
  useEffect(() => {
    if (!st?.job?.running) {
      if (wasRunning.current && st && !st.job?.error) {
        setLines(st.lines);
        lay({}, tx("识别字幕"));
      }
      wasRunning.current = false;
      return;
    }
    wasRunning.current = true;
    const id = setInterval(async () => setSt(await captionsState(project)), 1500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.job?.running, project]);

  const recognize = async () => {
    setErr(null);
    try {
      setSt(await captionsRecognize(project));
    } catch (e) {
      setErr(tx("识别没开始：{e}", {e: String(e)}));
    }
  };

  const editLine = (id: string, text: string) => setLines((ls) => ls.map((l) => (l.id === id ? {...l, text} : l)));
  const commitLine = (id: string) => {
    const before = st?.lines.find((l) => l.id === id)?.text;
    const now = lines.find((l) => l.id === id)?.text;
    if (before === undefined || now === undefined || before === now) return;
    // a word fixed by hand goes into the word list too, so the next recognition gets it right
    const replace = [...(st?.replace ?? [])];
    if (before.length <= 12 && now.length <= 12) {
      const [a, b] = diffWord(before, now);
      if (a && b && a.length >= 2 && !replace.some(([x]) => x === a)) replace.push([a, b]);
    }
    setSt((s) => (s ? {...s, lines, replace} : s));
    lay({lines, replace}, tx("改字幕"));
  };

  const running = !!st?.job?.running;
  const nowLine = footageT === null ? null : lines.find((l) => l.from <= footageT && footageT < l.to)?.id;

  return (
    <div className="space-y-2 border-t border-neutral-800 pt-3">
      <style>{fontCss}</style>
      <div className="flex items-center justify-between">
        <button className="whitespace-nowrap text-sm font-medium text-white" onClick={() => setOpen((o) => !o)}>
          💬 {tx("识别字幕")} {lines.length ? <span className="text-neutral-400">{tx("（{n} 句）", {n: lines.length})}</span> : null}
        </button>
        <div className="flex gap-1">
          <button className="whitespace-nowrap rounded bg-pink-600 px-2 py-0.5 text-white hover:bg-pink-500 disabled:opacity-40" disabled={running || !!busy} onClick={recognize}
            title={tx("把配音转成字幕（约半分钟）；会按你改过的词自动替换")}>
            {tx(running ? "识别中…" : lines.length ? "重新识别" : "识别字幕")}
          </button>
          {onFilm && (
            <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={() => st?.src && onPages(st.src, [], tx("去掉字幕"))} title={tx("从片子上去掉字幕（可撤销）")}>
              {tx("去掉")}
            </button>
          )}
          {!onFilm && lines.length > 0 && (
            <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={() => lay({}, tx("加上字幕"))}>
              {tx("加到片子上")}
            </button>
          )}
        </div>
      </div>
      {open && st && (
        <>
          <div className="text-neutral-400">{tx("字幕样式")}</div>
          <div className="grid grid-cols-4 gap-1">
            {st.styles.map((s) => (
              <Swatch key={s.key} s={s} on={st.style === s.key} project={project} onClick={() => lines.length && lay({style: s.key}, tx("字幕样式：{name}", {name: tx(s.name)}))} />
            ))}
          </div>
          {(["size", "y"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-neutral-200">{tx(k === "size" ? "字号" : "位置")}</span>
              <input
                type="range"
                min={k === "size" ? 36 : 0.55}
                max={k === "size" ? 80 : 0.92}
                step={k === "size" ? 1 : 0.01}
                value={st[k]}
                onChange={(e) => setSt({...st, [k]: Number(e.target.value)})}
                onMouseUp={() => lines.length && lay({[k]: st[k]}, tx(k === "size" ? "字幕字号" : "字幕位置"))}
                onKeyDown={(e) => e.stopPropagation()}
                className="min-w-0 flex-1 accent-pink-400"
              />
              <span className="w-9 text-right tabular-nums">{k === "size" ? st.size : `${Math.round(st.y * 100)}%`}</span>
            </label>
          ))}
          {busy && <div className="text-neutral-400">{busy}</div>}
          {st.job?.error && <div className="break-all text-red-400">{tx("识别出错：{e}", {e: st.job.error})}</div>}
          {err && <div className="text-red-400">{err}</div>}
          {!!st.fixed?.length && (
            <div className="text-neutral-500" title={tx("Gemini 按读音改正的词，不对可以在下面直接改")}>
              {tx("已自动改正：")}{txList(st.fixed.filter(([a]) => a !== "!").map(([a, b]) => `${a}→${b}`))}
            </div>
          )}
          {lines.length > 0 && (
            <div className="max-h-72 space-y-0.5 overflow-y-auto pr-1">
              {lines.map((l) => (
                <div key={l.id} className={`flex items-center gap-1 rounded px-1 ${l.id === nowLine ? "bg-pink-500/20" : ""}`}>
                  <button className="w-11 shrink-0 text-left tabular-nums text-neutral-500 hover:text-white" onClick={() => onSeekFootage(Math.min(l.from + 0.2, (l.from + l.to) / 2))} title={tx("跳到这句")}>
                    {fmt(l.from)}
                  </button>
                  <input
                    value={l.text}
                    onChange={(e) => editLine(l.id, e.target.value)}
                    onBlur={() => commitLine(l.id)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                    className="min-w-0 flex-1 rounded bg-transparent px-1 text-neutral-100 outline-none hover:bg-neutral-800 focus:bg-neutral-800 focus:ring-1 focus:ring-pink-400"
                  />
                </div>
              ))}
            </div>
          )}
          {!lines.length && !running && <div className="text-neutral-500">{tx("点「识别字幕」，把配音转成一句句字幕；样式可以随时换，每句都能改字。")}</div>}
        </>
      )}
    </div>
  );
}

/** The changed middle of two versions of a line ("我在丰丹百路" → "我在枫丹白露" gives ["丰丹百路", "枫丹白露"]). */
function diffWord(a: string, b: string): [string, string] {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [a.slice(i, a.length - j), b.slice(i, b.length - j)];
}

"use client";
/**
 * 识别字幕: turn the voice into subtitle lines, pick a look from the 字幕样式 library, fix any line by hand.
 * Every change rewrites the line pages and lays them on the film again as one undoable edit (saved with 保存).
 */
import {useEffect, useRef, useState} from "react";
import {CaptionLine, CaptionPage, CaptionStyle, CaptionsState, captionsPages, captionsRecognize, captionsState, fileUrl} from "@/lib/film/api";
import {tx, txList} from "@/lib/i18n";
import {Captions, EyeOff, LoaderCircle, Plus} from "lucide-react";
import {Button, ErrorText, Hint, Section, Slider} from "./ui";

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
      onClick={(e) => {
        onClick();
        e.currentTarget.blur();
      }}
      data-tip={tx(s.name)}
      className={`group flex flex-col overflow-hidden rounded-lg text-left ring-1 transition ${on ? "ring-2 ring-accent" : "ring-ed-line2 hover:ring-ed-mute"}`}
    >
      <span className="grid h-11 w-full place-items-center bg-[linear-gradient(135deg,#4f7585,#8c84b0_55%,#9fb58c)]">
        <span
          className="whitespace-nowrap rounded-full px-1.5 leading-6"
          style={{
            fontFamily: `"${s.font}"`,
            fontWeight: s.weight ?? 400,
            fontSize: 16,
            color: s.fill,
            letterSpacing: `${s.track ?? 0.05}em`,
            background: s.plate ? `${s.plate}${Math.round((s.plateAlpha ?? 0.9) * 255).toString(16).padStart(2, "0")}` : undefined,
            textShadow: s.shadow ? "0 1px 3px rgba(42,30,22,.6)" : undefined,
            ...stroke,
          }}
        >
          {tx("示例")}
        </span>
      </span>
      <span className={`w-full truncate px-1.5 py-1 text-[10px] ${on ? "bg-accent/20 text-accent-ink" : "bg-ed-raised text-ed-sub"}`}>{tx(s.name)}</span>
    </button>
  );
}

export function CaptionsPanel({project, onFilm, footageT, onPages, onSeekFootage}: Props) {
  const [st, setSt] = useState<CaptionsState | null>(null);
  const [lines, setLines] = useState<CaptionLine[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const wasRunning = useRef(false);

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
    <>
      <style>{fontCss}</style>
      <Section>
        <div className="flex gap-1.5">
          <Button variant="primary" className="flex-1" icon={running ? LoaderCircle : Captions} disabled={running || !!busy} onClick={recognize} tip={tx("把配音转成字幕（约半分钟）；会按你改过的词自动替换")} tipSide="bottom">
            {tx(running ? "识别中…" : lines.length ? "重新识别" : "识别字幕")}
          </Button>
          {onFilm && (
            <Button variant="ghost" icon={EyeOff} onClick={() => st?.src && onPages(st.src, [], tx("去掉字幕"))} tip={tx("从片子上去掉字幕（可撤销）")} tipSide="bottom-end">
              {tx("去掉")}
            </Button>
          )}
          {!onFilm && lines.length > 0 && (
            <Button icon={Plus} onClick={() => lay({}, tx("加上字幕"))}>
              {tx("加到片子上")}
            </Button>
          )}
        </div>
        {busy && (
          <div className="flex items-center gap-2 text-[12px] text-ed-sub">
            <LoaderCircle size={13} className="animate-spin" />
            {busy}
          </div>
        )}
        {st?.job?.error && <ErrorText>{tx("识别出错：{e}", {e: st.job.error})}</ErrorText>}
        {err && <ErrorText>{err}</ErrorText>}
        {!lines.length && !running && <Hint>{tx("点「识别字幕」，把配音转成一句句字幕；样式可以随时换，每句都能改字。")}</Hint>}
      </Section>
      {st && (
        <Section title={tx("字幕样式")}>
          <div className="grid grid-cols-4 gap-1.5">
            {st.styles.map((s) => (
              <Swatch key={s.key} s={s} on={st.style === s.key} project={project} onClick={() => lines.length && lay({style: s.key}, tx("字幕样式：{name}", {name: tx(s.name)}))} />
            ))}
          </div>
          {(["size", "y"] as const).map((k) => (
            <Slider
              key={k}
              label={tx(k === "size" ? "字号" : "位置")}
              min={k === "size" ? 36 : 0.55}
              max={k === "size" ? 80 : 0.92}
              step={k === "size" ? 1 : 0.01}
              value={st[k]}
              onChange={(v) => setSt({...st, [k]: v})}
              onCommit={() => lines.length && lay({[k]: st[k]}, tx(k === "size" ? "字幕字号" : "字幕位置"))}
              format={(v) => (k === "size" ? String(v) : `${Math.round(v * 100)}%`)}
              labelWidth={44}
            />
          ))}
        </Section>
      )}
      {st && lines.length > 0 && (
        <Section title={tx("{n} 句", {n: lines.length})}>
          {!!st.fixed?.length && (
            <Hint className="rounded-md bg-ed-raised px-2.5 py-1.5">
              <span data-tip={tx("Gemini 按读音改正的词，不对可以在下面直接改")} data-tip-side="bottom">
                {tx("已自动改正：")}
                {txList(st.fixed.filter(([a]) => a !== "!").map(([a, b]) => `${a}→${b}`))}
              </span>
            </Hint>
          )}
          <div className="-mx-1.5 space-y-px">
            {lines.map((l) => (
              <div key={l.id} className={`flex items-center gap-1 rounded-md px-1.5 ${l.id === nowLine ? "bg-accent/15" : "hover:bg-ed-raised"}`}>
                <button
                  className={`w-10 shrink-0 text-left text-[11px] tabular-nums ${l.id === nowLine ? "text-accent-ink" : "text-ed-mute hover:text-ed-text"}`}
                  onClick={() => onSeekFootage(Math.min(l.from + 0.2, (l.from + l.to) / 2))}
                  title={tx("跳到这句")}
                >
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
                  className="h-7 min-w-0 flex-1 rounded bg-transparent px-1.5 text-[13px] text-ed-text outline-none focus:bg-ed-bg focus:ring-1 focus:ring-accent"
                />
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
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

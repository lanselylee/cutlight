"use client";
/**
 * 文字: change a text layer (a telop, chapter card, label…) — its words, size, font and look — in the right panel.
 * The look comes from the same library as the subtitles (字幕样式), so captions and text can match.
 * Each change rewrites the layer's page (and the effects plan, so a rebuild keeps it) and reloads it in the picture.
 */
import {useEffect, useState} from "react";
import {CaptionStyle, PageSpec, captionsState, fileUrl, pageSave, pageSpec} from "@/lib/film/api";
import {Swatch} from "./Captions";
import {tx} from "@/lib/i18n";

export const FONTS: [string, string][] = [
  ["AicutRoundSoft", "圆体 · 细"],
  ["AicutRound", "圆体 · 粗"],
  ["AicutBubble", "泡泡体"],
  ["HanziPen", "手写"],
  ["AicutSans", "黑体"],
  ["AicutSerif", "衬线"],
  ["AicutDisplay", "标题体"],
  ["AicutDidot", "Didot"],
];

const TEXT_KEYS: [string, string][] = [["title", "标题"], ["text", "文字"], ["sub", "副标题"], ["when", "标签"], ["name", "名字"], ["line", "一句话"], ["bye", "结束语"], ["no", "编号"]];

type Line = {text: string; size?: number; font?: string; fill?: string; stroke?: string; strokeWidth?: number; outer?: string | null; plain?: boolean} & Record<string, unknown>;

/** A library look on a telop: plain (soft shadow), outlined, or on a plate. */
function styled(spec: PageSpec, s: CaptionStyle): PageSpec {
  const lines = ((spec.lines as Line[]) ?? []).map((ln) => {
    const base = {...ln, font: s.font, fill: s.fill};
    if (s.stroke) return {...base, plain: false, stroke: s.stroke, strokeWidth: s.strokeW ?? 0.16, outer: null};
    return {...base, plain: true};
  });
  const out: PageSpec = {...spec, lines};
  if (s.plate) {
    const a = Math.round((s.plateAlpha ?? 0.9) * 255).toString(16).padStart(2, "0");
    out.box = {fill: `${s.plate}${a}`, radius: (lines[0]?.size ?? 90) * (s.radius ?? 0.5) * 1.6, pad: 22};
  } else delete out.box;
  return out;
}

type Props = {project: string; id: string; src: string; onSaved: (src: string, v: number) => void};

export function TextInspector({project, id, src, onSaved}: Props) {
  const [spec, setSpec] = useState<PageSpec | null>(null);
  const [styles, setStyles] = useState<CaptionStyle[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSpec(null);
    setErr(null);
    pageSpec(project, src).then((r) => setSpec(r.spec), (e) => setErr(String(e)));
  }, [project, src]);
  useEffect(() => {
    captionsState(project).then((s) => setStyles(s.styles), () => {});
  }, [project]);

  const save = async (next: PageSpec) => {
    setSpec(next);
    setSaving(true);
    try {
      const r = await pageSave(project, src, next);
      onSaved(src, r.v);
    } catch (e) {
      setErr(tx("没存上：{e}", {e: String(e)}));
    } finally {
      setSaving(false);
    }
  };

  if (err) return <div className="border-t border-neutral-800 pt-3 text-neutral-500">{tx("「{id}」没有可改的文字设置", {id})}</div>;
  if (!spec) return null;
  const lines = spec.lines as Line[] | undefined;
  const isTelop = Array.isArray(lines);
  const size = isTelop ? lines![0]?.size ?? 92 : (spec.size as number | undefined);
  const font = isTelop ? lines![0]?.font ?? (lines![0]?.plain ? "AicutRoundSoft" : "AicutRound") : undefined;
  const fontCss = FONTS.map(([f]) => `@font-face{font-family:"${f}";src:url("${fileUrl(project, `_aicut/fonts/${f}.ttf`)}")}`).join("");

  const setSize = (v: number, commit: boolean) => {
    let next: PageSpec;
    if (isTelop) {
      const k = v / (lines![0]?.size ?? 92);
      next = {...spec, lines: lines!.map((ln) => ({...ln, size: Math.round((ln.size ?? 92) * k)}))};
    } else next = {...spec, size: v};
    if (commit) save(next);
    else setSpec(next);
  };

  return (
    <div className="space-y-2 border-t border-neutral-800 pt-3">
      <style>{fontCss}</style>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-white">🔤 {tx("文字")} · {id}</span>
        {saving && <span className="text-neutral-500">{tx("保存中…")}</span>}
      </div>
      {isTelop &&
        lines!.map((ln, i) => (
          <input
            key={i}
            value={ln.text}
            onChange={(e) => setSpec({...spec, lines: lines!.map((x, j) => (j === i ? {...x, text: e.target.value} : x))})}
            onBlur={() => save(spec)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="w-full rounded bg-neutral-800 px-2 py-1 text-neutral-100 outline-none focus:ring-1 focus:ring-pink-400"
          />
        ))}
      {!isTelop &&
        TEXT_KEYS.filter(([k]) => typeof spec[k] === "string").map(([k, label]) => (
          <label key={k} className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-neutral-400">{tx(label)}</span>
            <input
              value={spec[k] as string}
              onChange={(e) => setSpec({...spec, [k]: e.target.value})}
              onBlur={() => save(spec)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="min-w-0 flex-1 rounded bg-neutral-800 px-2 py-1 text-neutral-100 outline-none focus:ring-1 focus:ring-pink-400"
            />
          </label>
        ))}
      {size !== undefined && (
        <label className="flex items-center gap-2">
          <span className="w-12 shrink-0 text-neutral-200">{tx("字号")}</span>
          <input
            type="range"
            min={30}
            max={180}
            value={size}
            onChange={(e) => setSize(Number(e.target.value), false)}
            onMouseUp={(e) => setSize(Number((e.target as HTMLInputElement).value), true)}
            onKeyDown={(e) => e.stopPropagation()}
            className="min-w-0 flex-1 accent-pink-400"
          />
          <span className="w-8 text-right tabular-nums">{size}</span>
        </label>
      )}
      {isTelop && (
        <>
          <label className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-neutral-200">{tx("字体")}</span>
            <select
              value={font}
              onChange={(e) => save({...spec, lines: lines!.map((ln) => ({...ln, font: e.target.value}))})}
              className="min-w-0 flex-1 rounded bg-neutral-800 px-1 py-1 text-neutral-100"
              style={{fontFamily: `"${font}"`}}
            >
              {FONTS.map(([f, name]) => (
                <option key={f} value={f} style={{fontFamily: `"${f}"`}}>
                  {tx(name)}
                </option>
              ))}
            </select>
          </label>
          {styles.length > 0 && (
            <>
              <div className="text-neutral-400">{tx("样式（和字幕同一个样式库）")}</div>
              <div className="grid grid-cols-4 gap-1">
                {styles.map((s) => (
                  <Swatch key={s.key} s={s} on={false} project={project} onClick={() => save(styled(spec, s))} />
                ))}
              </div>
            </>
          )}
        </>
      )}
      <div className="text-neutral-500">{tx("位置：在画面上直接拖动文字。")}</div>
    </div>
  );
}

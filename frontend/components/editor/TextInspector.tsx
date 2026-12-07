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
import {LoaderCircle} from "lucide-react";
import {Hint, Section, Slider, TextField} from "./ui";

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

  if (err)
    return (
      <Section>
        <Hint>{tx("「{id}」没有可改的文字设置", {id})}</Hint>
      </Section>
    );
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
    <>
      <style>{fontCss}</style>
      <Section title={tx("文字")} right={saving ? <span className="flex items-center gap-1 text-[11px] text-ed-mute"><LoaderCircle size={11} className="animate-spin" />{tx("保存中…")}</span> : null}>
        {isTelop &&
          lines!.map((ln, i) => (
            <TextField
              key={i}
              value={ln.text}
              onChange={(v) => setSpec({...spec, lines: lines!.map((x, j) => (j === i ? {...x, text: v} : x))})}
              onCommit={() => save(spec)}
            />
          ))}
        {!isTelop &&
          TEXT_KEYS.filter(([k]) => typeof spec[k] === "string").map(([k, label]) => (
            <label key={k} className="flex items-center gap-3">
              <span className="w-14 shrink-0 text-[12px] text-ed-sub">{tx(label)}</span>
              <TextField value={spec[k] as string} onChange={(v) => setSpec({...spec, [k]: v})} onCommit={() => save(spec)} />
            </label>
          ))}
        {size !== undefined && (
          <Slider label={tx("字号")} min={30} max={180} value={size} onChange={(v) => setSize(v, false)} onCommit={(v) => setSize(v, true)} labelWidth={56} />
        )}
        {isTelop && (
          <label className="flex items-center gap-3">
            <span className="w-14 shrink-0 text-[12px] text-ed-sub">{tx("字体")}</span>
            <select
              value={font}
              onChange={(e) => save({...spec, lines: lines!.map((ln) => ({...ln, font: e.target.value}))})}
              className="h-8 min-w-0 flex-1 rounded-md border border-ed-line2 bg-ed-bg px-2 text-[13px] text-ed-text outline-none focus:border-accent"
              style={{fontFamily: `"${font}"`}}
            >
              {FONTS.map(([f, name]) => (
                <option key={f} value={f} style={{fontFamily: `"${f}"`}}>
                  {tx(name)}
                </option>
              ))}
            </select>
          </label>
        )}
        <Hint>{tx("位置：在画面上直接拖动文字。")}</Hint>
      </Section>
      {isTelop && styles.length > 0 && (
        <Section title={tx("样式（和字幕同一个样式库）")}>
          <div className="grid grid-cols-3 gap-1.5">
            {styles.map((s) => (
              <Swatch key={s.key} s={s} on={false} project={project} onClick={() => save(styled(spec, s))} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

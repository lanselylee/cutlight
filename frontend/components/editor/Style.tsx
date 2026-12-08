"use client";
/**
 * 风格参考: drop in a video the person likes; its pace, captions, colour and music mood come back as a style card,
 * and the parts they tick are put on their own film. Only the style is used: none of the reference's picture or
 * music goes into the film, and the reference is deleted after the analysis unless they ask to keep it.
 */
import {useEffect, useRef, useState} from "react";
import {Check, LoaderCircle, Pause, Play, RefreshCw, Trash2, Upload} from "lucide-react";
import {CaptionStyle, StyleCard, StyleState, captionsState, styleCards, styleThumb, styleTrackUrl} from "@/lib/film/api";
import {tx} from "@/lib/i18n";
import {Button, ErrorText, Hint, Progress, Section, Slider, cx} from "./ui";

export type StyleApply = {pace: boolean; captions: boolean; grade: number | null; music: string | null};

const STEP_NAMES: Record<string, string> = {
  cuts: "找剪点",
  transitions: "识别转场",
  captions: "读取字幕样式",
  grade: "分析调色",
  music: "听音乐的速度和氛围",
  match: "在曲库里找相似曲子",
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Tick({on, onClick, label}: {on: boolean; onClick: () => void; label: string}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={cx(
        "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
        on ? "border-accent bg-accent text-on-accent" : "border-ed-line2 hover:border-ed-mute",
      )}
    >
      {on && <Check size={11} strokeWidth={3} />}
    </button>
  );
}

function Item(p: {title: string; meta?: string; on?: boolean; onToggle?: () => void; applied?: boolean; onUndo?: () => void; children?: React.ReactNode}) {
  return (
    <div className="rounded-lg border border-ed-line bg-ed-raised/60 p-3">
      <div className="flex items-center gap-2">
        {p.onToggle ? <Tick on={!!p.on} onClick={p.onToggle} label={p.title} /> : null}
        <span className="text-[13px] font-medium text-ed-text">{p.title}</span>
        {p.applied && (
          <span className="flex items-center gap-1 rounded-full bg-monet-pad/15 px-1.5 py-px text-[10px] font-medium text-monet-pad">
            <Check size={10} strokeWidth={3} />
            {tx("已应用")}
          </span>
        )}
        <span className="ml-auto truncate text-[11px] text-ed-sub">{p.meta}</span>
      </div>
      {p.children && <div className="mt-2.5">{p.children}</div>}
      {p.applied && p.onUndo && (
        <button type="button" onClick={p.onUndo} className="mt-2 text-[11px] text-ed-mute underline-offset-2 hover:text-ed-text hover:underline">
          {tx("取消这一项")}
        </button>
      )}
    </div>
  );
}

function UploadView({onUpload, cards, onUse, onDelete, busy}: {onUpload: (f: File, keep: boolean) => void; cards: StyleCard[]; onUse: (id: string) => void; onDelete: (id: string) => void; busy: boolean}) {
  const input = useRef<HTMLInputElement>(null);
  const [keep, setKeep] = useState(false);
  const [over, setOver] = useState(false);
  const pick = (f?: File | null) => f && /^video\//.test(f.type || "video/") && onUpload(f, keep);
  return (
    <>
      <Section>
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            pick(e.dataTransfer.files[0]);
          }}
          className={cx(
            "flex h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed text-center transition-colors",
            over ? "border-accent bg-accent/10" : "border-ed-line2 bg-ed-raised/60 hover:border-ed-mute",
            busy && "pointer-events-none opacity-60",
          )}
        >
          <Upload size={22} className="text-ed-sub" />
          <span className="text-[14px] font-medium text-ed-text">{tx("拖一个喜欢的视频进来")}</span>
          <span className="text-[11px] text-ed-sub">{tx("或点这里选择 · MP4 / MOV")}</span>
          <input ref={input} type="file" accept="video/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        </label>
        <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-ed-sub">
          <Tick on={keep} onClick={() => setKeep(!keep)} label={tx("保留原视频")} />
          {tx("保留原视频（默认分析完就删除）")}
        </label>
      </Section>

      <Section title={tx("会学到什么")}>
        <ul className="space-y-1.5 text-[12px] leading-relaxed text-ed-sub">
          {[
            ["#6f9fc0", "剪辑节奏：镜头时长、是否卡节拍"],
            ["#a99ad8", "转场方式和出现比例"],
            ["#e39aae", "字幕的位置、颜色和描边"],
            ["#e6c278", "调色倾向"],
            ["#86ad7c", "音乐的速度和氛围（只用来找相似曲子）"],
          ].map(([c, t]) => (
            <li key={t} className="flex items-start gap-2">
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{background: c}} />
              {tx(t)}
            </li>
          ))}
        </ul>
        <div className="mt-3 rounded-lg border border-monet-sun/30 bg-monet-sun/10 p-2.5 text-[12px] leading-relaxed text-ed-sub">
          <div className="mb-1 font-medium text-monet-sun">{tx("关于版权")}</div>
          {tx("只学风格，不搬内容：原视频的画面、音乐、贴纸都不会进入你的成片。分析完原视频默认删除，只留一张风格卡。")}
        </div>
      </Section>

      {cards.length > 0 && (
        <Section title={tx("我的风格卡")}>
          <div className="space-y-1.5">
            {cards.map((c) => (
              <div key={c.id} className="group flex items-center gap-2.5 rounded-lg border border-ed-line bg-ed-raised/60 p-2 hover:border-ed-line2">
                <button type="button" onClick={() => onUse(c.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                  {c.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={styleThumb(c.id)} alt="" className="h-7 w-11 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="h-7 w-11 shrink-0 rounded bg-ed-hover" />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium text-ed-text">{c.name}</span>
                    <span className="block truncate text-[11px] text-ed-sub">
                      {tx("{s} 秒一切", {s: c.rhythm.avg})}
                      {c.music ? ` · ${c.music.bpm.toFixed(0)} BPM` : ""}
                    </span>
                  </span>
                </button>
                <Button variant="ghost" size="xs" icon={Trash2} tip={tx("删除风格卡")} className="opacity-0 group-hover:opacity-100" onClick={() => onDelete(c.id)} />
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

export function StylePanel(p: {
  project: string;
  state: StyleState | null;
  applied: StyleApply;
  paceCount: number;
  uploading: boolean;
  credit: string | null;
  onUpload: (f: File, keep: boolean) => void;
  onUse: (id: string) => void;
  onDelete: (id: string) => void;
  onApply: (a: StyleApply) => void;
  onUndo: (k: keyof StyleApply) => void;
  onShowPace: () => void;
}) {
  const card = p.state?.card ?? null;
  const job = p.state?.job;
  const [fresh, setFresh] = useState(false); // "换一个": show the upload view over the current card
  const [cards, setCards] = useState<StyleCard[]>([]);
  const [styles, setStyles] = useState<CaptionStyle[]>([]);
  const [want, setWant] = useState({pace: true, captions: true, grade: false, music: true});
  const [strength, setStrength] = useState(p.applied.grade ?? 60);
  const [track, setTrack] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    styleCards().then(setCards, () => setCards([]));
  }, [card?.id, job?.running]);
  useEffect(() => {
    captionsState(p.project).then((s) => setStyles(s.styles), () => setStyles([]));
  }, [p.project]);
  useEffect(() => {
    setTrack(card?.matches[0]?.track ?? null);
    setFresh(false);
    // a new card only: the matches belong to it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id]);
  useEffect(() => () => audio.current?.pause(), []);

  const listen = (t: string) => {
    if (playing === t) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    audio.current?.pause();
    const a = new Audio(styleTrackUrl(t));
    a.currentTime = 0;
    a.volume = 0.7;
    a.onended = () => setPlaying(null);
    a.play().catch(() => setPlaying(null));
    audio.current = a;
    setPlaying(t);
  };

  if (job?.running) {
    const at = job.steps.indexOf(job.step);
    return (
      <Section>
        <div className="mb-3 truncate text-[13px] font-medium text-ed-text">{job.file}</div>
        <Progress value={(at + 0.5) / job.steps.length} label={tx("正在分析…")} />
        <ul className="mt-3 space-y-1">
          {job.steps.map((s, i) => (
            <li key={s} className={cx("flex h-7 items-center gap-2.5 text-[12px]", i > at ? "text-ed-mute" : "text-ed-text")}>
              {i < at ? (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-monet-pad text-ed-bg">
                  <Check size={10} strokeWidth={3} />
                </span>
              ) : i === at ? (
                <LoaderCircle size={16} className="animate-spin text-monet-wisteria" />
              ) : (
                <span className="h-4 w-4 rounded-full border-2 border-ed-line2" />
              )}
              {tx(STEP_NAMES[s] ?? s)}
            </li>
          ))}
        </ul>
        <Hint className="mt-3">{tx("可以先去剪别的，分析好了这里会自动显示结果。")}</Hint>
      </Section>
    );
  }

  if (!card || fresh)
    return (
      <>
        {job?.error && (
          <Section>
            <ErrorText>{tx("分析出错：{e}", {e: job.error})}</ErrorText>
          </Section>
        )}
        <UploadView onUpload={p.onUpload} cards={cards} onUse={p.onUse} onDelete={async (id) => {
          p.onDelete(id);
          setCards(cards.filter((c) => c.id !== id));
        }} busy={p.uploading} />
        {p.uploading && (
          <Section>
            <Hint>{tx("正在上传…")}</Hint>
          </Section>
        )}
      </>
    );

  const cap = card.captions && "style" in card.captions ? card.captions : null;
  const capError = card.captions && "error" in card.captions ? card.captions.error : null;
  const capStyle = cap ? styles.find((s) => s.key === cap.style) : undefined;
  const [lo, hi] = [Math.min(...card.rhythm.bars), Math.max(...card.rhythm.bars)];
  const count = (want.pace ? 1 : 0) + (want.captions && cap ? 1 : 0) + (want.grade && card.grade ? 1 : 0) + (want.music && track ? 1 : 0);
  const t = card.transitions;

  return (
    <>
      <Section>
        <div className="flex items-center gap-2.5 rounded-lg border border-ed-line bg-ed-raised/60 p-2">
          {card.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={styleThumb(card.id)} alt="" className="h-11 w-[76px] shrink-0 rounded object-cover" />
          ) : (
            <span className="h-11 w-[76px] shrink-0 rounded bg-ed-hover" />
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-ed-text">{card.name}</div>
            <div className="mt-0.5 text-[11px] text-ed-sub">
              {tx("{d} 秒 · {n} 个镜头", {d: card.duration.toFixed(0), n: card.rhythm.shots})}
            </div>
          </div>
          <Button size="xs" icon={RefreshCw} onClick={() => setFresh(true)}>
            {tx("换一个")}
          </Button>
        </div>
      </Section>

      <Section className="space-y-2.5">
        <Item
          title={tx("剪辑节奏")}
          meta={tx("平均 {s} 秒一切", {s: card.rhythm.avg})}
          on={want.pace}
          onToggle={() => setWant({...want, pace: !want.pace})}
          applied={p.applied.pace}
          onUndo={() => p.onUndo("pace")}
        >
          <div className="flex h-7 items-end gap-[2px]" aria-hidden>
            {card.rhythm.bars.map((b, i) => (
              // shorter shots = a taller bar (faster)
              <span key={i} className="flex-1 rounded-sm bg-monet-water" style={{height: `${hi - lo < 0.05 ? 60 : 25 + (75 * (hi - b)) / (hi - lo)}%`}} />
            ))}
          </div>
          <div className="mt-1.5 text-[11px] text-ed-sub">
            {tx(card.rhythm.shape)}
            {card.rhythm.onbeat !== null && ` · ${tx("{p} 的剪点落在节拍上", {p: pct(card.rhythm.onbeat)})}`}
          </div>
          {p.applied.pace && (
            <button type="button" onClick={p.onShowPace} className="mt-1.5 text-[11px] text-accent-ink hover:underline">
              {p.paceCount ? tx("{n} 个镜头比参考慢 → 去建议里看", {n: p.paceCount}) : tx("没有明显比参考慢的镜头")}
            </button>
          )}
        </Item>

        <Item title={tx("转场")} meta={tx("{n} 处", {n: t.count})}>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["hard", "硬切"],
                ["dissolve", "叠化"],
                ["flash", "白闪"],
              ] as const
            )
              .filter(([k]) => t[k] > 0)
              .map(([k, n]) => (
                <span key={k} className="rounded-full bg-ed-hover px-2 py-0.5 text-[11px] text-ed-sub">
                  {tx(n)} {pct(t[k])}
                </span>
              ))}
          </div>
          <div className="mt-1.5 text-[11px] text-ed-mute">{tx("转场暂时只做参考，还不能自动套用")}</div>
        </Item>

        <Item
          title={tx("字幕样式")}
          meta={cap ? (cap.y > 0.75 ? tx("下方") : tx("中间")) : undefined}
          on={want.captions && !!cap}
          onToggle={cap ? () => setWant({...want, captions: !want.captions}) : undefined}
          applied={p.applied.captions}
        >
          {cap ? (
            <>
              <div className="flex h-10 items-center justify-center rounded-md bg-ed-bg">
                <span
                  className="rounded px-1.5 text-[16px] font-extrabold"
                  style={{
                    color: cap.fill || "#fff",
                    WebkitTextStroke: cap.stroke ? `3px ${cap.stroke}` : undefined,
                    paintOrder: "stroke",
                    background: cap.plate || undefined,
                  }}
                >
                  {tx("字幕样式预览")}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-ed-sub">
                {tx("最接近：{name} · 字号 {size}", {name: capStyle ? tx(capStyle.name) : cap.style, size: cap.size})}
              </div>
              {cap.font && <div className="mt-0.5 text-[11px] text-ed-mute">{tx("字体看起来是{f}，商用字体请确认授权", {f: tx(cap.font)})}</div>}
            </>
          ) : (
            <div className="text-[11px] text-ed-mute">{capError ? tx("没读出字幕样式：{e}", {e: tx(capError)}) : tx("参考视频里没有说话字幕")}</div>
          )}
        </Item>

        {card.grade && (
          <Item
            title={tx("调色")}
            meta={card.grade.words.map((w) => tx(w)).join(" · ")}
            on={want.grade}
            onToggle={() => setWant({...want, grade: !want.grade})}
            applied={p.applied.grade !== null}
            onUndo={() => p.onUndo("grade")}
          >
            <div className="flex gap-1" aria-hidden>
              {card.grade.palette.map((c) => (
                <span key={c} className="h-[18px] flex-1 rounded" style={{background: c}} />
              ))}
            </div>
            {(want.grade || p.applied.grade !== null) && (
              <div className="mt-2">
                <Slider
                  label={tx("强度")}
                  value={strength}
                  min={10}
                  max={100}
                  step={5}
                  onChange={setStrength}
                  onCommit={(v) => p.applied.grade !== null && p.onApply({pace: false, captions: false, grade: v, music: null})}
                  format={(v) => `${v}`}
                />
                <div className="mt-1 text-[11px] text-ed-mute">{tx("预览是近似效果，导出时精确套用")}</div>
              </div>
            )}
          </Item>
        )}

        <Item
          title={tx("音乐氛围")}
          meta={card.music ? `${card.music.bpm.toFixed(0)} BPM · ${tx(card.music.mood)}` : undefined}
          on={want.music && !!track}
          onToggle={card.matches.length ? () => setWant({...want, music: !want.music}) : undefined}
          applied={!!p.applied.music}
          onUndo={() => p.onUndo("music")}
        >
          {card.music ? (
            <>
              <div className="rounded-md bg-monet-sun/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-monet-sun">
                {tx("原曲有版权，不会放进成片。下面是曲库里氛围相近的曲子。")}
              </div>
              <div className="mt-1.5 space-y-0.5">
                {card.matches.map((m) => (
                  <div key={m.track} className="flex h-8 items-center gap-2">
                    <Button variant="ghost" size="xs" icon={playing === m.track ? Pause : Play} tip={tx("试听")} onClick={() => listen(m.track)} />
                    <button
                      type="button"
                      onClick={() => setTrack(m.track)}
                      className={cx("min-w-0 flex-1 truncate text-left text-[12px]", track === m.track ? "font-medium text-accent-ink" : "text-ed-text")}
                    >
                      {m.track}
                    </button>
                    <span className="text-[11px] text-monet-pad">{tx("相似 {p}", {p: pct(m.similar)})}</span>
                    <span
                      className={cx("h-3.5 w-3.5 shrink-0 rounded-full border-2", track === m.track ? "border-accent bg-accent" : "border-ed-line2")}
                      aria-hidden
                    />
                  </div>
                ))}
              </div>
              {p.credit && (
                <div className="mt-2 rounded-md border border-ed-line p-2">
                  <div className="mb-1 flex items-center text-[11px] text-ed-sub">
                    {tx("这首是 CC BY 授权，发布时把这段署名放进简介：")}
                    <button type="button" className="ml-auto text-accent-ink hover:underline" onClick={() => navigator.clipboard.writeText(p.credit ?? "")}>
                      {tx("复制")}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap break-all font-sans text-[10.5px] leading-snug text-ed-mute">{p.credit}</pre>
                </div>
              )}
              {p.applied.music && !p.credit && <div className="mt-2 text-[11px] text-ed-mute">{tx("这首曲子的文件里没写来源，发布前请确认授权。")}</div>}
            </>
          ) : (
            <div className="text-[11px] text-ed-mute">{tx("参考视频里没有音乐")}</div>
          )}
        </Item>
      </Section>

      <div className="sticky bottom-0 border-t border-ed-line bg-ed-panel px-4 py-3">
        <Button
          variant="primary"
          size="md"
          className="w-full"
          disabled={!count}
          onClick={() =>
            p.onApply({
              pace: want.pace,
              captions: want.captions && !!cap,
              grade: want.grade && card.grade ? strength : null,
              music: want.music ? track : null,
            })
          }
        >
          {tx("应用 {n} 项到当前项目", {n: count})}
        </Button>
        <div className="mt-1.5 text-[11px] text-ed-mute">{card.kept ? tx("原视频已保留在风格卡里") : tx("原视频分析后已删除，只保留风格卡")}</div>
      </div>
    </>
  );
}

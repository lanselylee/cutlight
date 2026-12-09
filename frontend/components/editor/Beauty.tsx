"use client";
import {useEffect, useRef, useState} from "react";
import {BeautyParams, BeautyState, beautyApply, beautyPreview, beautyRef, beautyState} from "@/lib/film/api";
import {tx} from "@/lib/i18n";
import {Check, Eye, ImagePlus, LoaderCircle, Sparkles, Wand2} from "lucide-react";
import {Button, ErrorText, Hint, Progress, Section, Slider} from "./ui";

const SLIDERS: [keyof BeautyParams, string, string][] = [
  ["ref", "照图", "照你修过的参考照片改脸型：100 = 和照片里改得一样多"],
  ["slim", "瘦脸", "下半张脸整体往中线收一点，下颌线保持平滑"],
  ["eyes", "大眼", "眼睛中心轻微放大"],
  ["smooth", "磨皮", "皮肤柔化，保留一点纹理；眼睛、眉毛、嘴唇不动"],
  ["white", "美白", "提亮脸部暗处，略偏冷，不发黄"],
  ["circles", "黑眼圈", "眼下的暗沉和泪沟补亮，颜色拉回肤色（像遮瑕，不磨掉纹理）"],
  ["folds", "法令纹", "鼻翼到嘴角的纹路补亮、柔化"],
  ["fill", "丰盈", "太阳穴、颧骨下面凹陷的地方补光，看起来更饱满"],
];
/** 画质: the whole picture, every frame, done in the same pass. */
const GRADE: [keyof BeautyParams, string, string][] = [
  ["dehaze", "去灰", "黑的更黑、白的更亮、颜色稍浓：去掉手机画面那层灰"],
  ["clear", "清晰", "加强边缘和细节（脸上的磨皮不受影响）"],
];
const ALL = [...SLIDERS, ...GRADE];

const PRESETS: [string, Partial<BeautyParams>][] = [
  ["照参考图", {ref: 100, slim: 0, eyes: 0, smooth: 35, white: 15, circles: 60, folds: 50, fill: 40}],
  ["自然", {ref: 0, slim: 20, eyes: 15, smooth: 30, white: 10}],
  ["精致", {ref: 0, slim: 40, eyes: 30, smooth: 50, white: 25}],
  ["关闭", {ref: 0, slim: 0, eyes: 0, smooth: 0, white: 0}],
];

/** A photo file as a JPEG data URL no bigger than 1600 px, so two of them fit comfortably in one request. */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.93));
    };
    img.onerror = () => reject(new Error(tx("读不了 {name}", {name: file.name})));
    img.src = URL.createObjectURL(file);
  });
}

const pct = (r: number) => `${r < 1 ? "-" : "+"}${Math.abs((1 - r) * 100).toFixed(1)}%`;

type Props = {
  project: string;
  /** footage second under the playhead, or null when the playhead is not on the footage (an end card, a gap) */
  footageT: number | null;
  /** called once a full pass has finished, so the page can rebuild previews and reload the picture */
  onApplied: () => void;
};

/** 美颜: sliders like a phone editor's. 「预览」 shows the face under the playhead before | after in a second or two;
 *  「应用到整片」 redoes the whole footage in the background (minutes), and the picture reloads when it is done. */
export function BeautyPanel({project, footageT, onApplied}: Props) {
  const [st, setSt] = useState<BeautyState | null>(null);
  const [params, setParams] = useState<BeautyParams>({ref: 0, slim: 25, eyes: 20, smooth: 35, white: 15, circles: 0, folds: 0, fill: 0, dehaze: 0, clear: 0});
  const [photos, setPhotos] = useState<{orig?: File; edited?: File}>({});
  const [learning, setLearning] = useState(false);
  const [check, setCheck] = useState<string | null>(null);
  const [still, setStill] = useState<{url: string; face: boolean; at: number} | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const wasRunning = useRef(false);

  useEffect(() => {
    beautyState(project).then((s) => {
      setSt(s);
      setParams(s.params);
    }, () => setSt(null));
  }, [project]);

  // poll while the full pass runs; tell the page once it finishes
  useEffect(() => {
    if (!st?.job?.running) {
      if (wasRunning.current && st?.job && !st.job.error) onApplied();
      wasRunning.current = false;
      return;
    }
    wasRunning.current = true;
    const id = setInterval(async () => setSt(await beautyState(project)), 2000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.job?.running, project]);

  const preview = async (p = params) => {
    if (footageT === null) {
      setErr(tx("播放头要停在有人脸的画面上"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await beautyPreview(project, footageT, p);
      setStill({url: r.url, face: r.face, at: footageT});
    } catch (e) {
      setErr(tx("预览失败：{e}", {e: String(e)}));
    } finally {
      setBusy(false);
    }
  };

  const learn = async () => {
    if (!photos.orig || !photos.edited) return;
    setLearning(true);
    setErr(null);
    try {
      const [o, e] = await Promise.all([shrink(photos.orig), shrink(photos.edited)]);
      const r = await beautyRef(project, o, e);
      setSt(r);
      setCheck(r.checkUrl);
      setParams((p) => ({...p, ref: 100, slim: 0, eyes: 0}));
    } catch (e) {
      setErr(tx("参考图没学成：{e}", {e: e instanceof Error ? tx(e.message) : String(e)}));
    } finally {
      setLearning(false);
    }
  };

  const apply = async () => {
    setErr(null);
    try {
      setSt(await beautyApply(project, params));
    } catch (e) {
      setErr(tx("开始失败：{e}", {e: String(e)}));
    }
  };

  const job = st?.job;
  const applied = st?.applied;
  const changed = !applied || ALL.some(([k]) => Math.round((applied[k] as number) ?? 0) !== Math.round(params[k]));
  const eta = job?.running && job.done > 30 ? Math.round(((Date.now() / 1000 - job.started) / job.done) * (job.total - job.done)) : null;

  const slider = ([k, label, hint]: [keyof BeautyParams, string, string]) => (
    <Slider
      key={k}
      label={tx(label)}
      hint={tx(hint)}
      value={params[k] ?? 0}
      min={0}
      max={100}
      onChange={(v) => setParams({...params, [k]: v})}
      onCommit={() => still && preview()} // after a drag, refresh the still if one is showing
      tint="#e39aae"
      labelWidth={76}
    />
  );

  return (
    <>
      <Section>
        {still ? (
          <figure className="overflow-hidden rounded-lg ring-1 ring-ed-line2">
            <img src={still.url} alt={tx("美颜前后对比")} className="w-full" />
            <figcaption className="flex justify-between bg-ed-raised px-2.5 py-1 text-[11px] text-ed-sub">
              <span>{tx("原图")}</span>
              <span>{tx(still.face ? "美颜后" : "这一帧没认出正脸，不处理")}</span>
            </figcaption>
          </figure>
        ) : (
          <Hint>{tx("把播放头停在有你脸的地方，点「预览当前画面」看前后对比；满意再应用到整片。")}</Hint>
        )}
        <div className="grid grid-cols-2 gap-1.5">
          <Button icon={busy ? LoaderCircle : Eye} disabled={busy || !!job?.running} onClick={() => preview()}>
            {tx(busy ? "生成中…" : "预览当前画面")}
          </Button>
          <Button
            variant="primary"
            className="!bg-monet-lily hover:!bg-monet-lily"
            icon={changed ? Sparkles : Check}
            disabled={!!job?.running || !changed}
            onClick={apply}
            tip={tx("按现在的参数重做整段素材（这台电脑上 4K 约 10–15 分钟，期间可以继续看片）")}
            tipSide="bottom-end"
          >
            {changed ? tx("应用到整片") : tx("已应用")}
          </Button>
        </div>
        {job?.running && (
          <Progress
            tint="#e39aae"
            value={job.total ? job.done / job.total : 0}
            label={
              <>
                {tx("整片美颜中")} {job.total ? Math.round((job.done / job.total) * 100) : 0}%
                {eta !== null ? ` · ${tx("还要约 {m} 分钟", {m: Math.max(1, Math.round(eta / 60))})}` : ""}
              </>
            }
          />
        )}
        {job?.error && <ErrorText>{tx("美颜出错：{e}", {e: job.error})}</ErrorText>}
        {err && <ErrorText>{err}</ErrorText>}
      </Section>

      <Section title={tx("预设")}>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map(([name, p]) => (
            <Button
              key={name}
              size="xs"
              onClick={() => {
                const next = {...params, ...p};
                setParams(next);
                if (still) preview(next);
              }}
            >
              {tx(name)}
            </Button>
          ))}
        </div>
      </Section>

      <Section title={tx("脸部")}>{SLIDERS.filter(([k]) => k !== "ref" || st?.ref).map(slider)}</Section>

      <Section
        title={tx("画质（整个画面）")}
        right={
          <Button size="xs" variant="soft" onClick={() => setParams({...params, dehaze: 50, clear: 40})} tip={tx("去灰 50 · 清晰 40")} tipSide="bottom-end">
            {tx("推荐")}
          </Button>
        }
      >
        {GRADE.map(slider)}
      </Section>

      <Section title={tx("照参考图")}>
        {st?.ref && (
          <div className="rounded-md bg-monet-lily/10 px-2.5 py-1.5 text-[12px] text-monet-lily">
            {tx("已学会：脸宽 {w}，下颌 {j}，脸长 {l}", {w: pct(st.ref.cheek_width), j: pct(st.ref.jaw_width), l: pct(st.ref.eyes_to_chin)})}
          </div>
        )}
        <Hint>{tx("同一张照片的原图和你修过的图各一张，我照着修图的改法改视频里的脸。")}</Hint>
        <div className="grid grid-cols-2 gap-1.5">
          {(["orig", "edited"] as const).map((k) => (
            <label
              key={k}
              className={`flex h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-[11px] transition-colors ${
                photos[k] ? "border-monet-lily/60 bg-monet-lily/10 text-monet-lily" : "border-ed-line2 text-ed-mute hover:border-ed-mute hover:text-ed-sub"
              }`}
            >
              {photos[k] ? <Check size={15} /> : <ImagePlus size={15} />}
              <span className="max-w-full truncate px-2">{photos[k]?.name ?? tx(k === "orig" ? "原图" : "修过的")}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => setPhotos({...photos, [k]: e.target.files?.[0]})} />
            </label>
          ))}
        </div>
        <Button className="w-full" icon={learning ? LoaderCircle : Wand2} disabled={!photos.orig || !photos.edited || learning} onClick={learn}>
          {tx(learning ? "对比中…" : "学这张图的改法")}
        </Button>
        {check && (
          <figure className="overflow-hidden rounded-lg ring-1 ring-ed-line2">
            <img src={check} alt={tx("原图 / 修过的 / 照着改")} className="w-full" />
            <figcaption className="flex justify-between bg-ed-raised px-2.5 py-1 text-[11px] text-ed-sub">
              <span>{tx("原图")}</span>
              <span>{tx("你修的")}</span>
              <span>{tx("我照着改")}</span>
            </figcaption>
          </figure>
        )}
      </Section>
    </>
  );
}

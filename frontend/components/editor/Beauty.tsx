"use client";
import {useEffect, useRef, useState} from "react";
import {BeautyParams, BeautyState, beautyApply, beautyPreview, beautyRef, beautyState} from "@/lib/film/api";
import {tx} from "@/lib/i18n";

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

  return (
    <div className="space-y-2 border-t border-neutral-800 pt-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-white">✨ {tx("美颜")}</span>
        <div className="flex gap-1">
          {PRESETS.map(([name, p]) => (
            <button
              key={name}
              className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600"
              onClick={() => {
                const next = {...params, ...p};
                setParams(next);
                if (still) preview(next);
              }}
            >
              {tx(name)}
            </button>
          ))}
        </div>
      </div>
      <details className="rounded bg-neutral-900 p-2" open={!st?.ref}>
        <summary className="cursor-pointer text-neutral-300">
          {tx("照参考图")}
          {st?.ref ? ` · ${tx("已学会：脸宽 {w}，下颌 {j}，脸长 {l}", {w: pct(st.ref.cheek_width), j: pct(st.ref.jaw_width), l: pct(st.ref.eyes_to_chin)})}` : ""}
        </summary>
        <div className="mt-2 space-y-1 text-neutral-400">
          <div>{tx("同一张照片的原图和你修过的图各一张，我照着修图的改法改视频里的脸。")}</div>
          {(["orig", "edited"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-neutral-200">{tx(k === "orig" ? "原图" : "修过的")}</span>
              <input type="file" accept="image/*" className="min-w-0 flex-1 text-xs" onChange={(e) => setPhotos({...photos, [k]: e.target.files?.[0]})} />
            </label>
          ))}
          <button className="rounded bg-neutral-700 px-2 py-0.5 text-neutral-100 hover:bg-neutral-600 disabled:opacity-40" disabled={!photos.orig || !photos.edited || learning} onClick={learn}>
            {tx(learning ? "对比中…" : "学这张图的改法")}
          </button>
          {check && (
            <div>
              <img src={check} alt={tx("原图 / 修过的 / 照着改")} className="w-full rounded" />
              <div className="mt-1 flex justify-between text-neutral-500">
                <span>{tx("原图")}</span>
                <span>{tx("你修的")}</span>
                <span>{tx("我照着改")}</span>
              </div>
            </div>
          )}
        </div>
      </details>
      {[...SLIDERS.filter(([k]) => k !== "ref" || st?.ref), null, ...GRADE].map((row) => {
        if (row === null)
          return (
            <div key="grade" className="flex items-center justify-between pt-1">
              <span className="text-neutral-300">🎞 {tx("画质（整个画面）")}</span>
              <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={() => setParams({...params, dehaze: 50, clear: 40})} title={tx("去灰 50 · 清晰 40")}>
                {tx("推荐")}
              </button>
            </div>
          );
        const [k, label, hint] = row;
        return (
          <label key={k} className="flex items-center gap-2" title={tx(hint)}>
            <span className="w-14 shrink-0 text-neutral-200">{tx(label)}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={params[k] ?? 0}
              onChange={(e) => setParams({...params, [k]: Number(e.target.value)})}
              onMouseUp={() => still && preview()} // after a drag, refresh the still if one is showing
              onKeyDown={(e) => e.stopPropagation()} // arrows move the slider, not the playhead
              className="min-w-0 flex-1 accent-pink-400"
            />
            <span className="w-7 text-right tabular-nums">{params[k] ?? 0}</span>
          </label>
        );
      })}
      <div className="flex flex-wrap items-center gap-1">
        <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600 disabled:opacity-40" disabled={busy || !!job?.running} onClick={() => preview()}>
          {tx(busy ? "生成中…" : "预览当前画面")}
        </button>
        <button
          className="rounded bg-pink-600 px-2 py-0.5 text-white hover:bg-pink-500 disabled:opacity-40"
          disabled={!!job?.running || !changed}
          onClick={apply}
          title={tx("按现在的参数重做整段素材（这台电脑上 4K 约 10–15 分钟，期间可以继续看片）")}
        >
          {changed ? tx("应用到整片") : `✓ ${tx("已应用")}`}
        </button>
      </div>
      {job?.running && (
        <div className="text-neutral-400">
          {tx("整片美颜中")} {job.total ? Math.round((job.done / job.total) * 100) : 0}%{eta !== null ? ` · ${tx("还要约 {m} 分钟", {m: Math.max(1, Math.round(eta / 60))})}` : ""}
          <div className="mt-1 h-1 rounded bg-neutral-800">
            <div className="h-1 rounded bg-pink-400" style={{width: `${job.total ? (job.done / job.total) * 100 : 0}%`}} />
          </div>
        </div>
      )}
      {job?.error && <div className="break-all text-red-400">{tx("美颜出错：{e}", {e: job.error})}</div>}
      {err && <div className="text-red-400">{err}</div>}
      {still && (
        <div>
          <img src={still.url} alt={tx("美颜前后对比")} className="w-full rounded" />
          <div className="mt-1 flex justify-between text-neutral-500">
            <span>{tx("原图")}</span>
            <span>{tx(still.face ? "美颜后" : "这一帧没认出正脸，不处理")}</span>
          </div>
        </div>
      )}
      {!still && <div className="text-neutral-500">{tx("把播放头停在有你脸的地方，点「预览当前画面」看前后对比；满意再应用到整片。")}</div>}
    </div>
  );
}

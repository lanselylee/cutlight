"use client";
import {CleanMode, SeparateState} from "@/lib/film/api";
import {tx} from "@/lib/i18n";

export const MODES: [CleanMode, string, string][] = [
  ["voice", "人声降噪", "保留说话声，压掉风声、空调、人群底噪（RNNoise 神经网络）"],
  ["hiss", "底噪", "去掉持续的嘶嘶声、电流声，比较温和"],
  ["wind", "风声", "先切掉低频的风噪和喷麦，再轻度降噪"],
];

type Props = {
  mode: CleanMode;
  strength: number;
  busy: string | null;
  selected: number; // how many main clips are selected
  current: string; // what the selected clip's sound is now
  sep: SeparateState | null;
  voiceVol: number | null;
  musicVol: number | null;
  onMode: (m: CleanMode) => void;
  onStrength: (s: number) => void;
  onApply: (all: boolean) => void;
  onRestore: (all: boolean) => void;
  onSeparate: () => void;
  onVolume: (kind: "voice" | "music", v: number) => void;
};

export function SoundPanel(p: Props) {
  const job = p.sep?.job;
  return (
    <div className="space-y-2 border-t border-neutral-800 pt-3">
      <div className="text-sm font-medium text-white">🎙 {tx("声音")}</div>
      <div className="flex gap-1">
        {MODES.map(([m, label, hint]) => (
          <button
            key={m}
            title={tx(hint)}
            onClick={() => p.onMode(m)}
            className={`rounded px-2 py-0.5 ${p.mode === m ? "bg-sky-500 text-black" : "bg-neutral-700 hover:bg-neutral-600"}`}
          >
            {tx(label)}
          </button>
        ))}
      </div>
      <div className="text-neutral-500">{tx(MODES.find(([m]) => m === p.mode)?.[2] ?? "")}</div>
      <label className="flex items-center gap-2">
        <span className="text-neutral-400">{tx("强度")}</span>
        <input type="range" min={10} max={100} step={10} value={p.strength} onChange={(e) => p.onStrength(Number(e.target.value))} className="flex-1 accent-sky-400" />
        <span className="w-8 tabular-nums">{p.strength}</span>
      </label>
      <div className="flex flex-wrap gap-1">
        <button
          disabled={!p.selected || !!p.busy}
          onClick={() => p.onApply(false)}
          className="rounded bg-sky-600 px-2 py-0.5 text-white hover:bg-sky-500 disabled:opacity-40"
          title={tx("先在选中的片段上试听")}
        >
          {tx("应用到选中")}{p.selected ? `（${p.selected}）` : ""}
        </button>
        <button disabled={!!p.busy} onClick={() => p.onApply(true)} className="rounded bg-sky-800 px-2 py-0.5 text-white hover:bg-sky-700 disabled:opacity-40">
          {tx("应用到全部片段")}
        </button>
        <button disabled={!!p.busy} onClick={() => p.onRestore(!p.selected)} className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600 disabled:opacity-40">
          {tx(p.selected ? "恢复原声（选中）" : "恢复原声（全部）")}
        </button>
      </div>
      {p.selected > 0 && <div className="text-neutral-400">{tx("选中片段现在：")}{p.current}</div>}
      {p.busy && <div className="text-sky-300">{p.busy}</div>}

      <div className="mt-2 space-y-1.5 rounded bg-neutral-800/60 p-2">
        <div className="flex items-center justify-between">
          <span className="text-neutral-200">{tx("人声 / 音乐分离")}</span>
          <button disabled={!!job?.running || !!p.busy} onClick={p.onSeparate} className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600 disabled:opacity-40">
            {tx("分离全部片段")}
          </button>
        </div>
        {job?.running && (
          <div className="text-sky-300">
            {tx("分离中 {done}/{total}…（每分钟素材大约要半分钟）", {done: job.done, total: job.total})}
          </div>
        )}
        {job?.error && <div className="break-all text-red-400">{tx("分离出错：{e}", {e: job.error})}</div>}
        {(["voice", "music"] as const).map((k) => {
          const v = k === "voice" ? p.voiceVol : p.musicVol;
          return v === null ? null : (
            <label key={k} className="flex items-center gap-2">
              <span className="w-12 text-neutral-400">{tx(k === "voice" ? "人声" : "音乐")}</span>
              <input type="range" min={0} max={150} step={5} value={Math.round(v * 100)} onChange={(e) => p.onVolume(k, Number(e.target.value) / 100)} className="flex-1 accent-sky-400" />
              <span className="w-10 tabular-nums">{Math.round(v * 100)}%</span>
            </label>
          );
        })}
        <div className="text-neutral-500">{tx("把视频里的说话声和背景音乐拆成两条，各自调音量；音乐拉到 0 就是去掉音乐。")}</div>
      </div>
    </div>
  );
}

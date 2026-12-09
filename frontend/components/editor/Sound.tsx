"use client";
import {CleanMode, SeparateState} from "@/lib/film/api";
import {tx} from "@/lib/i18n";
import {useRef} from "react";
import {LoaderCircle, Music, RotateCcw, Trash2, Upload} from "lucide-react";
import {Button, ErrorText, Hint, Progress, Section, Segmented, Slider} from "./ui";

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
  bg: {name: string; volume: number} | null; // the background track under the whole film
  bgBusy: boolean;
  onBgFile: (f: File) => void;
  onBgVolume: (v: number) => void;
  onBgRemove: () => void;
};

export function SoundPanel(p: Props) {
  const job = p.sep?.job;
  const pick = useRef<HTMLInputElement>(null);
  return (
    <>
      <Section
        title={tx("背景音乐")}
        right={
          <Button size="xs" icon={p.bgBusy ? LoaderCircle : Upload} disabled={p.bgBusy} onClick={() => pick.current?.click()}>
            {tx(p.bg ? "换一首" : "上传曲子")}
          </Button>
        }
      >
        <input
          ref={pick}
          type="file"
          accept=".mp3,.m4a,.wav,.aac,.flac,.ogg,audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) p.onBgFile(f);
          }}
        />
        {p.bg ? (
          <>
            <div className="flex items-center gap-2 rounded-md bg-ed-raised px-2.5 py-1.5 text-[12px]">
              <Music size={13} className="shrink-0 text-monet-water" />
              <span className="min-w-0 flex-1 truncate text-ed-text" title={p.bg.name}>
                {p.bg.name}
              </span>
              <Button size="xs" variant="ghost" icon={Trash2} tip={tx("去掉背景音乐")} onClick={p.onBgRemove} />
            </div>
            <Slider label={tx("音量")} value={Math.round(p.bg.volume * 100)} min={0} max={150} step={5} onChange={(x) => p.onBgVolume(x / 100)} format={(x) => `${x}%`} tint="#6f9fc0" />
          </>
        ) : (
          <Hint>{tx("铺在整条片子下面，开头淡入、结尾淡出。风格参考里选的曲子也放在这里。")}</Hint>
        )}
        <Hint>{tx("自己上传的曲子，请确认你有使用权（自己做的、买了授权的，或免版税曲库）。")}</Hint>
      </Section>

      <Section title={tx("降噪")}>
        <Segmented options={MODES.map(([m, label, hint]) => [m, tx(label), tx(hint)])} value={p.mode} onChange={p.onMode} />
        <Hint>{tx(MODES.find(([m]) => m === p.mode)?.[2] ?? "")}</Hint>
        <Slider label={tx("强度")} value={p.strength} min={10} max={100} step={10} onChange={p.onStrength} tint="#6f9fc0" />
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="primary" disabled={!p.selected || !!p.busy} onClick={() => p.onApply(false)} tip={tx("先在选中的片段上试听")}>
            {tx("应用到选中")}
            {p.selected ? ` · ${p.selected}` : ""}
          </Button>
          <Button disabled={!!p.busy} onClick={() => p.onApply(true)}>
            {tx("应用到全部片段")}
          </Button>
        </div>
        <Button variant="ghost" icon={RotateCcw} disabled={!!p.busy} onClick={() => p.onRestore(!p.selected)}>
          {tx(p.selected ? "恢复原声（选中）" : "恢复原声（全部）")}
        </Button>
        {p.selected > 0 && (
          <div className="flex items-center justify-between rounded-md bg-ed-raised px-2.5 py-1.5 text-[12px]">
            <span className="text-ed-mute">{tx("选中片段现在：")}</span>
            <span className="text-ed-text">{p.current}</span>
          </div>
        )}
        {p.busy && (
          <div className="flex items-center gap-2 text-[12px] text-monet-water">
            <LoaderCircle size={13} className="animate-spin" />
            {p.busy}
          </div>
        )}
      </Section>

      <Section
        title={tx("人声 / 音乐分离")}
        right={
          <Button size="xs" disabled={!!job?.running || !!p.busy} onClick={p.onSeparate}>
            {tx("分离全部片段")}
          </Button>
        }
      >
        {job?.running && <Progress value={job.total ? job.done / job.total : 0} tint="#6f9fc0" label={tx("分离中 {done}/{total}…（每分钟素材大约要半分钟）", {done: job.done, total: job.total})} />}
        {job?.error && <ErrorText>{tx("分离出错：{e}", {e: job.error})}</ErrorText>}
        {(["voice", "music"] as const).map((k) => {
          const v = k === "voice" ? p.voiceVol : p.musicVol;
          return v === null ? null : (
            <Slider key={k} label={tx(k === "voice" ? "人声" : "音乐")} value={Math.round(v * 100)} min={0} max={150} step={5} onChange={(x) => p.onVolume(k, x / 100)} format={(x) => `${x}%`} tint="#6f9fc0" />
          );
        })}
        <Hint>{tx("把视频里的说话声和背景音乐拆成两条，各自调音量；音乐拉到 0 就是去掉音乐。")}</Hint>
      </Section>
    </>
  );
}

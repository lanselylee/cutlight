"use client";
import {useEffect, useRef} from "react";
import {Note, TAGS} from "@/lib/film/notes";
import {tx, txList} from "@/lib/i18n";

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

type Props = {
  notes: Note[];
  draft: Note | null; // the note being written or edited
  times: (n: Note) => [number, number]; // where a note is on the film now
  playhead: number;
  onDraft: (n: Note | null) => void;
  onSetEnd: (edge: "from" | "to", t: number) => void;
  onSave: (n: Note) => void;
  onDelete: (id: string) => void;
  onToggleDone: (id: string) => void;
  onPick: (n: Note) => void;
};

export function NotesPanel(p: Props) {
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (p.draft && !p.draft.text) text.current?.focus();
  }, [p.draft?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const d = p.draft;
  const open = p.notes.filter((n) => !n.done).length;
  return (
    <div className="border-t border-neutral-800 pt-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-white">🏷 {tx("标注")} {p.notes.length ? tx("（{n} 条待处理）", {n: open}) : ""}</span>
      </div>

      {d && (
        <div className="mb-3 space-y-2 rounded border border-amber-400/70 bg-neutral-800/70 p-2">
          <div className="flex items-center gap-1 tabular-nums">
            <span className="text-neutral-400">{tx("从")}</span>
            <button className="rounded bg-neutral-700 px-1.5 hover:bg-neutral-600" title={tx("起点设为播放头")} onClick={() => p.onSetEnd("from", p.playhead)}>
              {fmt(p.times(d)[0])}
            </button>
            <span className="text-neutral-400">{tx("到")}</span>
            <button className="rounded bg-neutral-700 px-1.5 hover:bg-neutral-600" title={tx("终点设为播放头")} onClick={() => p.onSetEnd("to", p.playhead)}>
              {fmt(p.times(d)[1])}
            </button>
            <span className="ml-1 text-neutral-500">{tx("（点时间 = 设为播放头）")}</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {TAGS.map((t) => {
              const on = d.tags.includes(t);
              return (
                <button
                  key={t}
                  onClick={() => p.onDraft({...d, tags: on ? d.tags.filter((x) => x !== t) : [...d.tags, t]})}
                  className={`rounded-full px-2 py-0.5 ${on ? "bg-amber-400 text-black" : "bg-neutral-700 hover:bg-neutral-600"}`}
                >
                  {tx(t)}
                </button>
              );
            })}
          </div>
          <div className="flex gap-1">
            {([["good", "👍", "好"], ["bad", "👎", "不好"]] as const).map(([v, icon, label]) => (
              <button
                key={v}
                onClick={() => p.onDraft({...d, verdict: d.verdict === v ? null : v})}
                className={`rounded px-2 py-0.5 ${d.verdict === v ? (v === "good" ? "bg-emerald-500 text-black" : "bg-red-500 text-white") : "bg-neutral-700 hover:bg-neutral-600"}`}
              >
                {icon} {tx(label)}
              </button>
            ))}
          </div>
          <textarea
            ref={text}
            value={d.text}
            onChange={(e) => p.onDraft({...d, text: e.target.value})}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) p.onSave(d);
              if (e.key === "Escape") p.onDraft(null);
            }}
            rows={3}
            placeholder={tx("想怎么改？（⌘↩ 保存，Esc 取消）")}
            className="w-full resize-y rounded bg-neutral-900 p-1.5 text-neutral-100 outline-none ring-1 ring-neutral-700 focus:ring-amber-400"
          />
          {d.about.length > 0 && <div className="break-all text-neutral-500">{tx("这段里有：")}{txList(d.about.slice(0, 8))}</div>}
          <div className="flex gap-1">
            <button className="rounded bg-amber-400 px-3 py-0.5 font-medium text-black hover:bg-amber-300" onClick={() => p.onSave(d)}>
              {tx("保存标注")}
            </button>
            <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={() => p.onDraft(null)}>
              {tx("取消")}
            </button>
            {p.notes.some((n) => n.id === d.id) && (
              <button
                className="ml-auto rounded bg-red-500/20 px-2 py-0.5 text-red-300 hover:bg-red-500 hover:text-white"
                onClick={() => (p.onDelete(d.id), p.onDraft(null))}
              >
                🗑 {tx("删除这条")}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        {p.notes.map((n) => {
          const [a, b] = p.times(n);
          return (
            <div
              key={n.id}
              onClick={() => p.onPick(n)}
              className={`cursor-pointer rounded border p-1.5 ${n.id === d?.id ? "border-amber-400" : "border-neutral-800 hover:bg-neutral-800/60"} ${n.done ? "opacity-45" : ""}`}
            >
              <div className="flex items-center gap-1">
                <span className="tabular-nums text-neutral-400">
                  {fmt(a)}–{fmt(b)}
                </span>
                {n.verdict && <span>{n.verdict === "good" ? "👍" : "👎"}</span>}
                {n.tags.map((t) => (
                  <span key={t} className="rounded-full bg-amber-400/20 px-1.5 text-amber-300">
                    {tx(t)}
                  </span>
                ))}
                <span className="ml-auto flex gap-1 text-neutral-300">
                  <button title={tx(n.done ? "标为未处理" : "标为已处理")} className="rounded bg-neutral-700 px-1.5 hover:bg-neutral-600 hover:text-white" onClick={(e) => (e.stopPropagation(), p.onToggleDone(n.id))}>
                    {n.done ? `↺ ${tx("未处理")}` : `✓ ${tx("已处理")}`}
                  </button>
                  <button title={tx("删除这条标注")} className="rounded bg-neutral-700 px-1.5 hover:bg-red-500 hover:text-white" onClick={(e) => (e.stopPropagation(), p.onDelete(n.id))}>
                    ✕ {tx("删除")}
                  </button>
                </span>
              </div>
              {n.text && <div className={`mt-0.5 leading-5 ${n.done ? "line-through" : "text-neutral-200"}`}>{n.text}</div>}
            </div>
          );
        })}
        {!p.notes.length && !d && <div className="text-neutral-500">{tx("把播放头停在有问题的地方，按 N 或点「🏷 标注」：从那里标 3 秒，起止可以再调。")}</div>}
      </div>
    </div>
  );
}

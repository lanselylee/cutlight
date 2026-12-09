"use client";
import {useEffect, useRef} from "react";
import {Note, TAGS} from "@/lib/film/notes";
import {tx, txList} from "@/lib/i18n";
import {Check, RotateCcw, Tag, ThumbsDown, ThumbsUp, Trash2, X} from "lucide-react";
import {Button, Empty, Hint, Section, cx} from "./ui";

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
  return (
    <>
      {d && (
        <Section title={p.notes.some((n) => n.id === d.id) ? tx("编辑标注") : tx("新标注")}>
          <div className="flex items-center gap-1.5 text-[12px] tabular-nums">
            <span className="text-ed-mute">{tx("从")}</span>
            <Button size="xs" tip={tx("起点设为播放头")} onClick={() => p.onSetEnd("from", p.playhead)}>
              {fmt(p.times(d)[0])}
            </Button>
            <span className="text-ed-mute">{tx("到")}</span>
            <Button size="xs" tip={tx("终点设为播放头")} onClick={() => p.onSetEnd("to", p.playhead)}>
              {fmt(p.times(d)[1])}
            </Button>
          </div>
          <Hint>{tx("（点时间 = 设为播放头）")}</Hint>
          <div className="flex flex-wrap gap-1">
            {TAGS.map((t) => {
              const on = d.tags.includes(t);
              return (
                <button
                  key={t}
                  onClick={() => p.onDraft({...d, tags: on ? d.tags.filter((x) => x !== t) : [...d.tags, t]})}
                  className={cx(
                    "h-6 rounded-full px-2.5 text-[11px] font-medium transition-colors",
                    on ? "bg-monet-sun text-black" : "bg-ed-raised text-ed-sub ring-1 ring-ed-line2 hover:text-ed-text",
                  )}
                >
                  {tx(t)}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {([["good", ThumbsUp, "好"], ["bad", ThumbsDown, "不好"]] as const).map(([v, Icon, label]) => (
              <button
                key={v}
                onClick={() => p.onDraft({...d, verdict: d.verdict === v ? null : v})}
                className={cx(
                  "inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-[12px] font-medium ring-1 transition-colors",
                  d.verdict === v
                    ? v === "good"
                      ? "bg-monet-pad/20 text-monet-pad ring-monet-pad/50"
                      : "bg-monet-coral/20 text-monet-coral ring-monet-coral/50"
                    : "bg-ed-raised text-ed-sub ring-ed-line2 hover:text-ed-text",
                )}
              >
                <Icon size={13} />
                {tx(label)}
              </button>
            ))}
          </div>
          <textarea
            ref={text}
            value={d.text}
            onChange={(e) => p.onDraft({...d, text: e.target.value})}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) p.onSave(d);
              if (e.key === "Escape") p.onDraft(null);
            }}
            rows={3}
            placeholder={tx("想怎么改？（⌘↩ 保存，Esc 取消）")}
            className="w-full resize-y rounded-md border border-ed-line2 bg-ed-bg p-2.5 text-[13px] leading-relaxed text-ed-text outline-none placeholder:text-ed-mute focus:border-monet-sun"
          />
          {d.about.length > 0 && <Hint className="break-all">{tx("这段里有：")}{txList(d.about.slice(0, 8))}</Hint>}
          <div className="flex gap-1.5">
            <Button className="!bg-monet-sun !text-black hover:!bg-monet-sun" variant="primary" onClick={() => p.onSave(d)}>
              {tx("保存标注")}
            </Button>
            <Button variant="ghost" onClick={() => p.onDraft(null)}>
              {tx("取消")}
            </Button>
            {p.notes.some((n) => n.id === d.id) && (
              <Button variant="danger" icon={Trash2} className="ml-auto" onClick={() => (p.onDelete(d.id), p.onDraft(null))}>
                {tx("删除这条")}
              </Button>
            )}
          </div>
        </Section>
      )}

      <Section title={p.notes.length ? tx("全部标注") : undefined}>
        {p.notes.map((n) => {
          const [a, b] = p.times(n);
          return (
            <div
              key={n.id}
              onClick={() => p.onPick(n)}
              className={cx(
                "group cursor-pointer rounded-lg border p-2.5 transition-colors",
                n.id === d?.id ? "border-monet-sun/70 bg-monet-sun/5" : "border-ed-line bg-ed-raised/50 hover:border-ed-line2 hover:bg-ed-raised",
                n.done && "opacity-50",
              )}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{background: n.verdict === "bad" ? "#e08a7a" : n.verdict === "good" ? "#86ad7c" : "#e6c278"}}
                />
                <span className="text-[11px] tabular-nums text-ed-mute">
                  {fmt(a)} – {fmt(b)}
                </span>
                <span className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={n.done ? RotateCcw : Check}
                    tip={tx(n.done ? "标为未处理" : "标为已处理")}
                    onClick={(e) => (e.stopPropagation(), p.onToggleDone(n.id))}
                  />
                  <Button size="xs" variant="danger" icon={X} tip={tx("删除这条标注")} tipSide="bottom-end" onClick={(e) => (e.stopPropagation(), p.onDelete(n.id))} />
                </span>
              </div>
              {n.tags.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {n.tags.map((t) => (
                    <span key={t} className="rounded-full bg-monet-sun/15 px-2 py-px text-[11px] text-monet-sun">
                      {tx(t)}
                    </span>
                  ))}
                </div>
              )}
              {n.text && <div className={cx("mt-1.5 text-[12px] leading-relaxed", n.done ? "text-ed-mute line-through" : "text-ed-text")}>{n.text}</div>}
            </div>
          );
        })}
        {!p.notes.length && !d && <Empty icon={Tag}>{tx("把播放头停在有问题的地方，按 N 或点「标注」：从那里标 3 秒，起止可以再调。")}</Empty>}
      </Section>
    </>
  );
}

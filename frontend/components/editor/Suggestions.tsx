"use client";
/** 建议: cuts suggested from the speech/picture analysis and from the habits learned off past edits. */
import {Brain, Lightbulb, ScanSearch} from "lucide-react";
import type {AnalysisState, CutMap} from "@/lib/film/api";
import {Habits, RULE_NAMES, Rule, Suggestion} from "@/lib/film/suggest";
import {tx, txList} from "@/lib/i18n";
import {Button, Empty, ErrorText, Progress, Section, cx} from "./ui";

const fmtT = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
// the habit model's feature names, from the server; "内容:风景空镜" is a content label
const name = (n: string) => (n.startsWith("内容:") ? tx("内容:") + tx(n.slice(3)) : tx(n));

export function SuggestionPanel(p: {
  suggestions: Suggestion[];
  facts: AnalysisState | null;
  habits: Habits;
  focus: string | null;
  onAnalyse: () => void;
  onPick: (s: Suggestion) => void;
  onDecide: (s: Suggestion, action: number | null) => void;
  odds: CutMap | null;
}) {
  const job = p.facts?.job;
  return (
    <>
      {((p.facts && p.facts.missing.length > 0) || job?.running || job?.error) && (
        <Section>
          {p.facts && p.facts.missing.length > 0 && !job?.running && (
            <Button variant="primary" className="w-full" icon={ScanSearch} onClick={p.onAnalyse}>
              {tx("分析语音和画面")}
            </Button>
          )}
          {job?.running && (
            <Progress
              value={job.total ? job.done / job.total : 0}
              label={tx("分析中 {done}/{total}：{current}", {
                done: job.done,
                total: job.total,
                current: job.current ?? "",
              })}
            />
          )}
          {job?.error && <ErrorText>{tx("分析出错：{e}", {e: job.error})}</ErrorText>}
        </Section>
      )}

      {(p.suggestions.length > 0 || (p.facts && !p.facts.missing.length)) && (
        <Section>
          {p.suggestions.map((s) => (
            <div
              key={s.key}
              onClick={() => p.onPick(s)}
              className={cx(
                "cursor-pointer rounded-lg border p-3 transition-colors",
                s.key === p.focus ? "border-accent/70 bg-accent/10" : "border-ed-line bg-ed-raised/50 hover:border-ed-line2 hover:bg-ed-raised",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[13px] font-medium leading-snug text-ed-text">{s.title}</span>
                <span className="shrink-0 rounded bg-ed-bg px-1.5 py-0.5 text-[10px] tabular-nums text-ed-mute">{fmtT(s.from)}</span>
              </div>
              <div className="mt-1 text-[12px] leading-relaxed text-ed-sub">{s.detail}</div>
              <div className="mt-2.5 flex flex-wrap gap-1">
                {s.actions.map((a, i) => (
                  <Button
                    key={i}
                    size="xs"
                    variant={i === 0 ? "primary" : "secondary"}
                    onClick={(e) => {
                      e.stopPropagation();
                      p.onDecide(s, i);
                    }}
                  >
                    {a.label}
                  </Button>
                ))}
                <Button
                  size="xs"
                  variant="ghost"
                  className="ml-auto"
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onDecide(s, null);
                  }}
                >
                  {tx("忽略")}
                </Button>
              </div>
            </div>
          ))}
          {p.facts && !p.facts.missing.length && !p.suggestions.length && <Empty icon={Lightbulb}>{tx("没有建议了")}</Empty>}
        </Section>
      )}

      <Section title={tx("采纳情况")}>
        <div className="grid grid-cols-2 gap-1.5">
          {(Object.keys(RULE_NAMES) as Rule[]).map((r) => {
            const h = p.habits[r];
            const n = h ? h.accepted + h.ignored : 0;
            return (
              <div key={r} className="rounded-md bg-ed-raised px-2.5 py-1.5" data-tip={tx("接受次数 / 给出次数")} data-tip-side="bottom">
                <div className="truncate text-[11px] text-ed-mute">{tx(RULE_NAMES[r])}</div>
                <div className="text-[13px] font-medium tabular-nums text-ed-text">{n ? `${h!.accepted} / ${n}` : "–"}</div>
              </div>
            );
          })}
        </div>
      </Section>

      {p.odds?.model && (
        <Section
          title={
            <span className="inline-flex items-center gap-1.5">
              <Brain size={12} />
              {tx("学到的习惯（{n} 轮，{s} 秒）", {
                n: p.odds.model.rounds.length,
                s: Math.round(p.odds.model.seconds),
              })}
            </span>
          }
        >
          <div className="space-y-1.5 text-[12px] leading-relaxed">
            <div>
              <span className="text-monet-coral/90">{tx("常删：")}</span>
              <span className="text-ed-sub">{txList(p.odds.model.toward_cut.map(([n]) => name(n)))}</span>
            </div>
            <div>
              <span className="text-monet-pad/90">{tx("常留：")}</span>
              <span className="text-ed-sub">{txList(p.odds.model.toward_keep.map(([n]) => name(n)))}</span>
            </div>
            {p.odds.evaluation.map((e) => (
              <div key={e.round} className="text-[11px] tabular-nums text-ed-mute">
                {tx("没见过的 {round}：命中 {p}% · 覆盖 {r}% · AUC {auc}", {
                  round: e.round.split(":").pop() ?? "",
                  p: Math.round(e.precision * 100),
                  r: Math.round(e.recall * 100),
                  auc: e.auc.toFixed(2),
                })}
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

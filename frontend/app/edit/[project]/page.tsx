"use client";
import {Player, PlayerRef} from "@remotion/player";
import Link from "next/link";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Timeline} from "@/components/editor/Timeline";
import {FilmComposition, FilmProps} from "@/lib/film/FilmComposition";
import {analysis, AnalysisState, cutmap, CutMap, fileUrl, habits as loadHabits, logEdit, measure, proxies, ProxyState, readFilm, readLog, saveFilm} from "@/lib/film/api";
import {Habits, RULE_NAMES, Rule, Suggestion, learned, speechOn, suggest} from "@/lib/film/suggest";
import {Durations, Film, clips, filmLength, findClip, length, parseFilm, serializeFilm} from "@/lib/film/model";
import {clipAt, linkLayers, remove, split, toggleMute, trim} from "@/lib/film/ops";

const FPS = 30;
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;

export default function EditorPage({params}: {params: {project: string}}) {
  const project = decodeURIComponent(params.project);
  const [film, setFilm] = useState<Film | null>(null);
  const [past, setPast] = useState<Film[]>([]);
  const [future, setFuture] = useState<Film[]>([]);
  const [durations, setDurations] = useState<Durations>({});
  const [proxy, setProxy] = useState<ProxyState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [playhead, setPlayhead] = useState(0);
  const [pxPerSec, setPxPerSec] = useState(10);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("正在打开…");
  const player = useRef<PlayerRef>(null);
  const [facts, setFacts] = useState<AnalysisState | null>(null);
  const [habitStats, setHabitStats] = useState<Habits>({});
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [odds, setOdds] = useState<CutMap | null>(null);

  // ---------------------------------------------------------------- load
  useEffect(() => {
    (async () => {
      const f0 = parseFilm(await readFilm(project));
      const open = [...new Set(f0.tracks.flatMap(clips).filter((c) => c.out === null).map((c) => c.src))];
      const d = await measure(project, open);
      setDurations(d);
      setFilm(linkLayers(f0, d));
      setProxy(await proxies(project));
      setFacts(await analysis(project));
      setHabitStats(await loadHabits());
      cutmap(project).then(setOdds, () => setOdds(null));
      const log = await readLog(project);
      setIgnored(new Set(log.filter((e) => e.op === "suggestion").map((e) => String(e.key))));
      setStatus("");
    })().catch((e) => setStatus(`打不开：${e}`));
  }, [project]);

  // poll while proxies are being made
  useEffect(() => {
    if (!proxy?.job?.running) return;
    const id = setInterval(async () => setProxy(await proxies(project)), 2000);
    return () => clearInterval(id);
  }, [proxy?.job?.running, project]);

  // poll while the speech/picture analysis runs
  useEffect(() => {
    if (!facts?.job?.running) return;
    const id = setInterval(async () => setFacts(await analysis(project)), 3000);
    return () => clearInterval(id);
  }, [facts?.job?.running, project]);

  const suggestions: Suggestion[] = useMemo(
    () =>
      film && facts
        ? [...(odds ? learned(film, durations, odds.clips, ignored) : []), ...suggest(film, durations, facts.features, habitStats, ignored)].sort(
            (a, b) => a.from - b.from,
          )
        : [],
    [film, durations, facts, habitStats, ignored, odds],
  );

  const total = useMemo(() => (film ? filmLength(film, durations) : 0), [film, durations]);

  const props: FilmProps | null = useMemo(() => {
    if (!film) return null;
    const urls: Record<string, string> = {};
    for (const [src, path] of Object.entries(proxy?.ready ?? {})) urls[src] = fileUrl(project, path);
    const css = film.head.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    return {film, durations, urls, base: fileUrl(project, ""), css};
  }, [film, durations, proxy?.ready, project]);

  // ---------------------------------------------------------------- editing
  const apply = useCallback(
    (next: Film, event: Record<string, unknown>) => {
      if (!film || next === film) return;
      setPast((p) => [...p.slice(-200), film]);
      setFuture([]);
      setFilm(next);
      setDirty(true);
      logEdit(project, event);
    },
    [film, project],
  );

  const describe = (id: string) => {
    const c = film && findClip(film, id);
    return c ? {id, src: c.src, in: c.in, out: c.out, at: c.at, speed: c.speed, length: length(c, durations)} : {id};
  };

  const doSplit = () => {
    if (!film) return;
    const c = clipAt(film, durations, playhead);
    if (c) apply(split(film, durations, c.id, playhead), {op: "split", t: playhead, clip: describe(c.id)});
  };
  const doDelete = () => {
    if (!film || !selected.length) return;
    apply(remove(film, durations, selected), {op: "delete", clips: selected.map(describe)});
    setSelected([]);
  };
  const doMute = () => {
    if (!film) return;
    for (const id of selected) apply(toggleMute(film, id), {op: "mute", clip: describe(id)});
  };
  const doTrim = (id: string, edge: "in" | "out", t: number) => {
    if (!film) return;
    apply(trim(film, durations, id, edge, t), {op: "trim", edge, t, clip: describe(id)});
  };
  const decide = (sg: Suggestion, action: number | null) => {
    if (!film) return;
    const event = {op: "suggestion", key: sg.key, rule: sg.rule, accepted: action !== null, action: action !== null ? sg.actions[action].label : null, clip: describe(sg.clip), from: sg.from, to: sg.to};
    if (action !== null) apply(sg.actions[action].run(film, durations), event);
    else logEdit(project, event);
    setIgnored((s) => new Set(s).add(sg.key));
    setHabitStats((h) => {
      const r = h[sg.rule] ?? {accepted: 0, ignored: 0};
      return {...h, [sg.rule]: action !== null ? {...r, accepted: r.accepted + 1} : {...r, ignored: r.ignored + 1}};
    });
  };
  const undo = () => {
    if (!past.length || !film) return;
    setFuture((f) => [film, ...f]);
    setFilm(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
    setDirty(true);
  };
  const redo = () => {
    if (!future.length || !film) return;
    setPast((p) => [...p, film]);
    setFilm(future[0]);
    setFuture((f) => f.slice(1));
    setDirty(true);
  };
  const save = async () => {
    if (!film) return;
    setStatus("保存中…");
    const r = await saveFilm(project, serializeFilm(film));
    setDirty(false);
    setStatus(`已保存（旧版本在 ${r.backup}）`);
  };
  const seek = (t: number) => {
    setPlayhead(t);
    player.current?.seekTo(Math.round(t * FPS));
  };

  // ---------------------------------------------------------------- player ↔ playhead
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const on = (e: {detail: {frame: number}}) => setPlayhead(e.detail.frame / FPS);
    p.addEventListener("frameupdate", on);
    return () => p.removeEventListener("frameupdate", on);
  }, [props]);

  // ---------------------------------------------------------------- keys
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        player.current?.toggle();
      } else if (k === "s" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        save();
      } else if (k === "z" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (k === "s") doSplit();
      else if (k === "backspace" || k === "delete") doDelete();
      else if (k === "m") doMute();
      else if (k === "arrowleft") seek(Math.max(0, playhead - (e.shiftKey ? 1 : 1 / FPS)));
      else if (k === "arrowright") seek(Math.min(total, playhead + (e.shiftKey ? 1 : 1 / FPS)));
      else if (k === "=" || k === "+") setPxPerSec((x) => Math.min(200, x * 1.5));
      else if (k === "-") setPxPerSec((x) => Math.max(1, x / 1.5));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // warn before leaving with unsaved changes
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);

  const sel = selected.length === 1 && film ? findClip(film, selected[0]) : undefined;
  const videosMissing = proxy?.missing.length ?? 0;

  return (
    <div className="flex h-screen flex-col bg-neutral-900 text-neutral-100">
      <header className="flex items-center gap-3 border-b border-neutral-800 px-4 py-2 text-sm">
        <Link href="/edit" className="text-neutral-400 hover:text-white">
          AICUT
        </Link>
        <span className="font-medium">{project}</span>
        {dirty && <span className="text-amber-400">● 未保存</span>}
        <span className="text-neutral-500">{status}</span>
        <div className="ml-auto flex items-center gap-2">
          {videosMissing > 0 && !proxy?.job?.running && (
            <button className="rounded bg-neutral-700 px-2 py-1 hover:bg-neutral-600" onClick={async () => setProxy(await proxies(project, true))}>
              生成预览文件（{videosMissing}）
            </button>
          )}
          {proxy?.job?.running && (
            <span className="text-neutral-400">
              预览文件 {proxy.job.done}/{proxy.job.total}…
            </span>
          )}
          <button className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-40" disabled={!past.length} onClick={undo}>
            撤销
          </button>
          <button className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-40" disabled={!future.length} onClick={redo}>
            重做
          </button>
          <button className="rounded bg-blue-600 px-3 py-1 hover:bg-blue-500 disabled:opacity-40" disabled={!dirty} onClick={save}>
            保存
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center bg-black p-3">
          {props && film && total > 0 && (
            <Player
              ref={player}
              component={FilmComposition}
              inputProps={props}
              durationInFrames={Math.max(1, Math.ceil(total * FPS))}
              compositionWidth={film.width}
              compositionHeight={film.height}
              fps={FPS}
              style={{width: "100%", maxHeight: "100%", aspectRatio: `${film.width} / ${film.height}`}}
              acknowledgeRemotionLicense
            />
          )}
          <div className="mt-2 flex items-center gap-4 text-sm text-neutral-400">
            <div className="mr-4 flex items-center gap-1">
              <ToolButton label="✂ 切开" hint="S：在播放头处切开" onClick={doSplit} />
              <ToolButton label="🗑 删除" hint="⌫：删除选中的片段，后面自动接上" onClick={doDelete} disabled={!selected.length} />
              <ToolButton label="🔇 静音" hint="M" onClick={doMute} disabled={!selected.length} />
            </div>
            <button onClick={() => seek(Math.max(0, playhead - 5))}>◀◀</button>
            <button className="text-lg text-white" onClick={() => player.current?.toggle()}>
              ▶︎❚❚
            </button>
            <button onClick={() => seek(Math.min(total, playhead + 5))}>▶▶</button>
            <span className="tabular-nums">
              {fmt(playhead)} / {fmt(total)}
            </span>
            <div className="ml-4 flex items-center gap-1">
              <ToolButton label="－" hint="缩小时间线（-）" onClick={() => setPxPerSec((x) => Math.max(1, x / 1.5))} />
              <ToolButton label="＋" hint="放大时间线（+）" onClick={() => setPxPerSec((x) => Math.min(200, x * 1.5))} />
            </div>
          </div>
        </div>
        <aside className="w-80 shrink-0 space-y-2 overflow-y-auto border-l border-neutral-800 p-3 text-xs text-neutral-300">
          {sel ? (
            <>
              <div className="text-sm font-medium text-white">{sel.id}</div>
              <div>
                片中 {fmt(sel.at)} – {fmt(sel.at + length(sel, durations))}
              </div>
              <div className="break-all text-neutral-500">
                {sel.src} · {sel.in.toFixed(2)}–{(sel.out ?? durations[sel.src] ?? 0).toFixed(2)}s
                {sel.speed !== 1 ? ` · ${sel.speed}×` : ""}
              </div>
            </>
          ) : (
            <div className="text-neutral-500">{selected.length > 1 ? `已选 ${selected.length} 段` : "点时间线上的片段选中"}</div>
          )}
          <SuggestionPanel
            suggestions={suggestions}
            facts={facts}
            habits={habitStats}
            focus={focus}
            onAnalyse={async () => setFacts(await analysis(project, true))}
            onPick={(sg) => {
              setFocus(sg.key);
              seek(sg.from);
            }}
            onDecide={decide}
            odds={odds}
          />
          <div className="pt-4 leading-6 text-neutral-500">
            空格 播放/暂停 · S 在播放头切开
            <br />⌫ 删除并自动衔接 · M 静音
            <br />
            ⌘Z 撤销 · ⇧⌘Z 重做 · ⌘S 保存
            <br />
            ←/→ 逐帧（⇧ 一秒）· +/- 缩放
            <br />
            拖主轨片段两端 = 裁剪
          </div>
        </aside>
      </div>

      {film && (
        <div className="h-[38%] min-h-[220px] border-t border-neutral-800">
          <Timeline
            film={film}
            durations={durations}
            total={total}
            pxPerSec={pxPerSec}
            playhead={playhead}
            selected={selected}
            onSeek={seek}
            onSelect={setSelected}
            onTrim={doTrim}
            speech={(c) => speechOn(c, facts?.features[c.src], durations)}
            odds={(c) => odds?.clips[c.id]}
            marks={suggestions.map((sg) => ({from: sg.from, to: sg.to, active: sg.key === focus}))}
          />
        </div>
      )}
    </div>
  );
}

function ToolButton({label, hint, onClick, disabled}: {label: string; hint: string; onClick: () => void; disabled?: boolean}) {
  return (
    <button
      title={hint}
      disabled={disabled}
      onClick={(e) => {
        onClick();
        (e.currentTarget as HTMLButtonElement).blur(); // keep keys going to the editor, not this button
      }}
      className="rounded bg-neutral-800 px-2.5 py-1 text-neutral-100 hover:bg-neutral-700 disabled:opacity-40"
    >
      {label}
    </button>
  );
}

function SuggestionPanel(p: {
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
  const fmtT = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
  return (
    <div className="border-t border-neutral-800 pt-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-white">💡 建议 {p.suggestions.length ? `（${p.suggestions.length}）` : ""}</span>
        {p.facts && p.facts.missing.length > 0 && !job?.running && (
          <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={p.onAnalyse}>
            分析语音和画面
          </button>
        )}
      </div>
      {job?.running && (
        <div className="mb-2 text-neutral-400">
          分析中 {job.done}/{job.total}：{job.current}
        </div>
      )}
      {job?.error && <div className="mb-2 break-all text-red-400">分析出错：{job.error}</div>}
      {p.odds?.model && (
        <details className="mb-2 rounded bg-neutral-800/60 p-2 text-neutral-400">
          <summary className="cursor-pointer text-neutral-200">学到的习惯（{p.odds.model.rounds.length} 轮，{Math.round(p.odds.model.seconds)} 秒）</summary>
          <div className="mt-1 leading-5">
            常删：{p.odds.model.toward_cut.map(([n]) => n).join("、")}
            <br />
            常留：{p.odds.model.toward_keep.map(([n]) => n).join("、")}
            {p.odds.evaluation.map((e) => (
              <div key={e.round} className="tabular-nums">
                没见过的 {e.round.split(":").pop()}：命中 {Math.round(e.precision * 100)}% · 覆盖 {Math.round(e.recall * 100)}% · AUC {e.auc.toFixed(2)}
              </div>
            ))}
          </div>
        </details>
      )}
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-neutral-500">
        {(Object.keys(RULE_NAMES) as Rule[]).map((r) => {
          const h = p.habits[r];
          const n = h ? h.accepted + h.ignored : 0;
          return (
            <span key={r} title="接受次数 / 给出次数">
              {RULE_NAMES[r]} {n ? `${h!.accepted}/${n}` : "–"}
            </span>
          );
        })}
      </div>
      <div className="space-y-2">
        {p.suggestions.map((s) => (
          <div
            key={s.key}
            onClick={() => p.onPick(s)}
            className={`cursor-pointer rounded border p-2 ${s.key === p.focus ? "border-fuchsia-400 bg-neutral-800" : "border-neutral-800 hover:bg-neutral-800/60"}`}
          >
            <div className="flex justify-between text-neutral-100">
              <span>{s.title}</span>
              <span className="tabular-nums text-neutral-500">{fmtT(s.from)}</span>
            </div>
            <div className="mt-1 leading-5 text-neutral-400">{s.detail}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {s.actions.map((a, i) => (
                <button
                  key={i}
                  className="rounded bg-fuchsia-700 px-2 py-0.5 text-white hover:bg-fuchsia-600"
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onDecide(s, i);
                  }}
                >
                  {a.label}
                </button>
              ))}
              <button
                className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600"
                onClick={(e) => {
                  e.stopPropagation();
                  p.onDecide(s, null);
                }}
              >
                忽略
              </button>
            </div>
          </div>
        ))}
        {p.facts && !p.facts.missing.length && !p.suggestions.length && <div className="text-neutral-500">没有建议了 👍</div>}
      </div>
    </div>
  );
}

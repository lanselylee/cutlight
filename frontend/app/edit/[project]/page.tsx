"use client";
import {Player, PlayerRef} from "@remotion/player";
import Link from "next/link";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {BeautyPanel} from "@/components/editor/Beauty";
import {CaptionsPanel} from "@/components/editor/Captions";
import {TextInspector} from "@/components/editor/TextInspector";
import {NotesPanel} from "@/components/editor/Notes";
import {MODES, SoundPanel} from "@/components/editor/Sound";
import {kindVolume, replaceSound, restoreSound, setKindVolume, soundClips, soundOf} from "@/lib/film/audio";
import {Timeline} from "@/components/editor/Timeline";
import {FilmComposition, FilmProps} from "@/lib/film/FilmComposition";
import {analysis, AnalysisState, cutmap, CutMap, fileUrl, habits as loadHabits, logEdit, measure, proxies, ProxyState, readFilm, readLog, readNotes, saveFilm, saveNotes, exportFilm, ExportJob, reveal, cleanAudio, CleanMode, separate, SeparateState} from "@/lib/film/api";
import {Note, anchorAt, moveNote, newNote, timeOf} from "@/lib/film/notes";
import {Habits, RULE_NAMES, Rule, Suggestion, learned, speechOn, suggest} from "@/lib/film/suggest";
import {Durations, Film, clips, filmLength, findClip, length, mainTrack, parseFilm, serializeFilm} from "@/lib/film/model";
import {captionTrack, clipAt, linkLayers, moveClip, moveLayer, remove, setCaptions, split, splitLayer, toggleMute, trim} from "@/lib/film/ops";
import {StageSelect} from "@/components/editor/StageSelect";
import {LangSwitch, tx, txList, useLang} from "@/lib/i18n";

const FPS = 30;
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;

export default function EditorPage({params}: {params: {project: string}}) {
  const project = decodeURIComponent(params.project);
  const lang = useLang();
  const [film, setFilm] = useState<Film | null>(null);
  const [past, setPast] = useState<Film[]>([]);
  const [future, setFuture] = useState<Film[]>([]);
  const [durations, setDurations] = useState<Durations>({});
  const [proxy, setProxy] = useState<ProxyState | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [playhead, setPlayhead] = useState(0);
  const [pxPerSec, setPxPerSec] = useState(10);
  // layout: how tall the timeline is and how wide the side panel is (dragged by the person, remembered)
  const [timelineH, setTimelineH] = useStored("aicut.timelineH", 300);
  const [asideW, setAsideW] = useStored("aicut.asideW", 320);
  const [asideOpen, setAsideOpen] = useStored("aicut.asideOpen", 1);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState(() => tx("正在打开…"));
  const player = useRef<PlayerRef>(null);
  const [facts, setFacts] = useState<AnalysisState | null>(null);
  const [habitStats, setHabitStats] = useState<Habits>({});
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [odds, setOdds] = useState<CutMap | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState<Note | null>(null);
  const [exporting, setExporting] = useState<ExportJob | null>(null);
  const [cleanMode, setCleanMode] = useState<CleanMode>("voice");
  const [strength, setStrength] = useState(60);
  const [soundBusy, setSoundBusy] = useState<string | null>(null);
  const [sep, setSep] = useState<SeparateState | null>(null);

  // ---------------------------------------------------------------- load
  useEffect(() => {
    (async () => {
      const f0 = parseFilm(await readFilm(project));
      const open = [...new Set(f0.tracks.flatMap(clips).filter((c) => c.out === null).map((c) => c.src))];
      const d = await measure(project, open);
      setDurations(d);
      setFilm(linkLayers(f0, d));
      setNotes(await readNotes(project).catch(() => []));
      setProxy(await proxies(project));
      setFacts(await analysis(project));
      setHabitStats(await loadHabits());
      cutmap(project).then(setOdds, () => setOdds(null));
      const log = await readLog(project);
      setIgnored(new Set(log.filter((e) => e.op === "suggestion").map((e) => String(e.key))));
      setStatus("");
    })().catch((e) => setStatus(tx("打不开：{e}", {e: String(e)})));
  }, [project]);

  // export: pick up a running one after a reload, and poll while it runs
  useEffect(() => {
    exportFilm(project).then(setExporting, () => null);
  }, [project]);
  useEffect(() => {
    if (!exporting?.running) return;
    const id = setInterval(async () => setExporting(await exportFilm(project)), 1500);
    return () => clearInterval(id);
  }, [exporting?.running, project]);

  // voice/music separation: what is ready, and poll while it runs
  useEffect(() => {
    separate(project).then(setSep, () => setSep(null));
  }, [project]);
  useEffect(() => {
    if (!sep?.job?.running) return;
    const id = setInterval(async () => setSep(await separate(project)), 3000);
    return () => clearInterval(id);
  }, [sep?.job?.running, project]);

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
    // lang: the suggestions are written in the language shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [film, durations, facts, habitStats, ignored, odds, lang],
  );

  const total = useMemo(() => (film ? filmLength(film, durations) : 0), [film, durations]);

  const [pageVer, setPageVer] = useState<Record<string, number>>({}); // pages rewritten by 文字: reload them
  const props: FilmProps | null = useMemo(() => {
    if (!film) return null;
    const urls: Record<string, string> = {};
    for (const [src, v] of Object.entries(pageVer)) urls[src] = `${fileUrl(project, src)}?v=${v}`;
    for (const [src, path] of Object.entries(proxy?.ready ?? {})) urls[src] = `${fileUrl(project, path)}?v=${proxy?.versions?.[src] ?? 0}`;
    const css = film.head.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    return {film, durations, urls, base: fileUrl(project, ""), css};
  }, [film, durations, proxy?.ready, project, pageVer]);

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
    // a selected layer (badge, sticker, music) under the playhead is cut itself; otherwise the main clip there
    const mi = mainTrack(film);
    const layer = selected
      .map((id) => findClip(film, id))
      .find((c) => c && c.at < playhead && playhead < c.at + length(c, durations) && !clips(film.tracks[mi]).some((m) => m.id === c.id));
    if (layer) {
      apply(splitLayer(film, durations, layer.id, playhead), {op: "split", t: playhead, clip: describe(layer.id)});
      setStatus(tx("已切开 {id}：点后面那段，按 ⌫ 删除", {id: layer.id}));
      return;
    }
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
    setStatus(tx("保存中…"));
    const r = await saveFilm(project, serializeFilm(film));
    setDirty(false);
    setStatus(tx("已保存（旧版本在 {backup}）", {backup: r.backup}));
  };
  // ---------------------------------------------------------------- notes
  const noteTimes = (n: Note): [number, number] => (film ? [timeOf(film, n.from), timeOf(film, n.to)] : [n.from.t, n.to.t]);
  const storeNotes = async (next: Note[]) => {
    setNotes(next);
    try {
      await saveNotes(project, next);
    } catch (e) {
      setStatus(tx("标注没存上：{e}", {e: String(e)}));
    }
  };
  const startNote = () => {
    if (!film) return;
    // a note is about the moment under the playhead, never the whole of a selected clip (a badge runs the whole film);
    // its ends can be moved after with 从 / 到
    const [a, b] = [Math.max(0, Math.min(playhead, total - 3)), Math.min(total, Math.max(playhead, 0) + 3)];
    player.current?.pause();
    setDraft(newNote(film, durations, a, b));
  };
  const saveNote = (n: Note) => {
    const rest = notes.filter((x) => x.id !== n.id);
    storeNotes([...rest, n].sort((x, y) => noteTimes(x)[0] - noteTimes(y)[0]));
    setDraft(null);
    setStatus(tx("标注已保存"));
  };
  const setNoteEnd = (edge: "from" | "to", t: number) => {
    if (!film || !draft) return;
    const [a, b] = noteTimes(draft);
    setDraft(moveNote(film, durations, draft, edge === "from" ? t : a, edge === "to" ? t : b));
  };
  const pickNote = (n: Note) => {
    seek(noteTimes(n)[0]);
    setDraft(n);
  };

  // ---------------------------------------------------------------- sound
  const applyClean = async (all: boolean) => {
    if (!film) return;
    const targets = soundClips(film, all ? undefined : selected);
    if (!targets.length) return;
    const label = tx(MODES.find(([m]) => m === cleanMode)?.[1] ?? "");
    const srcs = [...new Set(targets.map((c) => c.src))];
    try {
      const files: Record<string, string> = {};
      for (const [i, src] of srcs.entries()) {
        setSoundBusy(tx("正在处理声音（{label} {strength}）{n}…", {label, strength, n: srcs.length > 1 ? ` ${i + 1}/${srcs.length}` : ""}));
        files[src] = await cleanAudio(project, src, cleanMode, strength);
      }
      const made = `${cleanMode}:${strength}`;
      apply(replaceSound(film, durations, targets.map((c) => c.id), [{kind: "clean", files, volume: 1, made}]), {
        op: "denoise", mode: cleanMode, strength, all, clips: targets.map((c) => c.id),
      });
      setStatus(all ? tx("已给全部片段降噪：{label} {strength}", {label, strength}) : tx("已给 {n} 个片段降噪：{label} {strength}", {n: targets.length, label, strength}));
    } catch (e) {
      setStatus(tx("降噪失败：{e}", {e: String(e)}));
    } finally {
      setSoundBusy(null);
    }
  };
  const restore = (all: boolean) => {
    if (!film) return;
    apply(restoreSound(film, durations, all ? undefined : selected), {op: "restore-sound", all, clips: all ? null : selected});
  };
  const startSeparate = async () => {
    if (!film) return;
    const srcs = [...new Set(soundClips(film).map((c) => c.src))];
    try {
      setSep(await separate(project, srcs));
    } catch (e) {
      setStatus(tx("分离失败：{e}", {e: String(e)}));
    }
  };
  // once the split is ready, put it on every clip (voice at full, music at full; the person sets the levels)
  useEffect(() => {
    if (!film || !sep || sep.job?.running) return;
    const ready = sep.ready;
    const todo = soundClips(film).filter((c) => ready[c.src] && !soundOf(film, c.id).some((s) => s.kind === "voice"));
    if (!todo.length || !sep.job || sep.job.done === 0) return;
    const pick = (k: "voice" | "music") => Object.fromEntries(Object.entries(ready).map(([src, v]) => [src, v[k]]));
    apply(replaceSound(film, durations, todo.map((c) => c.id), [
      {kind: "voice", files: pick("voice"), volume: 1, made: "split"},
      {kind: "music", files: pick("music"), volume: 1, made: "split"},
    ]), {op: "separate", clips: todo.map((c) => c.id)});
    setSep({...sep, job: null}); // applied once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sep?.job?.running, sep?.ready]);
  const selSound = (() => {
    if (!film || selected.length !== 1) return tx("原声");
    const s = soundOf(film, selected[0]);
    if (!s.length) return tx("原声");
    if (s.some((x) => x.kind === "voice")) return tx("人声 / 音乐已分离");
    const [m, k] = s[0].made.split(":");
    return tx("降噪 · {mode} {k}", {mode: tx(MODES.find(([x]) => x === m)?.[1] ?? m), k});
  })();
  const hasKind = (k: "voice" | "music") => !!film?.tracks.some((t) => t.attrs.some(([a, v]) => a === "data-aicut-audio" && v === k));

  const startExport = async () => {
    if (dirty) await save(); // the export renders the saved film
    setExporting(await exportFilm(project, true));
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
      if (["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)) return;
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
      else if (k === "f") {
        e.preventDefault();
        player.current?.requestFullscreen();
      } else if (k === "n") {
        e.preventDefault();
        startNote();
      }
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
  // the footage second under the playhead, for the beauty preview (none over a card or a gap)
  const footageT = (() => {
    if (!film) return null;
    const a = anchorAt(film, durations, playhead);
    return a.src && /\.(mov|mp4|m4v)$/i.test(a.src) && a.srcT !== undefined ? a.srcT : null;
  })();
  const videosMissing = proxy?.missing.length ?? 0;

  return (
    <div className="flex h-screen flex-col bg-neutral-900 text-neutral-100">
      <header className="flex items-center gap-3 border-b border-neutral-800 px-4 py-2 text-sm">
        <Link href="/edit" className="text-neutral-400 hover:text-white">
          AICUT
        </Link>
        <span className="font-medium">{project}</span>
        {dirty && <span className="text-amber-400">● {tx("未保存")}</span>}
        <span className="text-neutral-500">{status}</span>
        <div className="ml-auto flex items-center gap-2">
          <LangSwitch />
          {videosMissing > 0 && !proxy?.job?.running && (
            <button className="rounded bg-neutral-700 px-2 py-1 hover:bg-neutral-600" onClick={async () => setProxy(await proxies(project, true))}>
              {tx("生成预览文件（{n}）", {n: videosMissing})}
            </button>
          )}
          {proxy?.job?.running && (
            <span className="text-neutral-400">
              {tx("预览文件 {done}/{total}…", {done: proxy.job.done, total: proxy.job.total})}
            </span>
          )}
          <button className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-40" disabled={!past.length} onClick={undo}>
            {tx("撤销")}
          </button>
          <button className="rounded px-2 py-1 hover:bg-neutral-800 disabled:opacity-40" disabled={!future.length} onClick={redo}>
            {tx("重做")}
          </button>
          <button className="rounded bg-blue-600 px-3 py-1 hover:bg-blue-500 disabled:opacity-40" disabled={!dirty} onClick={save}>
            {tx("保存")}
          </button>
          {exporting?.running ? (
            <span className="tabular-nums text-amber-300" title={tx("导出在后台进行，可以继续看片")}>
              {tx("导出中")} · {tx(STAGES[exporting.stage] ?? exporting.stage)} {Math.round(exporting.progress * 100)}%
            </span>
          ) : (
            <button className="rounded bg-emerald-600 px-3 py-1 hover:bg-emerald-500" onClick={startExport} title={tx("按原片分辨率导出成片（会先保存）")}>
              {tx("导出")}
            </button>
          )}
          {exporting && !exporting.running && exporting.out && (
            <button className="text-emerald-300 hover:underline" onClick={() => reveal(project, exporting.out!)}>
              ✓ {tx("已导出（{s}s）· 在访达中显示", {s: exporting.seconds ?? 0})}
            </button>
          )}
          {exporting?.error && <span className="max-w-xs truncate text-red-400" title={exporting.error}>{tx("导出失败：{e}", {e: exporting.error})}</span>}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center bg-black p-3">
          {props && film && total > 0 && (
            <StageSelect
              pages={film.tracks.flatMap((tr, i) =>
                i === mainTrack(film) ? [] : clips(tr).filter((c) => c.tag === "iframe" && c.at <= playhead + 1e-3 && playhead < c.at + length(c, durations)).map((c) => c.id),
              )}
              selected={selected}
              filmWidth={film.width}
              onSelect={(id) => setSelected([id])}
              onClear={() => setSelected([])}
              onMove={(id, dx, dy) => {
                apply(moveLayer(film, id, dx, dy), {op: "move", clip: describe(id), dx: Math.round(dx), dy: Math.round(dy)});
                setStatus(tx("已移动 {id}（记得保存）", {id}));
              }}
            >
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
              // music + sound effects + the footage's own sound can overlap a lot (a title with several sounds over
              // a music cue); the default of 5 shared tags throws as soon as a sixth plays at once
              numberOfSharedAudioTags={32}
              allowFullscreen
              doubleClickToFullscreen
            />
            </StageSelect>
          )}
          <div className="mt-2 flex items-center gap-4 text-sm text-neutral-400">
            <div className="mr-4 flex items-center gap-1">
              <ToolButton label={`✂ ${tx("切开")}`} hint={tx("S：在播放头处切开")} onClick={doSplit} />
              <ToolButton label={`🗑 ${tx("删除")}`} hint={tx("⌫：删除选中的片段，后面自动接上")} onClick={doDelete} disabled={!selected.length} />
              <ToolButton label={`🔇 ${tx("静音")}`} hint="M" onClick={doMute} disabled={!selected.length} />
              <ToolButton label={`🏷 ${tx("标注")}`} hint={tx("N：从播放头起标 3 秒（起止可再调），写意见")} onClick={startNote} />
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
              <ToolButton label="－" hint={tx("缩小时间线（-）")} onClick={() => setPxPerSec((x) => Math.max(1, x / 1.5))} />
              <ToolButton label="＋" hint={tx("放大时间线（+）")} onClick={() => setPxPerSec((x) => Math.min(200, x * 1.5))} />
            </div>
            <div className="ml-4 flex items-center gap-1">
              <ToolButton label={`⛶ ${tx("全屏")}`} hint={tx("F：全屏看（Esc 退出；双击画面也可以）")} onClick={() => player.current?.requestFullscreen()} />
              <ToolButton label={asideOpen ? `⇥ ${tx("收起侧栏")}` : `⇤ ${tx("侧栏")}`} hint={tx("收起右边的面板，画面更大")} onClick={() => setAsideOpen(asideOpen ? 0 : 1)} />
            </div>
          </div>
        </div>
        {asideOpen ? <Splitter dir="x" onDrag={(dx) => setAsideW((w) => Math.min(720, Math.max(220, w - dx)))} /> : null}
        <aside
          className={`shrink-0 space-y-2 overflow-y-auto p-3 text-xs text-neutral-300 ${asideOpen ? "" : "hidden"}`}
          style={{width: asideW}}
        >
          {sel ? (
            <>
              <div className="text-sm font-medium text-white">{sel.id}</div>
              <div>
                {tx("片中")} {fmt(sel.at)} – {fmt(sel.at + length(sel, durations))}
              </div>
              <div className="break-all text-neutral-500">
                {sel.src} · {sel.in.toFixed(2)}–{(sel.out ?? durations[sel.src] ?? 0).toFixed(2)}s
                {sel.speed !== 1 ? ` · ${sel.speed}×` : ""}
              </div>
            </>
          ) : (
            <div className="text-neutral-500">{selected.length > 1 ? tx("已选 {n} 段", {n: selected.length}) : tx("点时间线上的片段选中")}</div>
          )}
          {sel && sel.tag === "iframe" && !sel.src.startsWith("fx/cap/") && (
            <TextInspector
              project={project}
              id={sel.id}
              src={sel.src}
              onSaved={(src, v) => {
                setPageVer((m) => ({...m, [src]: v}));
                setStatus(tx("{id} 已更新（文字设置直接存好了）", {id: sel.id}));
              }}
            />
          )}
          <NotesPanel
            notes={notes}
            draft={draft}
            times={noteTimes}
            playhead={playhead}
            onDraft={setDraft}
            onSetEnd={setNoteEnd}
            onSave={saveNote}
            onDelete={(id) => {
              storeNotes(notes.filter((n) => n.id !== id));
              if (draft?.id === id) setDraft(null);
            }}
            onToggleDone={(id) => storeNotes(notes.map((n) => (n.id === id ? {...n, done: !n.done} : n)))}
            onPick={pickNote}
          />
          <SoundPanel
            mode={cleanMode}
            strength={strength}
            busy={soundBusy}
            selected={film ? soundClips(film, selected).length : 0}
            current={selSound}
            sep={sep}
            voiceVol={film && hasKind("voice") ? kindVolume(film, "voice") : null}
            musicVol={film && hasKind("music") ? kindVolume(film, "music") : null}
            onMode={setCleanMode}
            onStrength={setStrength}
            onApply={applyClean}
            onRestore={restore}
            onSeparate={startSeparate}
            onVolume={(k, v) => film && apply(setKindVolume(film, k, v), {op: "volume", kind: k, volume: v})}
          />
          <CaptionsPanel
            project={project}
            onFilm={!!film && captionTrack(film) >= 0}
            footageT={footageT}
            onPages={(src, pages, why) => {
              if (!film) return;
              apply(setCaptions(film, durations, src, pages), {op: "captions", why, lines: pages.length});
              setStatus(pages.length ? tx("{why}：已放到片子上（记得保存）", {why}) : tx("字幕已去掉（记得保存）"));
            }}
            onSeekFootage={(t) => {
              if (!film) return;
              const c = clips(film.tracks[mainTrack(film)]).find((m) => m.tag === "video" && m.in <= t && t < (m.out ?? Infinity));
              if (c) seek(c.at + (t - c.in) / c.speed);
            }}
          />
          <BeautyPanel
            project={project}
            footageT={footageT}
            onApplied={async () => {
              setStatus(tx("美颜已应用，正在更新预览文件…"));
              setProxy(await proxies(project, true));
            }}
          />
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
            {tx("N 标注（标签 + 意见，AI 直接读）")}
            <br />
            {tx("F 全屏 · 拖灰色分隔线调大小")}
            <br />
            {tx("空格 播放/暂停 · S 在播放头切开")}
            <br />
            {tx("⌫ 删除并自动衔接 · M 静音")}
            <br />
            {tx("⌘Z 撤销 · ⇧⌘Z 重做 · ⌘S 保存")}
            <br />
            {tx("←/→ 逐帧（⇧ 一秒）· +/- 缩放")}
            <br />
            {tx("拖主轨片段两端 = 裁剪")}
          </div>
        </aside>
      </div>

      {film && (
        <>
        <Splitter dir="y" onDrag={(dy) => setTimelineH((h) => Math.min(window.innerHeight - 200, Math.max(120, h - dy)))} />
        <div className="shrink-0" style={{height: timelineH}}>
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
            onMoveClip={(id, at, dest) => {
              if (!film) return;
              apply(moveClip(film, durations, id, at, dest), {op: "move-layer", clip: describe(id), at, dest});
              setStatus("newAt" in dest ? tx("{id} 放到了新轨道（记得保存）", {id}) : tx("{id} 已移动（记得保存）", {id}));
            }}
            speech={(c) => speechOn(c, facts?.features[c.src], durations)}
            odds={(c) => odds?.clips[c.id]}
            marks={suggestions.map((sg) => ({from: sg.from, to: sg.to, active: sg.key === focus}))}
            notes={[...notes.filter((n) => n.id !== draft?.id), ...(draft ? [draft] : [])].map((n) => {
              const [a, b] = noteTimes(n);
              return {id: n.id, from: a, to: b, verdict: n.verdict, done: n.done, active: n.id === draft?.id, label: [...n.tags.map((g) => tx(g)), n.text].filter(Boolean).join(" · ") || tx("（新标注）")};
            })}
            onPickNote={(id) => {
              const n = notes.find((x) => x.id === id);
              if (n) pickNote(n);
            }}
          />
        </div>
        </>
      )}
    </div>
  );
}

const STAGES: Record<string, string> = {
  starting: "准备",
  "cutting the pictures": "切画面",
  "drawing titles and stickers": "画贴纸和片名",
  "mixing the sound": "混音",
  "putting it together": "合成",
};

/** Remembered between visits (localStorage), so the layout the person dragged to stays. */
function useStored(key: string, initial: number): [number, (v: number | ((x: number) => number)) => void] {
  const [v, setV] = useState(initial);
  useEffect(() => {
    try {
      const s = localStorage.getItem(key);
      if (s !== null && !Number.isNaN(Number(s))) setV(Number(s));
    } catch {
      /* private window: just do not remember */
    }
  }, [key]);
  const set = (x: number | ((y: number) => number)) =>
    setV((old) => {
      const next = typeof x === "function" ? x(old) : x;
      try {
        localStorage.setItem(key, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  return [v, set];
}

/** A bar to drag: between the picture and the timeline (y), or the picture and the side panel (x). */
function Splitter({dir, onDrag}: {dir: "x" | "y"; onDrag: (delta: number) => void}) {
  const start = (e: React.MouseEvent) => {
    e.preventDefault();
    let last = dir === "x" ? e.clientX : e.clientY;
    const move = (m: MouseEvent) => {
      const now = dir === "x" ? m.clientX : m.clientY;
      onDrag(now - last);
      last = now;
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = dir === "x" ? "col-resize" : "row-resize";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up, {once: true});
  };
  return (
    <div
      onMouseDown={start}
      title={tx("拖动调整大小")}
      className={`shrink-0 bg-neutral-800 transition-colors hover:bg-amber-400 ${dir === "x" ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize"}`}
    />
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
  // the habit model's feature names, from the server; "内容:风景空镜" is a content label
  const name = (n: string) => (n.startsWith("内容:") ? tx("内容:") + tx(n.slice(3)) : tx(n));
  return (
    <div className="border-t border-neutral-800 pt-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-white">💡 {tx("建议")} {p.suggestions.length ? `（${p.suggestions.length}）` : ""}</span>
        {p.facts && p.facts.missing.length > 0 && !job?.running && (
          <button className="rounded bg-neutral-700 px-2 py-0.5 hover:bg-neutral-600" onClick={p.onAnalyse}>
            {tx("分析语音和画面")}
          </button>
        )}
      </div>
      {job?.running && (
        <div className="mb-2 text-neutral-400">
          {tx("分析中 {done}/{total}：{current}", {done: job.done, total: job.total, current: job.current ?? ""})}
        </div>
      )}
      {job?.error && <div className="mb-2 break-all text-red-400">{tx("分析出错：{e}", {e: job.error})}</div>}
      {p.odds?.model && (
        <details className="mb-2 rounded bg-neutral-800/60 p-2 text-neutral-400">
          <summary className="cursor-pointer text-neutral-200">{tx("学到的习惯（{n} 轮，{s} 秒）", {n: p.odds.model.rounds.length, s: Math.round(p.odds.model.seconds)})}</summary>
          <div className="mt-1 leading-5">
            {tx("常删：")}{txList(p.odds.model.toward_cut.map(([n]) => name(n)))}
            <br />
            {tx("常留：")}{txList(p.odds.model.toward_keep.map(([n]) => name(n)))}
            {p.odds.evaluation.map((e) => (
              <div key={e.round} className="tabular-nums">
                {tx("没见过的 {round}：命中 {p}% · 覆盖 {r}% · AUC {auc}", {round: e.round.split(":").pop() ?? "", p: Math.round(e.precision * 100), r: Math.round(e.recall * 100), auc: e.auc.toFixed(2)})}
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
            <span key={r} title={tx("接受次数 / 给出次数")}>
              {tx(RULE_NAMES[r])} {n ? `${h!.accepted}/${n}` : "–"}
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
                {tx("忽略")}
              </button>
            </div>
          </div>
        ))}
        {p.facts && !p.facts.missing.length && !p.suggestions.length && <div className="text-neutral-500">{tx("没有建议了")} 👍</div>}
      </div>
    </div>
  );
}

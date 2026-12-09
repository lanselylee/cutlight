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
import {analysis, AnalysisState, cutmap, CutMap, fileUrl, habits as loadHabits, logEdit, measure, proxies, ProxyState, readFilm, readLog, readNotes, saveFilm, saveNotes, exportFilm, ExportJob, reveal, cleanAudio, CleanMode, separate, SeparateState, StyleState, styleState, styleUpload, styleUse, styleDelete, styleGrade, styleMusic, captionsPages, filmStamp, musicUpload, Stamp} from "@/lib/film/api";
import {Note, anchorAt, moveNote, newNote, timeOf} from "@/lib/film/notes";
import {Habits, Suggestion, learned, speechOn, suggest} from "@/lib/film/suggest";
import {Durations, Film, clips, filmLength, findClip, length, mainTrack, parseFilm, serializeFilm} from "@/lib/film/model";
import {captionTrack, clipAt, linkLayers, moveClip, moveLayer, remove, setCaptions, split, splitLayer, toggleMute, trim} from "@/lib/film/ops";
import {StageSelect} from "@/components/editor/StageSelect";
import {LangSwitch, tx, useLang} from "@/lib/i18n";
import {SuggestionPanel} from "@/components/editor/Suggestions";
import {StyleApply, StylePanel} from "@/components/editor/Style";
import {paceSuggestions, setStyleMusic, setStyleMusicVolume, styleMusicSrc, styleMusicVolume} from "@/lib/film/style";
import {Badge, Button, Empty, Section} from "@/components/editor/ui";
import {Brand} from "@/components/editor/Logo";
import {ThemeSwitch, useTheme} from "@/lib/theme";
import {
  AlertCircle, AudioLines, Captions as CaptionsIcon, Check, ChevronLeft, Download, FileVideo, FolderOpen, Image as ImageIcon, Keyboard, Lightbulb,
  LoaderCircle, Maximize, MousePointerClick, Music, Palette, PanelRight, Pause, Play, Redo2, Save, Scissors, SkipBack, SkipForward, Sparkles, Tag, Trash2,
  Type, Undo2, VolumeX, X, ZoomIn, ZoomOut, type LucideIcon,
} from "lucide-react";

const FPS = 30;
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;

export default function EditorPage({params}: {params: {project: string}}) {
  const project = decodeURIComponent(params.project);
  const lang = useLang();
  const theme = useTheme();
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
  const [panelW, setPanelW] = useStored("aicut.panelW", 340);
  const [tab, setTab] = useStored("aicut.tab", 0); // which tool panel is open (index in TABS), -1 for none
  const [inspectorOpen, setInspectorOpen] = useStored("aicut.inspector", 1);
  const [playing, setPlaying] = useState(false);
  const timelineBox = useRef<HTMLDivElement>(null);
  // the preview area's size, so the player can fit the film exactly (no letterbox frame around a portrait video)
  const stageBox = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({w: 0, h: 0});
  useEffect(() => {
    const el = stageBox.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStage({w: e.contentRect.width, h: e.contentRect.height}));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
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
  // 风格参考: the project's style card, whether its pace is suggested, captions put on this session, the music's credit
  const [styleSt, setStyleSt] = useState<StyleState | null>(null);
  const [styleUploading, setStyleUploading] = useState(false);
  const [pace, setPace] = useState(false);
  const [capStyled, setCapStyled] = useState(false);
  const [credit, setCredit] = useState<string | null>(null);
  useEffect(() => {
    setPace(localStorage.getItem(`aicut.pace.${project}`) === "1");
    styleState(project).then(setStyleSt, () => setStyleSt(null));
  }, [project]);
  useEffect(() => {
    if (!styleSt?.job?.running) return;
    const id = setInterval(async () => setStyleSt(await styleState(project)), 1500);
    return () => clearInterval(id);
  }, [styleSt?.job?.running, project]);
  const setPaceOn = (on: boolean) => {
    setPace(on);
    localStorage.setItem(`aicut.pace.${project}`, on ? "1" : "0");
  };

  // ---------------------------------------------------------------- load
  const loadFilm = useCallback(async () => {
    const f0 = parseFilm(await readFilm(project));
    const open = [...new Set(f0.tracks.flatMap(clips).filter((c) => c.out === null).map((c) => c.src))];
    const d = await measure(project, open);
    return {film: linkLayers(f0, d), durations: d};
  }, [project]);
  useEffect(() => {
    (async () => {
      const l = await loadFilm();
      setDurations(l.durations);
      setFilm(l.film);
      setNotes(await readNotes(project).catch(() => []));
      setProxy(await proxies(project));
      setFacts(await analysis(project));
      setHabitStats(await loadHabits());
      cutmap(project).then(setOdds, () => setOdds(null));
      const log = await readLog(project);
      setIgnored(new Set(log.filter((e) => e.op === "suggestion").map((e) => String(e.key))));
      setStatus("");
    })().catch((e) => setStatus(tx("打不开：{e}", {e: String(e)})));
  }, [project, loadFilm]);

  // ---------------------------------------------------------------- edits made outside (an agent, a script)
  // film.html, its pages and the style settings are watched; a change on disk is loaded as one undoable step.
  // With unsaved edits here nothing is overwritten: the person chooses.
  const seen = useRef<Stamp | null>(null);
  const live = useRef({film, dirty});
  live.current = {film, dirty};
  const [outside, setOutside] = useState(false);
  const takeOutside = useCallback(async () => {
    const l = await loadFilm();
    const cur = live.current.film;
    setOutside(false);
    if (cur && serializeFilm(cur) === serializeFilm(l.film)) return false;
    setDurations((d) => ({...d, ...l.durations}));
    if (cur) {
      setPast((p) => [...p.slice(-200), cur]);
      setFuture([]);
    }
    setFilm(l.film);
    setDirty(false);
    return true;
  }, [loadFilm]);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.hidden || !live.current.film) return;
      const s = await filmStamp(project).catch(() => null);
      const old = seen.current;
      if (!s || stop) return;
      seen.current = s;
      if (!old) return;
      const pages = Object.keys(s.pages).filter((k) => old.pages[k] !== undefined && old.pages[k] !== s.pages[k]);
      if (pages.length) setPageVer((m) => ({...m, ...Object.fromEntries(pages.map((k) => [k, s.pages[k]]))}));
      if (s.style !== old.style) styleState(project).then(setStyleSt, () => null);
      if (s.film !== old.film) {
        if (live.current.dirty) setOutside(true);
        else if (await takeOutside()) setStatus(tx("film.html 在外部被改过，已载入（可以撤销）"));
      }
    };
    const id = setInterval(tick, 1500);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [project, takeOutside]);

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
      film
        ? [
            ...(facts && odds ? learned(film, durations, odds.clips, ignored) : []),
            ...(facts ? suggest(film, durations, facts.features, habitStats, ignored) : []),
            ...(pace && styleSt?.card ? paceSuggestions(film, durations, facts?.features ?? {}, styleSt.card, ignored) : []),
          ].sort((a, b) => a.from - b.from)
        : [],
    // lang: the suggestions are written in the language shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [film, durations, facts, habitStats, ignored, odds, lang, pace, styleSt?.card],
  );

  const total = useMemo(() => (film ? filmLength(film, durations) : 0), [film, durations]);

  const [pageVer, setPageVer] = useState<Record<string, number>>({}); // pages rewritten by 文字: reload them
  const props: FilmProps | null = useMemo(() => {
    if (!film) return null;
    const urls: Record<string, string> = {};
    for (const [src, v] of Object.entries(pageVer)) urls[src] = `${fileUrl(project, src)}?v=${v}`;
    for (const [src, path] of Object.entries(proxy?.ready ?? {})) urls[src] = `${fileUrl(project, path)}?v=${proxy?.versions?.[src] ?? 0}`;
    const css = film.head.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    return {film, durations, urls, base: fileUrl(project, ""), css, grade: styleSt?.grade?.css};
  }, [film, durations, proxy?.ready, project, pageVer, styleSt?.grade?.css]);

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
    if (seen.current) seen.current = {...seen.current, film: r.stamp};
    setOutside(false);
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
    setTab(TAB_NOTES);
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
    setTab(TAB_NOTES);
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
    const play = () => setPlaying(true);
    const stop = () => setPlaying(false);
    p.addEventListener("frameupdate", on);
    p.addEventListener("play", play);
    p.addEventListener("pause", stop);
    p.addEventListener("ended", stop);
    return () => {
      p.removeEventListener("frameupdate", on);
      p.removeEventListener("play", play);
      p.removeEventListener("pause", stop);
      p.removeEventListener("ended", stop);
    };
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
  const openNotes = notes.filter((n) => !n.done).length;
  const zoomTo = (px: number) => setPxPerSec(Math.min(200, Math.max(1, px)));
  const fit = () => {
    const w = timelineBox.current?.clientWidth ?? 1000;
    if (total > 0) zoomTo((w - 140) / total);
  };

  // 风格参考: put the ticked parts of the card on the film (one undo step for the film's part)
  const applyStyle = async (a: StyleApply) => {
    const card = styleSt?.card;
    if (!film || !card) return;
    try {
      let next = film;
      const done: string[] = [];
      if (a.pace) {
        setPaceOn(true);
        done.push(tx("剪辑节奏"));
      }
      if (a.captions && card.captions && "style" in card.captions) {
        const c = card.captions;
        const r = await captionsPages(project, {style: c.style, y: c.y, size: c.size});
        if (r.pages.length) next = setCaptions(next, durations, r.src, r.pages);
        setCapStyled(true);
        done.push(r.pages.length ? tx("字幕样式") : tx("字幕样式（识别字幕后用上）"));
      }
      if (a.grade !== null) {
        setStyleSt(await styleGrade(project, a.grade));
        done.push(tx("调色"));
      }
      if (a.music) {
        const m = await styleMusic(project, a.music);
        next = setStyleMusic(next, durations, m.src, m.duration);
        setCredit(m.credit);
        done.push(tx("音乐"));
      }
      if (next !== film) apply(next, {op: "style", card: card.id, ...a});
      setStatus(tx("已应用：{what}（记得保存）", {what: done.join(" · ")}));
    } catch (e) {
      setStatus(tx("应用失败：{e}", {e: String(e)}));
    }
  };
  const [bgBusy, setBgBusy] = useState(false);
  const uploadMusic = async (file: File) => {
    if (!film) return;
    setBgBusy(true);
    try {
      const m = await musicUpload(project, file);
      apply(setStyleMusic(film, durations, m.src, m.duration, styleMusicVolume(film) ?? 0.3), {op: "music-upload", src: m.src});
      setCredit(null);
      setStatus(tx("已铺上背景音乐：{name}（记得保存）", {name: file.name}));
    } catch (e) {
      setStatus(tx("曲子没传上：{e}", {e: String(e)}));
    } finally {
      setBgBusy(false);
    }
  };
  const bgSrc = film ? styleMusicSrc(film) : null;

  const undoStyle = async (k: keyof StyleApply) => {
    if (k === "pace") setPaceOn(false);
    if (k === "grade") setStyleSt(await styleGrade(project, 0));
    if (k === "music" && film) {
      apply(setStyleMusic(film, durations, null), {op: "style-music-off"});
      setCredit(null);
    }
  };

  const panels: Record<TabKey, React.ReactNode> = {
    notes: (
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
    ),
    sound: (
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
        bg={film && bgSrc ? {name: bgSrc.split("/").pop() ?? bgSrc, volume: styleMusicVolume(film) ?? 1} : null}
        bgBusy={bgBusy}
        onBgFile={uploadMusic}
        onBgVolume={(v) => film && apply(setStyleMusicVolume(film, v), {op: "music-volume", volume: v})}
        onBgRemove={() => {
          if (!film) return;
          apply(setStyleMusic(film, durations, null), {op: "style-music-off"});
          setCredit(null);
        }}
      />
    ),
    captions: (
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
    ),
    beauty: (
      <BeautyPanel
        project={project}
        footageT={footageT}
        onApplied={async () => {
          setStatus(tx("美颜已应用，正在更新预览文件…"));
          setProxy(await proxies(project, true));
        }}
      />
    ),
    suggest: (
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
    ),
    style: (
      <StylePanel
        project={project}
        state={styleSt}
        applied={{pace, captions: capStyled, grade: styleSt?.grade?.strength ?? null, music: film ? styleMusicSrc(film) : null}}
        paceCount={suggestions.filter((sg) => sg.rule === "pace").length}
        uploading={styleUploading}
        credit={credit}
        onUpload={async (file, keep) => {
          setStyleUploading(true);
          try {
            setStyleSt(await styleUpload(project, file, keep));
          } catch (e) {
            setStatus(tx("上传失败：{e}", {e: String(e)}));
          } finally {
            setStyleUploading(false);
          }
        }}
        onUse={async (id) => setStyleSt(await styleUse(project, id))}
        onDelete={async (id) => {
          await styleDelete(id);
          setStyleSt(await styleState(project));
        }}
        onApply={applyStyle}
        onUndo={undoStyle}
        onShowPace={() => setTab(TABS.findIndex((t) => t.key === "suggest"))}
      />
    ),
    keys: <Shortcuts />,
  };
  const badge: Partial<Record<TabKey, React.ReactNode>> = {
    notes: openNotes ? <Badge tone="amber">{openNotes}</Badge> : null,
    suggest: suggestions.length ? <Badge>{suggestions.length}</Badge> : null,
  };
  const current = TABS[tab];

  return (
    <div data-theme={theme} className="ed flex h-screen flex-col overflow-hidden bg-ed-bg text-[13px] text-ed-text">
      {/* ---------------------------------------------------------------- top bar */}
      <header className="ed-paper ed-brush relative flex h-12 shrink-0 items-center gap-3 border-b border-ed-line bg-ed-panel pl-2 pr-3">
        <Link href="/edit" className="flex items-center gap-1.5 rounded-md py-1 pl-1 pr-2 text-ed-sub transition-colors hover:bg-ed-hover hover:text-ed-text" data-tip={tx("全部项目")} data-tip-side="bottom">
          <ChevronLeft size={15} />
          <Brand />
        </Link>
        <div className="h-5 w-px bg-ed-line2" />
        <span className="truncate text-[13px] font-medium text-ed-text">{project}</span>
        {dirty ? (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-monet-sun/10 px-2 py-0.5 text-[11px] font-medium text-monet-sun">
            <span className="h-1.5 w-1.5 rounded-full bg-monet-sun" />
            {tx("未保存")}
          </span>
        ) : film ? (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-ed-mute">
            <Check size={12} />
            {tx("已保存")}
          </span>
        ) : null}
        {outside ? (
          <span className="flex min-w-0 items-center gap-2 rounded-md bg-monet-sun/10 px-2 py-0.5 text-[12px] text-monet-sun">
            <AlertCircle size={13} className="shrink-0" />
            <span className="truncate">{tx("film.html 在外部被改过，你这里也有没保存的修改")}</span>
            <Button size="xs" variant="soft" onClick={() => takeOutside().then(() => setStatus(tx("已载入外部的修改（可以撤销）")))}>
              {tx("载入外部的")}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setOutside(false)} tip={tx("保存时会覆盖外部的修改")}>
              {tx("保留我的")}
            </Button>
          </span>
        ) : (
          status && <span className="min-w-0 truncate text-[12px] text-ed-mute">{status}</span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {videosMissing > 0 && !proxy?.job?.running && (
            <Button variant="soft" icon={FileVideo} onClick={async () => setProxy(await proxies(project, true))}>
              {tx("生成预览文件（{n}）", {n: videosMissing})}
            </Button>
          )}
          {proxy?.job?.running && (
            <span className="flex items-center gap-1.5 text-[12px] text-ed-sub">
              <LoaderCircle size={13} className="animate-spin" />
              {tx("预览文件 {done}/{total}…", {done: proxy.job.done, total: proxy.job.total})}
            </span>
          )}
          <ThemeSwitch />
          <LangSwitch />
          <div className="mx-1 h-5 w-px bg-ed-line2" />
          <Button variant="ghost" icon={Undo2} tip={`${tx("撤销")}  ⌘Z`} tipSide="bottom" disabled={!past.length} onClick={undo} />
          <Button variant="ghost" icon={Redo2} tip={`${tx("重做")}  ⇧⌘Z`} tipSide="bottom" disabled={!future.length} onClick={redo} />
          <Button variant="ghost" icon={PanelRight} active={!!inspectorOpen} tip={tx("属性面板")} tipSide="bottom" onClick={() => setInspectorOpen(inspectorOpen ? 0 : 1)} />
          <div className="mx-1 h-5 w-px bg-ed-line2" />
          <Button icon={Save} disabled={!dirty} onClick={save} tip="⌘S" tipSide="bottom">
            {tx("保存")}
          </Button>
          {exporting?.running ? (
            <div
              className="relative h-8 w-40 overflow-hidden rounded-md bg-ed-raised ring-1 ring-accent/50"
              data-tip={`${tx(STAGES[exporting.stage] ?? exporting.stage)} · ${tx("导出在后台进行，可以继续看片")}`}
              data-tip-side="bottom-end"
            >
              <div className="absolute inset-y-0 left-0 bg-accent/35 transition-[width] duration-700" style={{width: `${Math.round(exporting.progress * 100)}%`}} />
              <span className="relative flex h-full items-center justify-center gap-1.5 text-[12px] font-medium tabular-nums">
                <LoaderCircle size={13} className="animate-spin" />
                {tx("导出中")} {Math.round(exporting.progress * 100)}%
              </span>
            </div>
          ) : (
            <Button variant="primary" size="md" icon={Download} onClick={startExport} tip={tx("按原片分辨率导出成片（会先保存）")} tipSide="bottom-end">
              {tx("导出")}
            </Button>
          )}
          {exporting && !exporting.running && exporting.out && (
            <Button
              variant="ghost"
              className="!text-monet-pad"
              icon={FolderOpen}
              tip={tx("已导出（{s}s）· 在访达中显示", {s: exporting.seconds ?? 0})}
              tipSide="bottom-end"
              onClick={() => reveal(project, exporting.out!)}
            />
          )}
          {exporting?.error && <Button variant="danger" icon={AlertCircle} tip={tx("导出失败：{e}", {e: exporting.error})} tipSide="bottom-end" />}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ---------------------------------------------------------------- tool rail + panel */}
        <nav className="ed-paper relative z-30 flex w-[76px] shrink-0 flex-col items-center gap-1 border-r border-ed-line bg-ed-panel py-2">
          {TABS.map((t, i) => (
            <button
              key={t.key}
              onClick={(e) => {
                setTab(tab === i ? -1 : i);
                e.currentTarget.blur();
              }}
              className={`group relative flex w-[66px] flex-col items-center gap-1 rounded-lg py-2 transition-colors ${t.key === "keys" ? "mt-auto" : ""} ${
                tab === i ? "bg-accent/15 text-accent-ink" : "text-ed-mute hover:bg-ed-hover hover:text-ed-text"
              }`}
            >
              {tab === i && <span className="absolute -left-[5px] top-2 bottom-2 w-[3px] rounded-r bg-accent" />}
              <t.icon size={19} strokeWidth={1.8} />
              <span className="max-w-full truncate px-0.5 text-[10px] font-medium">{tx(t.label)}</span>
              {badge[t.key] && <span className="absolute right-1 top-1">{badge[t.key]}</span>}
            </button>
          ))}
        </nav>
        {current && (
          <>
            <aside className="ed-paper flex shrink-0 flex-col bg-ed-panel" style={{width: panelW}}>
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-ed-line pl-4 pr-2">
                <h2 className="flex items-center gap-2 font-serif text-[16px] text-ed-text">
                  <current.icon size={15} className="text-accent" />
                  {tx(current.title)}
                </h2>
                <Button variant="ghost" size="xs" icon={X} tip={tx("收起")} tipSide="bottom-end" onClick={() => setTab(-1)} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{panels[current.key]}</div>
            </aside>
            <Splitter dir="x" onDrag={(dx) => setPanelW((w) => Math.min(640, Math.max(260, w + dx)))} />
          </>
        )}

        {/* ---------------------------------------------------------------- preview */}
        <main className="flex min-w-0 flex-1 flex-col">
          <div ref={stageBox} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden ed-pond p-5">
            {props && film && total > 0 ? (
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
                  style={{...fitted(film.width, film.height, stage.w - 40, stage.h - 40), borderRadius: 6, overflow: "hidden", boxShadow: "0 18px 50px rgba(3,12,16,.7), 0 0 0 1px rgba(239,237,226,.08)"}}
                  acknowledgeRemotionLicense
                  // music + sound effects + the footage's own sound can overlap a lot (a title with several sounds over
                  // a music cue); the default of 5 shared tags throws as soon as a sixth plays at once
                  numberOfSharedAudioTags={32}
                  allowFullscreen
                  doubleClickToFullscreen
                />
              </StageSelect>
            ) : (
              <span className="flex items-center gap-2 text-ed-mute">
                <LoaderCircle size={16} className="animate-spin" />
                {status || tx("正在打开…")}
              </span>
            )}
          </div>
          <div className="ed-paper relative flex h-12 shrink-0 items-center border-t border-ed-line bg-ed-panel px-4">
            <span className="text-[12px] tabular-nums">
              <span className="text-ed-text">{fmt(playhead)}</span>
              <span className="text-ed-mute"> / {fmt(total)}</span>
            </span>
            <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-2">
              <Button variant="ghost" icon={SkipBack} tip={tx("后退 5 秒")} onClick={() => seek(Math.max(0, playhead - 5))} />
              <button
                onClick={(e) => {
                  player.current?.toggle();
                  e.currentTarget.blur();
                }}
                data-tip={`${tx(playing ? "暂停" : "播放")}  Space`}
                className="grid h-9 w-9 place-items-center rounded-full bg-accent text-on-accent shadow-[0_4px_16px_-4px_rgba(227,154,174,.7)] transition-transform hover:scale-105"
              >
                {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
              </button>
              <Button variant="ghost" icon={SkipForward} tip={tx("前进 5 秒")} onClick={() => seek(Math.min(total, playhead + 5))} />
            </div>
            <div className="ml-auto">
              <Button variant="ghost" icon={Maximize} tip={`${tx("全屏")}  F`} tipSide="bottom-end" onClick={() => player.current?.requestFullscreen()} />
            </div>
          </div>
        </main>

        {/* ---------------------------------------------------------------- inspector */}
        {inspectorOpen ? (
          <aside className="ed-paper flex w-[300px] shrink-0 flex-col border-l border-ed-line bg-ed-panel">
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-ed-line pl-4 pr-2">
              <h2 className="font-serif text-[16px]">{tx("属性")}</h2>
              {selected.length > 0 && <Button variant="ghost" size="xs" icon={X} tip={tx("取消选择")} tipSide="bottom-end" onClick={() => setSelected([])} />}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {sel ? (
                <>
                  <Section>
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md" style={{background: `${KIND[sel.tag]?.color ?? "#555"}33`, color: KIND[sel.tag]?.color}}>
                        {(() => {
                          const I = KIND[sel.tag]?.icon ?? FileVideo;
                          return <I size={15} />;
                        })()}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-serif text-[15px]">{sel.id}</div>
                        <div className="text-[11px] text-ed-mute">{tx(KIND[sel.tag]?.label ?? "片段")}</div>
                      </div>
                    </div>
                    <dl className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-1.5 text-[12px]">
                      <dt className="text-ed-mute">{tx("片中")}</dt>
                      <dd className="tabular-nums">
                        {fmt(sel.at)} – {fmt(sel.at + length(sel, durations))}
                      </dd>
                      <dt className="text-ed-mute">{tx("时长")}</dt>
                      <dd className="tabular-nums">{length(sel, durations).toFixed(2)}s</dd>
                      {sel.speed !== 1 && (
                        <>
                          <dt className="text-ed-mute">{tx("速度")}</dt>
                          <dd>{sel.speed}×</dd>
                        </>
                      )}
                      <dt className="text-ed-mute">{tx("素材")}</dt>
                      <dd className="break-all text-ed-sub">
                        {sel.src}
                        <span className="text-ed-mute">
                          {" "}
                          · {sel.in.toFixed(2)}–{(sel.out ?? durations[sel.src] ?? 0).toFixed(2)}s
                        </span>
                      </dd>
                      {soundClips(film!, [sel.id]).length > 0 && (
                        <>
                          <dt className="text-ed-mute">{tx("声音")}</dt>
                          <dd>{selSound}</dd>
                        </>
                      )}
                    </dl>
                  </Section>
                  {sel.tag === "iframe" && !sel.src.startsWith("fx/cap/") && (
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
                </>
              ) : selected.length > 1 ? (
                <Empty icon={MousePointerClick}>{tx("已选 {n} 段", {n: selected.length})}</Empty>
              ) : (
                <Empty icon={MousePointerClick}>{tx("点时间线上的片段选中")}</Empty>
              )}
            </div>
          </aside>
        ) : null}
      </div>

      {/* ---------------------------------------------------------------- timeline */}
      {film && (
        <>
          <Splitter dir="y" onDrag={(dy) => setTimelineH((h) => Math.min(window.innerHeight - 200, Math.max(140, h - dy)))} />
          <div className="ed-paper flex shrink-0 flex-col bg-ed-panel" style={{height: timelineH}}>
            <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-ed-line px-2">
              <Button variant="ghost" icon={Scissors} tip={tx("S：在播放头处切开")} onClick={doSplit}>
                {tx("切开")}
              </Button>
              <Button variant="ghost" icon={Trash2} tip={tx("⌫：删除选中的片段，后面自动接上")} onClick={doDelete} disabled={!selected.length}>
                {tx("删除")}
              </Button>
              <Button variant="ghost" icon={VolumeX} tip="M" onClick={doMute} disabled={!selected.length}>
                {tx("静音")}
              </Button>
              <div className="mx-1.5 h-4 w-px bg-ed-line2" />
              <Button variant="ghost" icon={Tag} className="!text-monet-sun/90 hover:!text-monet-sun" tip={tx("N：从播放头起标 3 秒（起止可再调），写意见")} onClick={startNote}>
                {tx("标注")}
              </Button>
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="xs" icon={ZoomOut} tip={tx("缩小时间线（-）")} onClick={() => zoomTo(pxPerSec / 1.5)} />
                <input
                  type="range"
                  min={0}
                  max={Math.log(200)}
                  step={0.01}
                  value={Math.log(pxPerSec)}
                  onChange={(e) => zoomTo(Math.exp(Number(e.target.value)))}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="ed-range w-28"
                  style={{["--fill" as string]: `${(Math.log(pxPerSec) / Math.log(200)) * 100}%`, ["--tint" as string]: "#7d9490"}}
                />
                <Button variant="ghost" size="xs" icon={ZoomIn} tip={tx("放大时间线（+）")} onClick={() => zoomTo(pxPerSec * 1.5)} />
                <Button variant="ghost" size="xs" onClick={fit} tip={tx("整片放进时间线")} tipSide="bottom-end">
                  {tx("适应")}
                </Button>
              </div>
            </div>
            <div ref={timelineBox} className="min-h-0 flex-1">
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
          </div>
        </>
      )}
    </div>
  );
}

/** The largest size with the film's shape that fits the box. */
function fitted(w: number, h: number, bw: number, bh: number): {width: number; height: number} {
  const k = Math.max(0.01, Math.min(bw / w, bh / h));
  return {width: Math.floor(w * k), height: Math.floor(h * k)};
}

type TabKey = "notes" | "sound" | "captions" | "beauty" | "suggest" | "style" | "keys";
/** The tool rail: `label` under the icon, `title` on top of the open panel. */
const TABS: {key: TabKey; icon: LucideIcon; label: string; title: string}[] = [
  {key: "notes", icon: Tag, label: "标注", title: "标注"},
  {key: "sound", icon: AudioLines, label: "声音", title: "声音"},
  {key: "captions", icon: CaptionsIcon, label: "字幕", title: "识别字幕"},
  {key: "beauty", icon: Sparkles, label: "美颜", title: "美颜"},
  {key: "suggest", icon: Lightbulb, label: "建议", title: "建议"},
  {key: "style", icon: Palette, label: "风格", title: "风格参考"},
  {key: "keys", icon: Keyboard, label: "快捷键", title: "快捷键"},
];
const TAB_NOTES = TABS.findIndex((t) => t.key === "notes");

/** What a clip is, for the inspector (same colours as the timeline). */
const KIND: Record<string, {label: string; icon: LucideIcon; color: string}> = {
  video: {label: "视频", icon: FileVideo, color: "#5b8db0"},
  audio: {label: "音频", icon: Music, color: "#6d9a64"},
  iframe: {label: "图文", icon: Type, color: "#c49a45"},
  img: {label: "图片", icon: ImageIcon, color: "#8c7fc4"},
};

const SHORTCUTS: [string, string][] = [
  ["Space", "播放 / 暂停"],
  ["S", "在播放头切开"],
  ["⌫", "删除并自动衔接"],
  ["M", "静音"],
  ["N", "标注（标签 + 意见，AI 直接读）"],
  ["F", "全屏"],
  ["⌘ Z", "撤销"],
  ["⇧ ⌘ Z", "重做"],
  ["⌘ S", "保存"],
  ["← →", "逐帧"],
  ["⇧ ← →", "前后一秒"],
  ["+ −", "缩放时间线"],
];

function Shortcuts() {
  return (
    <Section>
      <div className="space-y-0.5">
        {SHORTCUTS.map(([k, what]) => (
          <div key={k} className="flex items-center justify-between rounded-md px-1 py-1.5 text-[12px] hover:bg-ed-raised">
            <span className="text-ed-sub">{tx(what)}</span>
            <kbd className="rounded border border-ed-line2 bg-ed-raised px-1.5 py-0.5 font-sans text-[11px] text-ed-text shadow-[0_1px_0_rgb(var(--ed-line2))]">{k}</kbd>
          </div>
        ))}
      </div>
      <div className="space-y-1 pt-2 text-[12px] leading-relaxed text-ed-mute">
        <p>{tx("拖主轨片段两端 = 裁剪")}</p>
        <p>{tx("拖其他轨道的片段可以换时间、换轨道")}</p>
        <p>{tx("拖面板之间的分隔线调大小")}</p>
      </div>
    </Section>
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

/** A bar to drag: between the picture and the timeline (y), or the tool panel and the picture (x). */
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
      className={`group relative z-20 shrink-0 ${dir === "x" ? "w-px cursor-col-resize bg-ed-line" : "h-px cursor-row-resize bg-ed-line"}`}
    >
      {/* a wider invisible grip, lit on hover */}
      <div className={`absolute transition-colors group-hover:bg-accent/70 ${dir === "x" ? "-left-[3px] -right-[3px] inset-y-0" : "-top-[3px] -bottom-[3px] inset-x-0"}`} />
    </div>
  );
}

/** The editor API, same-origin through the /editor-api rewrite (see next.config.mjs). */
export const EDITOR_API = "/editor-api";

export const fileUrl = (project: string, path: string) =>
  `${EDITOR_API}/${encodeURIComponent(project)}/files/${path.split("/").map(encodeURIComponent).join("/")}`;

async function ok(r: Response) {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r;
}

export async function listProjects(): Promise<{name: string; modified: number}[]> {
  return (await ok(await fetch(`${EDITOR_API}/projects`))).json();
}

export async function readFilm(project: string): Promise<string> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/film`, {cache: "no-store"}))).text();
}

export async function saveFilm(project: string, html: string): Promise<{backup: string; stamp: number}> {
  return (
    await ok(
      await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/film`, {
        method: "PUT",
        headers: {"Content-Type": "text/html"},
        body: html,
      }),
    )
  ).json();
}

/** When film.html, its pages and the style settings last changed on disk (ns): edits from an agent or a script. */
export type Stamp = {film: number; pages: Record<string, number>; style: number};

export async function filmStamp(project: string): Promise<Stamp> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/stamp`, {cache: "no-store"}))).json();
}

/** The person's own track, copied into the project's assets/music/. */
export async function musicUpload(project: string, file: File): Promise<{src: string; duration: number}> {
  const q = new URLSearchParams({filename: file.name});
  return (
    await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/music/upload?${q}`, {method: "POST", headers: {"Content-Type": "application/octet-stream"}, body: file}))
  ).json();
}

export type ProxyState = {
  ready: Record<string, string>;
  versions?: Record<string, number>; // proxy age, put on the URL so a rebuilt proxy is not served from the cache
  missing: string[];
  job: {running: boolean; done: number; total: number; current: string | null; error: string | null} | null;
};

export async function proxies(project: string, build = false): Promise<ProxyState> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/proxies`, {method: build ? "POST" : "GET"});
  await ok(r);
  return build ? {...(await proxies(project)), ...(await r.json())} : r.json();
}

export async function logEdit(project: string, event: Record<string, unknown>): Promise<void> {
  try {
    await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/log`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(event),
    });
  } catch {
    /* the log must never get in the way of editing */
  }
}

/** Seconds of each media file and page the film uses without an end in its fragment. */
export async function measure(project: string, srcs: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    srcs.map(async (src) => {
      const url = fileUrl(project, src);
      if (src.endsWith(".html")) {
        out[src] = await pageDuration(url);
        return;
      }
      out[src] = await new Promise<number>((resolve) => {
        const m = document.createElement(/\.(mp3|wav|m4a|aac|ogg)$/i.test(src) ? "audio" : "video");
        m.preload = "metadata";
        m.onloadedmetadata = () => resolve(m.duration);
        m.onerror = () => resolve(0);
        m.src = url;
      });
    }),
  );
  return out;
}

function pageDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const f = document.createElement("iframe");
    f.style.cssText = "position:absolute;width:10px;height:10px;left:-9999px";
    f.src = url;
    f.onload = async () => {
      const w = f.contentWindow as (Window & {film?: {duration?: number}}) | null;
      for (let i = 0; i < 60 && !w?.film; i++) await new Promise((r) => setTimeout(r, 50));
      resolve(w?.film?.duration ?? 5);
      f.remove();
    };
    document.body.appendChild(f);
  });
}

export type AnalysisState = {
  features: Record<string, import("./suggest").Features>;
  missing: string[];
  job: {running: boolean; done: number; total: number; current: string | null; error: string | null} | null;
};

export async function analysis(project: string, build = false): Promise<AnalysisState> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/analysis`, {method: build ? "POST" : "GET"});
  await ok(r);
  return build ? {...(await analysis(project)), ...(await r.json())} : r.json();
}

export async function readLog(project: string): Promise<Record<string, unknown>[]> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/log`, {cache: "no-store"}))).json();
}

export async function habits(): Promise<import("./suggest").Habits> {
  return (await ok(await fetch(`${EDITOR_API}/habits`, {cache: "no-store"}))).json();
}

export type CutMap = {
  clips: Record<string, {start: number; step: number; p: number[]; why: string[][]}>;
  model: {rounds: string[]; seconds: number; toward_cut: [string, number][]; toward_keep: [string, number][]} | null;
  evaluation: {round: string; precision: number; recall: number; auc: number; user_cut_share: number; seconds: number}[];
};

export async function cutmap(project: string): Promise<CutMap> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/cutmap`, {cache: "no-store"}))).json();
}

export async function readNotes(project: string): Promise<import("./notes").Note[]> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/notes`, {cache: "no-store"}))).json();
}

export async function saveNotes(project: string, notes: import("./notes").Note[]): Promise<void> {
  await ok(
    await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/notes`, {
      method: "PUT",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(notes),
    }),
  );
}

export type ExportJob = {running: boolean; stage: string; progress: number; out: string | null; error: string | null; seconds?: number};

export async function exportFilm(project: string, start = false): Promise<ExportJob | null> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/export`, {
    method: start ? "POST" : "GET",
    headers: {"Content-Type": "application/json"},
    body: start ? "{}" : undefined,
  });
  await ok(r);
  return (await r.json()).job;
}

export async function reveal(project: string, path: string): Promise<void> {
  await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/reveal`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({path}),
  });
}

export type CleanMode = "voice" | "hiss" | "wind";

/** A denoised copy of a whole source file (cached on the server by mode and strength); its project path. */
export async function cleanAudio(project: string, src: string, mode: CleanMode, strength: number): Promise<string> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/audio/clean`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({src, mode, strength}),
  });
  await ok(r);
  return (await r.json()).path;
}

export type SeparateState = {
  ready: Record<string, {voice: string; music: string}>;
  job: {running: boolean; done: number; total: number; current: string | null; error: string | null} | null;
};

/** Voice and music of source files, split apart (Demucs); POST starts it for the given files. */
export async function separate(project: string, srcs?: string[]): Promise<SeparateState> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/audio/separate`, {
    method: srcs ? "POST" : "GET",
    headers: {"Content-Type": "application/json"},
    body: srcs ? JSON.stringify({srcs}) : undefined,
  });
  await ok(r);
  return r.json();
}

// ---------------------------------------------------------------- 美颜

export type BeautyParams = {slim: number; eyes: number; smooth: number; white: number; ref: number; circles: number; folds: number; fill: number; dehaze: number; clear: number};
/** What 照参考图 learned from the person's photo pair: sizes after ÷ before (1 = unchanged). */
export type BeautyRef = {cheek_width: number; jaw_width: number; eye_distance: number; eyes_to_chin: number};
export type BeautyJob = {running: boolean; done: number; total: number; error: string | null; started: number; finished: number | null};
export type BeautyState = {params: BeautyParams; applied: (BeautyParams & Record<string, unknown>) | null; job: BeautyJob | null; ref: BeautyRef | null};

export async function beautyState(project: string): Promise<BeautyState> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/beauty`, {cache: "no-store"}))).json();
}

/** A before | after still of the face at footage second t, with these sliders (nothing is saved). */
export async function beautyPreview(project: string, t: number, params: BeautyParams): Promise<{url: string; face: boolean; gain: number}> {
  const r = await ok(
    await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/beauty/preview`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({t, ...params}),
    }),
  );
  const j = await r.json();
  return {url: `${fileUrl(project, j.path)}?v=${j.v}`, face: j.face, gain: j.gain};
}

/** Saves the sliders and redoes the whole footage in the background. */
export async function beautyApply(project: string, params: BeautyParams): Promise<BeautyState> {
  return (
    await ok(
      await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/beauty/apply`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(params),
      }),
    )
  ).json();
}

/** 照参考图: the untouched photo and the person's retouched copy (data URLs); learns the face reshape between them.
 *  Answers with the new state and a check still: original | retouched | the learned reshape on the original. */
export async function beautyRef(project: string, orig: string, edited: string): Promise<BeautyState & {checkUrl: string}> {
  const r = await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/beauty/ref`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({orig, edited}),
  });
  if (!r.ok) {
    let msg = `${r.status}`;
    try {
      msg = (await r.json()).detail ?? msg;
    } catch {}
    throw new Error(msg);
  }
  const j = await r.json();
  return {...j, checkUrl: `${fileUrl(project, j.check)}?v=${j.v}`};
}

// ---------------------------------------------------------------- 识别字幕

export type CaptionLine = {id: string; from: number; to: number; text: string}; // footage seconds
export type CaptionStyle = {key: string; name: string; font: string; weight?: number; fill: string; stroke?: string; strokeW?: number;
  plate?: string; plateAlpha?: number; radius?: number; shadow?: boolean; track?: number};
export type CaptionsState = {src: string | null; lines: CaptionLine[]; style: string; size: number; y: number; replace?: [string, string][];
  fixed?: [string, string][]; styles: CaptionStyle[]; job: {running: boolean; error: string | null; started: number} | null};
export type CaptionPage = CaptionLine & {page: string};

const capUrl = (project: string, tail = "") => `${EDITOR_API}/${encodeURIComponent(project)}/captions${tail}`;

export async function captionsState(project: string): Promise<CaptionsState> {
  return (await ok(await fetch(capUrl(project), {cache: "no-store"}))).json();
}

/** Starts recognising the voice in the background (about half a minute); poll captionsState until job.running is false. */
export async function captionsRecognize(project: string): Promise<CaptionsState> {
  return (await ok(await fetch(capUrl(project, "/recognize"), {method: "POST"}))).json();
}

/** Saves lines / style / size / position and writes one page per line; the editor lays the pages on the film. */
export async function captionsPages(
  project: string,
  body: Partial<Pick<CaptionsState, "lines" | "style" | "size" | "y" | "replace">>,
): Promise<{src: string; pages: CaptionPage[]}> {
  return (
    await ok(await fetch(capUrl(project, "/pages"), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)}))
  ).json();
}

// ---------------------------------------------------------------- 文字 (a page's settings)

export type PageSpec = Record<string, unknown> & {kind?: string; dur?: number};

export async function pageSpec(project: string, src: string): Promise<{var: string; spec: PageSpec}> {
  return (await ok(await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/page?src=${encodeURIComponent(src)}`, {cache: "no-store"}))).json();
}

export async function pageSave(project: string, src: string, spec: PageSpec): Promise<{v: number}> {
  return (
    await ok(
      await fetch(`${EDITOR_API}/${encodeURIComponent(project)}/page`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({src, spec}),
      }),
    )
  ).json();
}

// ---------------------------------------------------------------- 风格参考

export type StyleCard = {
  id: string;
  name: string;
  created: number;
  duration: number;
  rhythm: {shots: number; avg: number; median: number; p90: number; bars: number[]; shape: string; onbeat: number | null};
  transitions: {hard: number; dissolve: number; flash: number; count: number};
  captions: {style: string; y: number; size: number; fill?: string; stroke?: string | null; plate?: string | null; font?: string; motion?: string} | {error: string} | null;
  grade: {palette: string[]; words: string[]} | null;
  music: {bpm: number; mood: string} | null;
  matches: {track: string; similar: number; bpm: number; artist: string}[];
  thumb: string | null;
  kept: string | null;
};
export type StyleJob = {running: boolean; step: string; steps: string[]; error: string | null; started: number; finished: number | null; file: string};
export type StyleState = {card: StyleCard | null; grade: {strength: number; css: string; card: string} | null; job: StyleJob | null};

const styleUrl = (project: string, tail = "") => `${EDITOR_API}/${encodeURIComponent(project)}/style${tail}`;
const post = (body: unknown) => ({method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});

export async function styleState(project: string): Promise<StyleState> {
  return (await ok(await fetch(styleUrl(project), {cache: "no-store"}))).json();
}

export async function styleCards(): Promise<StyleCard[]> {
  return (await ok(await fetch(`${EDITOR_API}/style/cards`, {cache: "no-store"}))).json();
}

export const styleThumb = (id: string) => `${EDITOR_API}/style/cards/${encodeURIComponent(id)}/thumb`;

/** Sends the video and starts learning its style in the background; poll styleState until job.running is false. */
export async function styleUpload(project: string, file: File, keep: boolean): Promise<StyleState> {
  const q = new URLSearchParams({filename: file.name, keep: keep ? "true" : "false"});
  return (await ok(await fetch(`${styleUrl(project, "/upload")}?${q}`, {method: "POST", headers: {"Content-Type": "application/octet-stream"}, body: file}))).json();
}

export async function styleUse(project: string, card: string): Promise<StyleState> {
  return (await ok(await fetch(styleUrl(project, "/use"), post({card})))).json();
}

export async function styleDelete(card: string): Promise<void> {
  await ok(await fetch(`${EDITOR_API}/style/cards/${encodeURIComponent(card)}`, {method: "DELETE"}));
}

/** 0 turns the colour off. */
export async function styleGrade(project: string, strength: number): Promise<StyleState> {
  return (await ok(await fetch(styleUrl(project, "/grade"), post({strength})))).json();
}

export async function styleMusic(project: string, track: string): Promise<{src: string; duration: number; credit: string | null}> {
  return (await ok(await fetch(styleUrl(project, "/music"), post({track})))).json();
}

export const styleTrackUrl = (track: string) => `${EDITOR_API}/style/library/${encodeURIComponent(track)}`;

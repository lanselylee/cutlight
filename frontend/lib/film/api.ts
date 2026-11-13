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

export async function saveFilm(project: string, html: string): Promise<{backup: string}> {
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

export type ProxyState = {
  ready: Record<string, string>;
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

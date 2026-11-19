/**
 * Cleaner sound for main clips without touching their files: the clip is muted and a sound that stands in for it
 * (`data-mirror="<clip id>"`) plays a processed copy of the same file — denoised, or split into voice and music —
 * so it keeps the clip's in/out/at/speed through every cut, trim and ripple (see ops.reflow / split).
 *
 * Each stand-in sits on a track `data-aicut-audio="<kind>"` (clean | voice | music) and records what made it
 * (`data-aicut-made="voice:60"`); the clip it replaces is marked `data-aicut-replaced` so turning it off gives the
 * clip its own sound back.
 */
import {Attr, Clip, Durations, Film, Track, clips, get, mainTrack, set} from "./model";
import {reflow} from "./ops";

export type AudioKind = "clean" | "voice" | "music";
export type Processed = Record<string, string>; // source file -> processed copy (project path)

export const KIND_NAMES: Record<AudioKind, string> = {clean: "降噪后的声音", voice: "人声", music: "音乐"};

const trackOf = (f: Film, kind: AudioKind) => f.tracks.findIndex((t) => get(t.attrs, "data-aicut-audio") === kind);

/** The main clips that have sound of their own to replace (videos). */
export function soundClips(f: Film, ids?: string[]): Clip[] {
  const main = clips(f.tracks[mainTrack(f)]).filter((c) => c.tag === "video");
  return ids ? main.filter((c) => ids.includes(c.id)) : main;
}

function withoutStandIns(f: Film, clipIds: Set<string>, kinds: AudioKind[]): Film {
  return {
    ...f,
    tracks: f.tracks.map((t) => {
      const kind = get(t.attrs, "data-aicut-audio") as AudioKind | undefined;
      if (!kind || !kinds.includes(kind)) return t;
      return {...t, items: t.items.filter((it) => !(it.kind === "clip" && clipIds.has(get(it.attrs, "data-mirror") ?? "")))};
    }),
  };
}

function setReplaced(f: Film, ids: Set<string>, on: boolean): Film {
  const mi = mainTrack(f);
  return {
    ...f,
    tracks: f.tracks.map((t, ti) =>
      ti !== mi
        ? t
        : {
            ...t,
            items: t.items.map((it) => {
              if (it.kind !== "clip" || !ids.has(it.id)) return it;
              let attrs: Attr[] = it.attrs;
              const was = get(attrs, "data-aicut-replaced");
              if (on && was === undefined) {
                // remember whether the person had muted it, so turning this off does not unmute it
                attrs = set(attrs, "data-aicut-replaced", get(attrs, "muted") !== undefined ? "muted" : "");
                attrs = set(attrs, "muted", null);
              } else if (!on && was !== undefined) {
                attrs = set(attrs, "data-aicut-replaced", undefined);
                if (was !== "muted") attrs = set(attrs, "muted", undefined);
              }
              return {...it, attrs};
            }),
          },
    ),
  };
}

/**
 * Replace the sound of `ids` (main clips) with processed copies: `stems` gives, per kind of stand-in, the processed
 * file for each source and its volume. Replaces stand-ins of the same kinds made earlier.
 */
export function replaceSound(
  f: Film,
  d: Durations,
  ids: string[],
  stems: {kind: AudioKind; files: Processed; volume: number; made: string}[],
): Film {
  const targets = soundClips(f, ids).filter((c) => stems.every((s) => s.files[c.src]));
  if (!targets.length) return f;
  const idSet = new Set(targets.map((c) => c.id));
  const kinds = stems.map((s) => s.kind);
  // a clip has either a cleaned sound or a voice/music split, not both
  const other: AudioKind[] = kinds.includes("clean") ? ["voice", "music"] : ["clean"];
  let out = withoutStandIns(f, idSet, [...kinds, ...other]);
  out = setReplaced(out, idSet, true);
  for (const s of stems) {
    let ti = trackOf(out, s.kind);
    if (ti < 0) {
      const track: Track = {attrs: [["data-aicut-audio", s.kind]], items: []};
      out = {...out, tracks: [...out.tracks, track], between: [...out.between, "\n"]};
      ti = out.tracks.length - 1;
    }
    const made: Clip[] = targets.map((c) => ({
      kind: "clip",
      tag: "audio",
      id: `${c.id}-${s.kind}`,
      src: s.files[c.src],
      in: c.in,
      out: c.out ?? d[c.src] ?? null,
      at: c.at,
      speed: c.speed,
      attrs: [
        ["data-mirror", c.id],
        ["data-aicut-made", s.made],
        ...(s.volume !== 1 ? ([["volume", String(s.volume)]] as Attr[]) : []),
      ],
    }));
    out = {
      ...out,
      tracks: out.tracks.map((t, i) => (i === ti ? {...t, items: [...t.items, ...made].sort((a, b) => (a.kind === "clip" && b.kind === "clip" ? a.at - b.at : 0))} : t)),
    };
  }
  return reflow(out, d);
}

/** Give `ids` (or every clip) their own sound back. */
export function restoreSound(f: Film, d: Durations, ids?: string[]): Film {
  const targets = new Set(soundClips(f, ids).map((c) => c.id));
  let out = withoutStandIns(f, targets, ["clean", "voice", "music"]);
  out = setReplaced(out, targets, false);
  // drop stand-in tracks left empty (with the text that preceded each in the file)
  const keep = out.tracks.map((t) => !(get(t.attrs, "data-aicut-audio") && clips(t).length === 0));
  out = {...out, tracks: out.tracks.filter((_, i) => keep[i]), between: out.between.filter((_, i) => keep[i] ?? true)};
  return reflow(out, d);
}

/** Set the volume of every stand-in of a kind (the voice or the music after a split). */
export function setKindVolume(f: Film, kind: AudioKind, volume: number): Film {
  return {
    ...f,
    tracks: f.tracks.map((t) =>
      get(t.attrs, "data-aicut-audio") !== kind
        ? t
        : {...t, items: t.items.map((it) => (it.kind === "clip" ? {...it, attrs: set(it.attrs, "volume", volume === 1 ? undefined : String(volume))} : it))},
    ),
  };
}

/** What a clip's sound is now: its own, cleaned ("voice:60"), or split. */
export function soundOf(f: Film, id: string): {kind: AudioKind; made: string}[] {
  const out: {kind: AudioKind; made: string}[] = [];
  for (const t of f.tracks) {
    const kind = get(t.attrs, "data-aicut-audio") as AudioKind | undefined;
    if (!kind) continue;
    for (const c of clips(t)) if (get(c.attrs, "data-mirror") === id) out.push({kind, made: get(c.attrs, "data-aicut-made") ?? ""});
  }
  return out;
}

export function kindVolume(f: Film, kind: AudioKind): number {
  const t = f.tracks.find((x) => get(x.attrs, "data-aicut-audio") === kind);
  const c = t && clips(t)[0];
  return c ? Number(get(c.attrs, "volume") ?? 1) : 1;
}

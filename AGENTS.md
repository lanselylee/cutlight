# Cutlight · 剪光 — for agents

Cutlight is a video editor whose project is a text file. A film is a folder holding `film.html` (the open OpenFilm
format) plus its media. The person watches and fine-tunes it in the editor at
`http://localhost:3000/edit/<project>`; you (Claude Code, Codex, Gemini CLI, Cursor, any agent) edit the same file
from the terminal. **The editor watches the project: every change you write shows up there within two seconds, as
one step the person can undo.** If they have unsaved edits of their own, the editor asks them which version to keep.

## Run it

```bash
python3 -m uvicorn api.editor:app --port 8001       # the editor API (no --reload: restart it after changing api/)
cd frontend && npm run dev                          # the editor, http://localhost:3000/edit/<project>
bin/cutlight -h                                     # every command (put bin/ on your PATH, or call it by path)
```

Projects live in `~/Movies/OpenFilm/Projects/<name>/` (`AICUT_PROJECTS` to change). Keys go in `.env`
(`GEMINI_API_KEY` for caption-style reading and misheard-word fixes; everything else runs locally).

## How to work

1. **Look before you change.** `cutlight show <project>` lists every track and clip with its film time, source
   file and source seconds. `cutlight notes <project>` gives the person's own notes (made in the editor with N):
   where they are now and what plays there. Notes are often the brief.
2. **Prefer the tools to hand-editing.** Each tool reads a plan in `<project>/.film/` and rewrites only its own
   sections, keeping everything else (and the person's edits) as it is. Re-running a tool after a re-cut puts its
   effects back on their pictures. Hand-edit `film.html` only for what no tool does, and keep attributes you don't
   understand.
3. **Tell the person to look in the editor**, not at an export. Export (`cutlight export`) only when they ask:
   it takes minutes on a laptop.
4. **Keep the source's shape.** The output's size and orientation follow the footage unless the person asks.
5. **Never touch the footage** in `assets/`. Tools write new files beside it.

## Commands

| command | what it does |
|---|---|
| `cutlight projects` | the projects there are |
| `cutlight show <p> [--json]` | tracks and clips (start here) |
| `cutlight new <video> --name <p>` | a project from a video, its main track cut at the shot changes |
| `cutlight notes <p>` | the person's notes from the editor, placed on the film as it is now |
| `cutlight recut <p>` | main track from `.film/aicut-cut.json`: which stretches to keep, in what order, how fast |
| `cutlight opener <p>` | a cold open cut to the beat, from `.film/aicut-opener.json` |
| `cutlight fx <p>` | titles, doodle stickers, sound effects from `.film/aicut-fx.json`, each anchored to its picture |
| `cutlight music <p>` | music cues held to the picture, with ducking under talk, from `.film/aicut-music.json` |
| `cutlight bgm <p> <file or library track> [--volume 0.3]` / `--off` | one track under the whole film, fading in and out |
| `cutlight captions <p>` | subtitles from speech (Whisper, cached); the person places them from the editor's 字幕 panel |
| `cutlight style <p> <video> [--keep]` | learn a liked video's style (see below); it becomes the project's reference |
| `cutlight grade <p> <0-100>` | colour the footage toward the reference (preview and export); 0 turns it off |
| `cutlight beauty <p> …` | face retouching (see `api/beauty.py`) |
| `cutlight export <p> [--preview] [--range a b]` | render to `exports/` (only when asked) |

Each tool's file starts with its full plan format: read `api/<tool>.py` before writing a plan
(`recut.py`, `opener.py`, `fx.py`, `music.py`). Run `recut` first, then `fx` and `music`, so effects follow the cut.

## "Edit it like this video"

```bash
cutlight style <p> ~/Downloads/liked.mp4      # pace, transitions, caption look, colour, music mood
```

It prints what it learned: how long its shots are (average, median, 90th percentile, how that changes over the
video, how many cuts land on the beat), the share of hard cuts, dissolves and white flashes, the nearest caption style,
a palette, the music's tempo and mood, and the library tracks that sound most like it. Then use it:

- **pace**: write a cut list (`.film/aicut-cut.json`) whose shot lengths follow the reference's numbers. Leave
  stretches where someone talks alone; the pace of talk is not a style to copy.
- **music**: `cutlight bgm <p> "<matched track>"`. **Never use the reference video's own music**: a melody is
  copyrighted, a style is not. Library tracks by Kevin MacLeod need the credit `bgm` prints, in the video's
  description. A track the person brings is theirs to answer for.
- **colour**: `cutlight grade <p> 30` (30–60 looks natural; screen recordings should stay at 0).
- **captions**: the editor's 风格 panel applies the caption style once captions are recognised.

The reference video is deleted after analysis unless `--keep`; the card (numbers, palette, a thumbnail) stays in
`~/Movies/OpenFilm/StyleCards/`.

## film.html in brief

```html
<meta name="viewport" content="width=2160, height=3840">        <!-- the film's size -->
<section data-aicut-fx="captions"> … </section>                 <!-- first section is drawn on top -->
<section>                                                        <!-- main track: the one with the most videos -->
  <video id="s01" src="assets/rough.MOV#t=12.5,18" at="0"></video>
  <video id="s02" src="assets/rough.MOV#t=40,52" at="5.5" speed="2" muted></video>
</section>
<section data-aicut-fx="style-music">
  <audio id="style-music" src="assets/music/x.mp3#t=0,95" volume="0.3" overrides='[{"fade": [1, 3]}]'></audio>
</section>
```

- `src#t=in,out` is the stretch of the source played; `at` the film second it starts; `speed` plays it faster
  (its length on the film is `(out - in) / speed`). Clips on one track must not overlap.
- `<iframe>` clips are pages (titles, stickers, captions) drawn by `window.film.frame(t)`; they live in `fx/`
  and use the scripts in `effects/` (copied to the project's `_aicut/`).
- Clips on other tracks carry `data-attach="<main clip id>@<offset>"`: the editor moves them with that clip.
- `data-aicut-fx="…"` marks a section a tool owns (`captions`, `titles`, `doodles`, `sounds`, `music`,
  `style-music`); the tool rewrites the whole section, so put hand-made clips in a section of your own.
- `volume` (0–1.5), `muted`, and `overrides` `[{"fade": [in, out]}]` (seconds) set a clip's sound.

## Where things are

`api/` the tools and the editor API (FastAPI) · `frontend/` the editor (Next.js, Remotion player; preview and export
draw the same film) · `effects/` page scripts and caption styles · `asset_library/music/` the music library ·
`docs/editor-design.md` why the editor works as it does.

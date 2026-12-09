# Cutlight · 剪光

**A video editor whose project is a text file — so you and any AI agent can edit the same film.**

English · [中文](README.zh-CN.md)

![Cutlight editor: a beat-cut opener with polaroid credit cards, titles, stickers and sound effects on the timeline](docs/images/editor-opener.jpg)

A Cutlight film is a folder holding `film.html` (the open [OpenFilm](https://github.com/openfilm/openfilm) format) plus
its media. You watch and fine-tune it in the editor; an agent (Claude Code, Codex, Gemini CLI, Cursor…) edits the
same file from the terminal with the `cutlight` CLI. The editor watches the project, so every change an agent makes
shows up within two seconds, as one step you can undo.

## Features

- **Agent-native editing.** `bin/cutlight` exposes every tool (recut, opener, titles and stickers, music, captions,
  colour grade, export) as a command that reads a small JSON plan and rewrites only its own part of `film.html`.
  [`AGENTS.md`](AGENTS.md) is the manual an agent reads before it starts.
- **Effects that follow the picture.** Titles, stickers and sound effects are attached to a main-track clip
  (`data-attach="s07@1.2"`), so when you split, delete or re-cut, they move with their shot instead of drifting.
- **Learn a style from a video you like.** Drop in a reference video and Cutlight measures its pacing (shot
  lengths, cuts on the beat), transitions, caption look, colour palette and music mood, then applies them to your
  film. It learns the style, not the content: the reference is deleted after analysis.
- **Auto captions** from speech (Whisper, cached), with Gemini fixing misheard words, and eight caption styles.
- **Sound tools.** Background music with ducking under speech, RNNoise noise reduction, voice / music separation.
- **Fast local export.** Clips are cut once with hardware encoding and cached; title and sticker pages are drawn
  frame by frame in headless Chrome with transparency; one FFmpeg pass composites everything and levels the mix to
  −14 LUFS.
- **Notes as the brief.** Press <kbd>N</kbd> in the editor to leave a note on the timeline; `cutlight notes` hands
  it to the agent with the clip that plays there.
- Bilingual UI (English / 中文), dark and light themes.

## Screenshots

| Style reference | Auto captions |
|---|---|
| ![Style reference panel](docs/images/style-reference.jpg) | ![Caption styles](docs/images/captions.jpg) |

| Title card on the main track | Sound: music, noise reduction, separation |
|---|---|
| ![Title card](docs/images/editor-title.jpg) | ![Sound panel](docs/images/sound.jpg) |

## How it works

```
 agent in a terminal ──► bin/cutlight ──► api/*.py tools ──┐
                                                           ▼
                                        <project>/film.html + assets/
                                                           ▲
 you in the browser ──► Next.js editor ──► api/editor.py ──┘   (file watch → live reload, undoable)
```

```html
<section>                                                   <!-- main track -->
  <video id="s01" src="assets/rough.MOV#t=12.5,18" at="0"></video>
  <video id="s02" src="assets/rough.MOV#t=40,52" at="5.5" speed="2" muted></video>
</section>
<section data-aicut-fx="titles">                            <!-- owned by `cutlight fx` -->
  <iframe src="fx/title.html" at="0" data-attach="s01@0.4"></iframe>
</section>
```

## Quick start

Requirements: Python 3.10+, Node 18+, FFmpeg.

```bash
pip install -r requirements.txt
cp .env.example .env          # optional: GEMINI_API_KEY for caption fixes and style reading

python3 -m uvicorn api.editor:app --port 8001     # editor API
cd frontend && npm install && npm run dev         # editor at http://localhost:3000/edit

bin/cutlight new ~/Movies/trip.mov --name trip    # a project cut at its shot changes
bin/cutlight show trip                            # tracks and clips
```

Projects live in `~/Movies/OpenFilm/Projects/` (set `AICUT_PROJECTS` to change it). Everything except the optional
Gemini calls runs locally.

## Commands

| command | what it does |
|---|---|
| `cutlight show <p>` | tracks and clips, with film time and source seconds |
| `cutlight recut <p>` | rebuild the main track from a cut list |
| `cutlight opener <p>` | a cold open cut to the beat |
| `cutlight fx <p>` | titles, doodle stickers and sound effects, each anchored to its shot |
| `cutlight music <p>` / `bgm <p> <track>` | music cues held to the picture, ducked under speech |
| `cutlight captions <p>` | subtitles from speech |
| `cutlight style <p> <video>` | learn a liked video's style |
| `cutlight grade <p> <0-100>` | colour the footage toward the reference |
| `cutlight export <p>` | render to `exports/` |

## Project layout

`api/` tools and the editor API (FastAPI) · `frontend/` the editor (Next.js 14, Remotion player, Tailwind, Vitest) · `api/export.py` the renderer (FFmpeg + Playwright) ·
`effects/` page scripts and caption styles · `ai_video_editor/` the earlier template engine (reference video →
reusable style JSON → FFmpeg cut) · `docs/editor-design.md` design notes (Chinese).

## Music and copyright

The music library is not included in this repository. Cutlight never reuses a reference video's music or footage:
a melody is copyrighted, a style is not. Tracks by Kevin MacLeod (incompetech.com) are CC BY and need a credit,
which `cutlight bgm` prints.

# Cutlight · 剪光

**工程文件就是一个文本文件的视频剪辑器：你和任何 AI agent 都能剪同一部片子。**

[English](README.md) · 中文

![Cutlight 剪辑器：卡点开场、拍立得演职员卡片，时间线上有片名、贴纸和音效](docs/images/editor-opener.jpg)

一部 Cutlight 影片就是一个文件夹，里面是 `film.html`（开放的 [OpenFilm](https://github.com/openfilm/openfilm) 格式）和素材。
你在剪辑器里看片、微调；agent（Claude Code、Codex、Gemini CLI、Cursor……）在终端里用 `cutlight` 命令改同一个文件。
剪辑器会监听工程文件，agent 的每次修改两秒内就会出现在剪辑器里，并且是可以撤销的一步。

## 功能

- **为 agent 设计的剪辑方式。** `bin/cutlight` 把每个工具（重剪、开场、片名贴纸、音乐、字幕、调色、导出）做成命令：
  读一份小的 JSON 方案，只改写 `film.html` 里属于自己的部分。agent 开工前读 [`AGENTS.md`](AGENTS.md)。
- **特效跟着画面走。** 片名、贴纸、音效都附着在主轨的某个片段上（`data-attach="s07@1.2"`），切开、删除、重剪之后会跟着画面移动，不会错位。
- **学一个你喜欢的视频的风格。** 拖入参考视频，Cutlight 测出它的节奏（镜头时长、卡点比例）、转场、字幕样式、色调和音乐情绪，
  再应用到你的片子上。只学风格不搬内容：参考视频分析完就删除。
- **自动字幕**：Whisper 识别（有缓存），Gemini 修正听错的词，8 种字幕样式。
- **声音工具**：背景音乐在人声下自动压低，RNNoise 降噪，人声 / 音乐分离。
- **本地快速导出**：片段只剪一次（硬件编码、缓存），片名贴纸页面用无头 Chrome 逐帧透明绘制，最后一次 FFmpeg 合成，响度统一到 −14 LUFS。
- **标注就是需求。** 在剪辑器里按 <kbd>N</kbd> 在时间线上留标注；`cutlight notes` 把标注和那一刻的画面一起交给 agent。
- 中英双语界面，深色 / 浅色主题。

## 截图

| 风格参考 | 自动字幕 |
|---|---|
| ![风格参考面板](docs/images/style-reference.jpg) | ![字幕样式](docs/images/captions.jpg) |

| 主轨上的标题卡 | 声音：音乐、降噪、分离 |
|---|---|
| ![标题卡](docs/images/editor-title.jpg) | ![声音面板](docs/images/sound.jpg) |

## 快速开始

需要 Python 3.10+、Node 18+、FFmpeg。

```bash
pip install -r requirements.txt
cp .env.example .env          # 可选：GEMINI_API_KEY，用于字幕纠错和风格识别

python3 -m uvicorn api.editor:app --port 8001     # 剪辑器 API
cd frontend && npm install && npm run dev         # 剪辑器 http://localhost:3000/edit

bin/cutlight new ~/Movies/trip.mov --name trip    # 从视频新建工程，按镜头切好
bin/cutlight show trip                            # 查看轨道和片段
```

工程放在 `~/Movies/OpenFilm/Projects/`（用 `AICUT_PROJECTS` 修改）。除了可选的 Gemini 调用，全部在本地运行。
完整命令见 [`AGENTS.md`](AGENTS.md)。

## 音乐与版权

仓库不包含音乐库。Cutlight 从不复用参考视频的音乐或画面：旋律有版权，风格没有。
Kevin MacLeod（incompetech.com）的曲子是 CC BY 授权，需要署名，`cutlight bgm` 会打印署名文字。

早期版本（参考视频 → 风格 JSON → FFmpeg 自动剪）的说明见 [`docs/legacy-mvp-cli.zh-CN.md`](docs/legacy-mvp-cli.zh-CN.md)。

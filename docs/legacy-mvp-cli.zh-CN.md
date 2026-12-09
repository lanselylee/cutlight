# AI Video Editor MVP

一个先给自己用的最小版“风格记忆型 AI 剪辑 Agent”。

第一版没有复杂 UI，也不依赖云端模型。它做两件事：

1. 从参考视频学习一个可复用的风格 JSON。
2. 用这个风格 JSON 调用 FFmpeg 自动剪一个原始视频。

## Requirements

- Python 3.10+
- FFmpeg / FFprobe
- Pillow，用来生成开场文字 overlay

你电脑上已经有：

- `/opt/homebrew/bin/ffmpeg`
- `/opt/homebrew/bin/ffprobe`
- `Pillow 12.1.1`

## Usage

在项目目录运行：

```bash
cd /Users/xiaomengli/ai-video-editor-mvp
```

学习一个 vlog 风格：

```bash
python3 -m ai_video_editor.cli learn \
  --name my-vlog \
  --reference /path/to/reference-edited-vlog.mp4 \
  --category vlog \
  --opening-text "spend the day with me" \
  --max-output-duration 30
```

用这个风格剪一个原始视频：

```bash
python3 -m ai_video_editor.cli edit \
  --style my-vlog \
  --input /path/to/raw-video.mp4 \
  --output /Users/xiaomengli/ai-video-editor-mvp/exports/my-vlog-output.mp4
```

查看保存过的风格：

```bash
python3 -m ai_video_editor.cli styles
```

## OpenAI Style Learning

复制一份本地环境变量文件：

```bash
cp .env.example .env
```

然后把 `.env` 里的 `OPENAI_API_KEY` 换成你的 key。

使用 AI 分析参考视频风格：

```bash
python3 -m ai_video_editor.cli learn \
  --name my-vlog \
  --reference /path/to/reference-edited-vlog.mp4 \
  --category vlog \
  --opening-text "spend the day with me" \
  --max-output-duration 30 \
  --ai
```

如果你想换模型：

```bash
python3 -m ai_video_editor.cli learn \
  --name my-vlog \
  --reference /path/to/reference-edited-vlog.mp4 \
  --ai \
  --model gpt-4.1
```

详细分析一个参考视频里的开场、素材 overlay、转场：

```bash
python3 -m ai_video_editor.cli inspect \
  --name blogger-vlog-effect-test \
  --reference /path/to/reference-vlog.mp4
```

分析报告会保存到：

```text
/Users/xiaomengli/ai-video-editor-mvp/reports/
```

针对某个时间段做密集运动分析，例如分析开场 0-3 秒：

```bash
python3 -m ai_video_editor.cli motion-inspect \
  --name blogger-opening-slide \
  --reference /path/to/reference-vlog.mp4 \
  --start 0 \
  --end 3 \
  --step 0.2
```

把 motion 分析报告转换成可复用开场效果 recipe：

```bash
python3 -m ai_video_editor.cli recipe-from-report \
  --name blogger-opening-slide \
  --report reports/blogger-opening-slide-motion.json
```

Recipe 会保存到：

```text
/Users/xiaomengli/ai-video-editor-mvp/recipes/
```

用占位色块渲染 recipe 预览视频：

```bash
python3 -m ai_video_editor.cli render-recipe-preview \
  --recipe recipes/blogger-opening-slide.json \
  --output exports/blogger-opening-slide-preview.mp4 \
  --fps 24
```

扫描一个按文件名排序的素材目录：

```bash
python3 -m ai_video_editor.cli assets-manifest \
  --name aicute-test \
  --assets-dir /Users/xiaomengli/Desktop/AICUTE
```

用真实素材替换 recipe 槽位并渲染：

```bash
python3 -m ai_video_editor.cli render-template \
  --recipe recipes/blogger-opening-slide.json \
  --manifest manifests/aicute-test.json \
  --output exports/aicute-template-v1.mp4 \
  --max-clip-duration 3
```

从已有分析报告和 recipe 生成结构化模板目录：

```bash
python3 -m ai_video_editor.cli extract-template \
  --name blogger-vlog-template \
  --reference /Users/xiaomengli/Desktop/v0d00fg10000d4mh95vog65jl60ifdjg.MP4 \
  --inspection-report reports/blogger-vlog-effect-test.json \
  --motion-report reports/blogger-opening-slide-motion.json \
  --recipe recipes/blogger-opening-slide.json
```

模板会保存到：

```text
/Users/xiaomengli/ai-video-editor-mvp/templates/blogger-vlog-template/template.json
```

根据 `template.json` 的 slots、text layers、audio layers 渲染：

```bash
python3 -m ai_video_editor.cli render-structured-template \
  --template templates/blogger-vlog-template/template.json \
  --manifest manifests/aicute-test.json \
  --output exports/aicute-structured-template-v4.mp4
```

## What It Learns Today

现在的本地 MVP 会学习：

- 视频时长、比例、编码信息
- 参考视频的场景切换数量
- 估算平均镜头长度
- 输出比例，竖屏参考片会保存为 `9:16`
- 固定开场文字，例如 `spend the day with me`
- 默认色彩滤镜
- 使用 `--ai` 时，会抽取参考视频帧并让 OpenAI 生成更细的风格 JSON

剪辑导出时会：

- 根据风格规则生成时间线
- 按估算镜头长度切片
- 自动裁成 `9:16` 或 `16:9`
- 添加固定开场文字 overlay
- 套一个轻微的生活方式色彩滤镜
- 导出为 `.mp4`

保存位置：

```text
/Users/xiaomengli/ai-video-editor-mvp/styles/
```

## Next Steps

接下来最值得加的能力：

1. 接 OpenAI / 视频理解模型，真正分析字幕、转场、构图、动作、镜头类型。
2. 加 Whisper 自动转字幕。
3. 把风格 JSON 升级成更细的规则：开场、字幕、转场、调色、音乐卡点。
4. 做一个很薄的 Web UI，只负责上传、选择风格、预览导出。
5. 增加人工微调：改开场文字、删某个片段、重新生成时间线。

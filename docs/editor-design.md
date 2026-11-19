# AICUT 剪辑器设计（v0.1 草案）

> 目标：把 Xiaomeng 剪片子时真正用到的 OpenFilm 功能做进 AICUT，加上"删了自动衔接"和"按我的习惯给建议"，
> 剪辑时不再需要打开 OpenFilm Studio。

## 0. 依据：我实际用了什么

来自 glacier-mycut 四轮修改（`~/Movies/OpenFilm/Projects/glacier-mycut/.film/learn/user-cut-1..3.html`）：

| 操作 | 用过 | 说明 |
|---|---|---|
| 切开（split） | ✅ 多次 | 一段切成两段，删中间 |
| 删除 | ✅ 多次 | 每次都希望后面自动接上（OpenFilm 会留空档 → 黑屏） |
| 裁头尾（trim） | ✅ 多次 | 主要裁尾巴 |
| 静音 | ✅ | `muted` |
| 挪位置 | ✅ 一次 | 把最后一段拖到前一段后面（其实就是手动"衔接"） |
| 调顺序 / 变速 / 特效 / 文字 | ❌ | 这些由 Claude 生成，我只看效果 |

结论：**第一阶段只需要做好"看 + 切 + 删 + 裁 + 静音"，但每一步都要比 OpenFilm 顺手**；特效、标题、音效继续由 AI 生成，剪辑器只负责显示它们、并让它们跟着画面走。

## 1. 三个关键设计决定

### 1.1 文件格式：继续用 `film.html`
- 已有项目（冰川、11-03）直接能打开，不用迁移；OpenFilm 的 `look` / `render` 仍可作为备用检查和导出工具。
- `film.html` 是开放格式（MIT），`data-*` 属性可以放我们自己的信息而不破坏兼容。
- 读写时保留所有不认识的属性（style、overrides、class…），只改我们动过的。

### 1.2 预览和导出用同一个引擎：Remotion
- AICUT 前端已经有 `@remotion/player` 4.x。把 film.html 转成一个 Remotion 组件：
  `<video>` → `<OffthreadVideo startFrom endAt playbackRate>`，`<audio>` → `<Audio>`，
  页面（标题、贴纸）→ 自写 `<FilmPage>`：iframe + `delayRender` 等 `window.film.frame(t)` 画完。
- 预览 = 导出的同一份组件，所见即所得；导出用 `@remotion/renderer`，最后用 ffmpeg 统一响度（−14 LUFS，峰值 < −1 dBTP）。
- 注意：Remotion 对个人和 ≤3 人公司免费，作品集项目没问题。

### 1.3 "附着"：让音效、标题、贴纸跟着画面走（自动衔接的核心）
这几轮里我每次手动做的事，变成数据模型的一部分：

```
<audio id="sfx-punch-left-hit" ... data-attach="s37@4.053">
```
- 每个非主轨元素记住"挂在哪个主轨片段的第几秒"。
- 主轨删除 / 裁剪 / 移动后：重新排主轨（ripple），再按 `data-attach` 把附着元素放回去；
  挂的片段被删了，附着元素一起删（或进"回收站"可恢复）。
- 镜像音轨（例如冰洞用 `rough-cavefade.wav` 替换原声）用 `data-mirror="s38"`：自动与片段同 in/out。

## 2. 界面草图

```
┌──────────────────────────────────────────────────────────────────────────┐
│ AICUT · glacier-mycut                          [撤销] [重做]  [导出 ▾]     │
├───────────────────────────────────────┬──────────────────────────────────┤
│                                       │  片段 s37   3:00.0 – 3:09.7       │
│            预 览 画 面                 │  来源 dji-195622  25.9–35.5s      │
│        （Remotion Player）             │  ─────────────────────────────── │
│                                       │  💡 建议                          │
│      ◀◀   ▶  ▶▶     3:03.7 / 5:20.6   │  · 3:24–3:31 只有走路、没人说话    │
│                                       │    → 2× 加速   [接受] [忽略]       │
├───────────────────────────────────────┴──────────────────────────────────┤
│ 标题  [GLACIER]     [CH I]         [CH II]              [CH III]         │
│ 贴纸                       [左勾拳][右勾拳]                                │
│ 主轨  ▇▇▇|▇▇▇▇▇|▇▇|▇▇▇▇▇▇▇▇|▇▇▇▇|▇▇▇▇▇▇|▇▇▇  ← 缩略图 + 语音条              │
│ 音效        ♪      ♪     ♪♪                  ♪                         │
│ 音乐  ～～～～～～～～～～～～～～～～～                                  │
│                 ▲ 播放头                                                 │
└──────────────────────────────────────────────────────────────────────────┘
快捷键：空格 播放  S 切开  ⌫ 删除并衔接  M 静音  ⌘Z 撤销  ←/→ 逐帧  J/K/L 倍速
```
- 主轨片段上画出"有人说话"的条，避免把台词剪断。
- 删除默认 ripple；按住 ⌥ 删除才留空档。

## 3. 架构

```
frontend (Next.js 14)                         api (FastAPI)
app/edit/[project]/page.tsx                   api/editor/routes.py
 ├ lib/film/parse.ts   film.html ⇄ Film        ├ GET  /api/editor/projects
 ├ lib/film/ops.ts     命令：Split/Delete/…     ├ GET  /api/editor/{p}/film      读 film.html
 ├ lib/film/attach.ts  ripple + 附着重排        ├ PUT  /api/editor/{p}/film      原子写（tmp+rename），留备份
 ├ remotion/FilmComp.tsx  Film → Remotion       ├ POST /api/editor/{p}/proxies   ffmpeg videotoolbox 960p, GOP 15
 ├ components/Timeline.tsx                      ├ GET  /api/editor/{p}/thumbs|waveform|speech
 └ components/Suggestions.tsx                   ├ POST /api/editor/{p}/log       操作日志（JSONL）
                                                └ GET  /api/editor/{p}/suggest   调 aicut-analyzer
```

### 数据模型（TypeScript）
```ts
type Clip = { id: string; kind: "video"|"audio"|"page"; src: string; in: number; out: number;
              at: number; speed: number; volume: number; muted: boolean;
              attach?: {to: string; offset: number}; mirror?: string; extra: Record<string,string> };
type Track = { attrs: Record<string,string>; clips: Clip[] };   // 一个 <section> = 一条轨
type Film  = { head: string; stage: {w:number; h:number}; tracks: Track[]; main: number };
```

### 命令模式（和 OpenFilm 学到的一样：每个操作可逆）
```ts
interface Op { apply(f: Film): Film; invert(before: Film): Op; describe(): LogEvent }
Split(clipId, t) · Delete(clipIds, ripple=true) · Trim(clipId, edge, t) · Mute(clipId)
Speed(clipId, x) · Move(clipId, at)
```
- 每个 Op 都是纯函数，便于单元测试（pytest 风格的 vitest 测试，覆盖 ripple + 附着的边界情况）。
- 撤销栈 = Op 列表；保存时写 film.html，并在 `.film/history/` 留一份。

## 4. 学习我的习惯（第二阶段的核心）

1. **记录**：每个 Op 应用时写一行日志：操作类型、片段时长、被删区间、该区间的特征
   （有无语音、画面运动/稳定度、Gemini 标签 talk/show/filler、是否和前面镜头相似）。
2. **规则**：先用可解释的规则，从日志里统计阈值，例如
   - 没有语音 + 只有走路 + 超过 8 秒 → 我 80% 会删或加速
   - 同一构图连续超过 10 秒 → 会裁到 3–4 秒
   - 摆拍聊天 → 删
3. **建议**：在时间线上标出来，接受 / 忽略都记日志 → 算出建议的**采纳率**，这就是简历上能写的评估指标。
4. 现有四轮数据（user-cut-1..3 + 我的修改）先回填成日志，作为冷启动。

## 5. 分期和验收

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| **M1 能剪** | 打开 film.html、代理文件、Remotion 预览、时间线、切/删/裁/静音、ripple + 附着、撤销、保存 | 打开 glacier-mycut，切点不闪；删一段后音效/贴纸/章节自动跟随；保存后 `openfilm look` 通过 |
| **M2 懂我** | 操作日志、语音条、建议面板、采纳率统计 | 在冰川片上给出建议，和我第 3–4 轮的真实修改对比，命中率可量化 |
| **M3 能导出** | Remotion 渲染 + 响度统一；一键生成片头卡点 / 章节 / 音效（调用现有脚本） | 导出和 OpenFilm render 逐帧对比无明显差异 |

## 6. 风险

- **4K HEVC 预览**：必须走代理文件（已有 glacier-vlog 的 640px 代理思路），否则卡顿和闪。
- **页面元素（标题、贴纸）在 Remotion 里渲染**：需要验证 iframe + `frame(t)` 在 Remotion 渲染时是确定性的；先做一个 GLACIER 标题的小样验证。
- **film.html 兼容**：只支持本项目用到的子集；遇到不认识的元素原样保留、只读显示。
- 仓库里有未提交的改动（core.py、gemini_provider.py、main.py、page.tsx、DropZone.tsx），剪辑器代码放新目录，开分支 `feature/editor` 开发，不碰这些文件。

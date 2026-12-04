# 多 AI 协作：分工与流程

负责人 2026-12-02 定：Claude 做总调度、项目规划、架构设计、监工与审核；GPT（Codex CLI）与 Gemini（Gemini CLI / Antigravity）干活。

## 现在在做什么
- 项目：《中環急件》Central Rush，夜景香港中环的网页开放世界小游戏，代码在 `central/`。总规划见 `central/docs/PLAN.md`，各轮记录见 `central/README.md`。
- 方向（2026-11-28 起）：不再全城铺开，先把一段**样板段**做到「下车走近也能看」、风格统一。样板段在上环德辅道中，禧利街到急庇利街一带（模拟坐标约 x −360…−240、y 380…440）。
- 已有：12 处真实照片店面（`client/src/render/street-photos.ts`，数据在 `client/public/city/street/`），Blender 建的车辆（`citymap/fetch/vehicle_*.py`），会走路的行人（`citymap/fetch/people_*.py`），真实店名数据与字库（`client/public/city/signs/`，R6）。
- 下一步的主线：样板段店面从「照片贴面」改为「建模 + 清晰文字」，照片只作验收对照；做法参考 `.claude/worktrees` 之外的分支 `r6-wp2`（门面套件，未合并）。

## 流程
1. 调度写任务单：`central/docs/tasks/T<编号>.md`，写明目标、只许改哪些文件、预算、对照照片、过关标准。
2. 工人在单独分支 `work/T<编号>-<工人>` 上做，做完提交并推送，不碰主线 `claude/serene-hamilton-eeo2i5`。
3. 调度验收：读改动、跑检查、渲染截图、与真实照片并排比；结论写回任务单的「验收记录」。
4. 不过关就打回并写明要改什么；同一任务打回三次仍不过，换工人或由调度接手，并告知负责人。
5. 过关的由调度合并、提交、推送。

## 每个任务都要过的检查
`pnpm lint`、`pnpm typecheck`、`pnpm exec vitest run central --maxWorkers 2`、`pnpm citymap --check`、`pnpm --filter @central/client build`、`node central/client/scripts/shoot.mjs`（冒烟，须以「全部通過」结束）。

## 预算（硬上限）
- 三角形：HIGH ≤ 75 万、LOW ≤ 30 万；draw call ≤ 150。
- 显存账本：手机 874×402 @2 ≤ 128 MB、2560×1440 ≤ 160 MB、LOW ≤ 64 MB（新贴图要 `registerTextureBytes`）。
- 入口 JS ≤ 400 KB gzip；首帧前不下载新东西；模型 / 贴图缺失时要能回退。

## 红线
见 `central/docs/PLAN.md` §1：敏感区保持素色、不放道具；不出现某游戏系列的名称与观感；楼宇名照旧过滤（六座地标真名与店铺招牌真名是负责人放开的例外）；素材只用 CC0 / CC BY / CC BY-SA，逐项记出处。

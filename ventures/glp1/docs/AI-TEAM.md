# 多 AI 协作：分工与流程（GLP-1 应用）

照搬自同一仓库 `central/` 项目的做法（那边的章程在分支 `claude/serene-hamilton-eeo2i5` 的 `central/docs/AI-TEAM.md`），按本项目改了红线和检查。工人每次开工先读这一页。

## 现在在做什么
- 项目：给美国成年 GLP-1 用药者用的记录应用，英文，先做小而安全的上架版。代码在 `ventures/glp1/app`，策略见 `ventures/glp1/docs/latecomer-strategy.md`。
- 主线分支：`claude/blissful-feynman-c3mt5f`。仓库是公开的。
- 应用不诊断，不给自己的医疗建议。上架版不联网（只有用户同意后才发使用计数）。

## 角色
| 角色 | 谁 | 做什么 | 不做什么 |
|---|---|---|---|
| 负责人 | 人 | 定方向、定红线、拍板例外、登录各家账号 | 不需要盯过程 |
| 云端调度 | Claude（云端会话） | 规划、需求、写任务卡、写交接指令、读结果、改红线文件 | 跑不了工人 |
| 本机调度 | Claude（负责人电脑上的会话） | 启动工人、独立验收、打回、合并、推送、汇报 | 不自己写功能代码 |
| 工人 A | GPT（`codex`） | 按任务卡做、自查、填交付说明、提交 | 不推送、不碰主线、不改白名单外的文件 |
| 工人 B | Gemini（`agy`） | 同上 | 同上 |

## 流程
1. 云端调度写任务卡 `ventures/glp1/docs/tasks/T<编号>.md`（模板见 `tasks/TEMPLATE.md`），提交到主线。
2. 本机调度为每个工人建独立的 git worktree 和分支 `work/T<编号>-<工人>`，从主线最新提交开出。
3. 工人在自己的分支上做，做完提交，**不推送**。
4. 本机调度独立验收，结论写进任务卡的「验收记录」。不采信工人的自述。
5. 不过关就打回，写明具体、可核对的修改要求。**每个工人最多三轮**，三轮不过就停，告诉负责人。
6. 过关的 squash 合并进主线，在合并后的代码上重跑全部检查，再推送。只推主线这一条分支，不强推，不开 PR。
7. 都不过关就什么都不合并，如实汇报。
8. 无论结果如何，把更新后的任务卡和证据提交上去。

试验期（头一两个任务）两个工人各做一遍，用来比较。之后一个做，另一个只挑错。

## 每个任务都要过的检查
都在 `ventures/glp1/app` 目录下跑：

1. `pnpm test`
2. `pnpm typecheck`
3. `pnpm build`
4. `pnpm build:launch`（结尾必须是 `check-launch: dist-launch ok (... no network calls, no source map)`）
5. 带计数地址再构建一次，结尾必须是 `one network call site`。Mac 上写 `VITE_COUNT_URL=/api/count pnpm build:launch`；PowerShell 写 `$env:VITE_COUNT_URL='/api/count'; pnpm build:launch; Remove-Item Env:VITE_COUNT_URL`。之后再跑一次第 4 条，让 `dist-launch` 回到不带计数的状态。
6. `pnpm review-packet --check`（两份送审文件都要是 up to date）
7. `node scripts/check-redlines.mjs <基准提交>`（见下面的红线）

开工前先在没改过的主线上把这七条跑一遍。有哪条在这台电脑上本来就不过，停下来报告，不要带着坏的基线开工。

## 红线
下面这些文件，任何任务卡都不许改，任务卡的白名单也不能把它们放进来。要改只能由云端调度改。`check-redlines.mjs` 会查，查到就打回。

- 药物数字和出处：`src/core/catalog.ts`、`src/core/labelFacts.ts`、`src/core/pk.ts`
- 用药指南原文和规则对照：`src/core/medGuide.ts`、`src/core/guideCoverage.ts`
- 危险症状规则、提示卡和冻结的测试句子：`src/core/triage.ts`、`src/core/alert.ts`、`src/core/triage.en.corpus.test.ts`、两个 `*.golden.hans.json`
- 上架版开关和不联网检查：`src/core/features.ts`、`.env.launch`、`scripts/check-launch.mjs`、`scripts/check-redlines.mjs`
- 手机提醒什么时候响、写什么：`src/core/reminders.ts` 和它的测试
- 使用计数发什么、什么时候发：`src/core/counts.ts`、`src/web/counting.ts`、`server/count.ts`
- 用户读到的每一句话：`src/web/i18n/`，以及隐私政策正文 `src/web/content/privacy.ts`
- 送审和法律文件：`docs/review/`、`docs/legal/`，以及本文件

另外：
- 不写任何医疗建议、剂量建议或诊断性的话。需要新的用户文字时，在交付说明里提出来，不要自己加。
- 不新增任何联网请求、统计、广告或第三方 SDK。不新增权限，任务卡点名的除外。
- 仓库是公开的：负责人的姓名、账号、公司、所在地、健康情况，凭据和令牌，本机路径，都不进仓库、不进提交信息、不进给其他工具的提示词。
- 不把任何条目的 `verified` 改成 `true`。不调用付费模型接口。
- 不绕过登录或权限确认；除任务卡点名的东西外，不擅自做系统级安装。
- 不编造结果：没跑的检查就说没跑，没法核实的事明说。

## 冲突时谁说了算
交接指令 > 任务卡 > 本章程。有矛盾时停下来写在交付说明里，不要自己挑一个。

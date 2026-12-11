# quizdeck · 可复制的出题 / 陪练引擎

一个**零依赖、纯本地**的命令行陪练：输入一份考点大纲（deck），就能按范围出题、批改、记错题本、按 SM-2 排复习，所有进度存在一个 JSON 状态文件里，换会话、换 agent 都不丢。

deck 是数据，引擎是通用的：出版资格考试、日语能力考、教资、软考、面试题库、内部培训——换一份 deck 就能用。仓库自带三个示例 deck（出版基础、出版实务、日语 N3），出版考试只是其中之一。

给任何能跑 shell 的 agent（Orca / DSH / Claude Code……）用，也可以人自己敲命令用。附 `SKILL.md` 协议，agent 装上就知道该怎么出题、怎么记录。

- **零第三方依赖**：只用 `node:` 内置模块，`node coach.mjs ...` 直接跑，不用 `npm install`。
- **纯本地**：不联网、不上传、无 UI、无多用户。
- **范围锁定**：题目考点必须落在 deck 的考点大纲里，范围外直接拒收。
- **双向可读**：`plan` / `stats` / `record` / `export` 全部输出 JSON，agent 好解析；错题本可导出 Anki CSV 与 Markdown。

## 目录

```text
quizdeck/
├── coach.mjs                     # CLI 本体（单文件，约 1180 行）
├── SKILL.md                      # 给 agent 的协议：范围锁定 / 双遍校验 / 逐项解析 / 无部分分
├── presets/
│   ├── publishing-basic.json     # 初级·出版专业基础知识（8 章 48 考点）
│   ├── publishing-practice.json  # 初级·出版专业实务（8 章 48 考点）
│   └── japanese-n3-vocab.json    # 日语 N3 词汇/语法示例（8 章 28 考点）
├── tests/                        # node --test，31 条用例
├── examples/round-1.json         # 一轮示例题，用来演示 record → stats → export
├── VERIFY.md                     # 验收记录：测试输出 + 假数据跑一轮的实际片段
└── README.md
```

## 安装成 agent skill

```bash
# 1) 取到目录（git clone 或直接复制 quizdeck/ 整个文件夹）
# 2) 把整个目录复制进 agent 的 skills 目录，注意 coach.mjs 和 presets/ 要一起复制
#    （SKILL.md 依赖同目录的 presets/，只复制 SKILL.md 跑不起来）

# Windows（Orca，本机实测路径）
xcopy /E /I quizdeck "%LOCALAPPDATA%\Programs\Orca\resources\skills\quizdeck"

# 其他 agent 的常用位置
#   ~/.claude/skills/quizdeck/        Claude Code
#   ~/.orca/skills/quizdeck/          部分 Orca 版本的用户级 skills 目录
```

复制完**重开一个会话**，新的 skill 才会被加载。agent 侧的使用协议全在 `SKILL.md` 里：每轮先 `plan`，出完题先双遍校验，答完 `record`，按需 `export` 留错题本。

## 快速开始：完整走一轮

```bash
cd quizdeck

# 1) 建状态：选考试、默认题量 10
node coach.mjs init --exam publishing-basic

# 2) 看这一轮该出几道题、聚焦哪些考点、哪些错题到期了（只读，不改状态）
node coach.mjs plan --state state/coach.json

# 3) 出题 → 学员作答 → 把结果写成一轮 JSON，再录进去
#    （examples/round-1.json 是现成的示例：4 道题，2 对 2 错）
node coach.mjs record --state state/coach.json --round examples/round-1.json

# 4) 看累计正确率与薄弱考点
node coach.mjs stats --state state/coach.json

# 5) 导出错题本（Anki CSV，三列 front/back/tags，Anki 直接导入）
node coach.mjs export --state state/coach.json --format anki --out state/wrongbook.csv

# 需要给人看/放进笔记的版本
node coach.mjs export --state state/coach.json --format markdown --out state/wrongbook.md
```

一轮之后 `plan` 会告诉你下一轮建议题量。规则很简单：**本轮 100% 正确，题量 +1；否则不变；下限 1，没有上限**。所以全对时是 10 → 11 → 12，答错一次就停在当前数字，不会往回掉。

## 命令参考

| 命令 | 作用 |
| --- | --- |
| `init --exam <类型> [--state <path>] [--baseline 10] [--strict true\|false] [--preset <file>] [--name <名称>] [--force]` | 建状态文件，写入考试元数据、考点大纲与题量基线 |
| `plan --state <path> [--limit 20]` | **只读**。输出：下一轮序号与建议题量（附理由）、聚焦考点、已覆盖/未覆盖考点、薄弱考点（按错题率）、到期要复习的错题 |
| `record --state <path> --round <json\|@file\|file> [--allow-unverified]` | 录入一轮：判分、更新考点覆盖、错题本与 SM-2 复习日期、轮次历史，并算出下一轮题量 |
| `stats --state <path>` | 正确率、轮次、按薄弱度排序的考点表、错题数、最近几轮 |
| `export --state <path> --format anki\|markdown [--out <file>] [--include-mastered] [--header]` | 导出错题本；不给 `--out` 就打到标准输出 |
| `config --state <path> [--strict true\|false] [--questions <n>] [--baseline <n>]` | 改设置（例如切换宽松模式），不重建状态 |
| `presets` | 列出内置考点大纲 |

`--state` 省略时默认 `state/coach.json`（相对当前目录）。建议 agent 始终传绝对路径，避免换目录后找不到状态。

退出码：`0` 成功，`1` 运行错误（状态文件坏了、找不到等），`2` 用法错误（参数不对、范围外考点、未验证题目）。

### `record` 的轮次 JSON

```json
{
  "round": 1,
  "startedAt": "2026-12-11T20:00:00+09:00",
  "note": "第一章专项",
  "questions": [
    {
      "id": "r1-q1",
      "type": "single",
      "stem": "出版工作的中心环节是（ ）。",
      "topic": "ch01-01",
      "options": [{ "key": "A", "text": "复制" }, { "key": "B", "text": "发行" }],
      "answer": ["B"],
      "userAnswer": ["B"],
      "explanation": "编辑工作处在出版工作的中心位置。",
      "verified": true
    }
  ]
}
```

- `topic` 写考点 **id**（如 `ch01-01`）或**考点名**（如 `出版的概念与构成要素`）都行；不在大纲里会被拒收。
- `answer` / `userAnswer` 接受 `["A","C"]`、`"AC"`、`"A,C"`、`"A、C"` 等写法，统一大写去重后比较。
- `options` 可省略；需要逐项解析时建议带上，导出 Anki 时会把选项拼进正面。
- `verified` 必须是 `true`（双遍校验）；确实要录未验证的题才加 `--allow-unverified`。
- `round` 可省略；写了就必须等于下一轮序号，防止同一轮记两次。

## 状态文件 schema

默认 `state/coach.json`，纯文本 JSON，可以直接看、直接改（改之前先 `plan` 确认只读没算错）。

```json
{
  "schema": "quizdeck/state",
  "version": 1,
  "createdAt": "2026-12-11T12:00:00.000Z",
  "updatedAt": "2026-12-11T12:30:00.000Z",
  "exam": {
    "id": "publishing-basic",
    "name": "出版专业资格考试·初级·出版专业基础知识",
    "subject": "出版专业基础知识（初级）",
    "presetSource": "presets/publishing-basic.json",
    "outlineLocked": true
  },
  "settings": {
    "baselineQuestions": 10,
    "currentQuestions": 10,
    "strictScoring": true
  },
  "outline": [
    { "id": "ch01-01", "name": "出版的概念与构成要素", "summary": "一句话说明", "chapter": "ch01", "chapterTitle": "出版概论" }
  ],
  "topics": {
    "ch01-01": { "attempts": 3, "correct": 2, "wrong": 1, "lastSeenAt": "2026-12-11" }
  },
  "rounds": [
    {
      "number": 1,
      "startedAt": "2026-12-11T20:00:00+09:00",
      "recordedAt": "2026-12-11T12:30:00.000Z",
      "note": "",
      "questionCount": 4,
      "correctCount": 2,
      "scoreSum": 2,
      "accuracy": 0.5,
      "strictScoring": true,
      "fullMarks": false,
      "questionCountBefore": 10,
      "nextQuestionCount": 10,
      "topics": ["ch01-01", "ch01-02"],
      "questions": []
    }
  ],
  "cards": {
    "q40d662a3": {
      "key": "q40d662a3",
      "questionId": "r1-q2",
      "topic": "ch01-02",
      "topicName": "出版物及其种类",
      "stem": "下列各项中，不属于出版物的是（ ）。",
      "type": "single",
      "options": [],
      "answer": ["B"],
      "explanation": "……",
      "wrongCount": 1,
      "correctCount": 0,
      "firstWrongAt": "2026-12-11",
      "lastSeenAt": "2026-12-11",
      "lastUserAnswer": ["A"],
      "sm2": { "ease": 2.18, "interval": 1, "repetitions": 0, "due": "2026-12-12", "lastReviewedAt": "2026-12-11", "quality": 2 },
      "masteredAt": null
    }
  }
}
```

字段说明：

| 字段 | 含义 |
| --- | --- |
| `exam.outlineLocked` | `true` 表示有大纲、范围锁死；自定义考试没给大纲时为 `false`，考点按录入自动扩张 |
| `settings.currentQuestions` | **下一轮**建议题量；`record` 每轮按“满分 +1，否则不变”更新 |
| `settings.strictScoring` | `true` 严格模式（多选全对才得分，与正式考试一致）；`false` 宽松模式给部分分 |
| `outline[]` | 考点大纲快照（init 时从 `presets/` 复制进来，之后与 preset 文件不再联动） |
| `topics{考点id}` | 考点覆盖统计，`plan` / `stats` 用它算错题率 |
| `rounds[]` | 轮次历史，含每道题的答案、对错、得分、解析 |
| `cards{key}` | 错题卡片；`key` 由**题干**哈希得到，题干不变化则跨轮复用同一张卡 |
| `cards.*.sm2` | SM-2 排期：`interval` 间隔天数、`repetitions` 连续答对次数、`ease` 难度系数、`due` 下次复习日 |
| `cards.*.masteredAt` | 连续答对 2 次即视为掌握，移出错题本（卡片保留，可 `--include-mastered` 导出） |

## 考点大纲

内置两份初级大纲（各 8 章、48 个考点），章节结构按公开考试大纲梳理，每个考点只有**考点名 + 一句自写说明**，不含教材原文：

```bash
node coach.mjs presets          # 看有哪些大纲、各多少考点
```

自定义考试：

```bash
# 有自己科目的大纲文件时（格式同 presets/*.json）
node coach.mjs init --exam custom --name "某考试·某科目" --preset path/to/my-outline.json

# 没有大纲也行：范围不锁定，record 时用到的考点会自动进大纲
node coach.mjs init --exam custom --name "临时测试"
```

大纲 JSON 格式：

```json
{
  "id": "my-exam",
  "name": "某考试·某科目",
  "subject": "某科目",
  "chapters": [
    {
      "id": "ch01",
      "title": "第一章标题",
      "topics": [{ "id": "ch01-01", "name": "考点名", "summary": "一句话说明" }]
    }
  ]
}
```

## 测试

```bash
node --test            # 普通机器：31 条用例，全绿
```

如果跑在无法创建管道或受限的沙箱里（Windows 沙箱、部分 CI 容器），Node 的测试运行器给每个测试文件开管道子进程会报 `EPERM`，此时就地跑：

```bash
node --test --test-isolation=none
```

测试覆盖的正是验收点：题量 10→11 且不下降、下限 1、错题本与 SM-2 到期日、连对两次移出错题本、两种导出格式、范围校验、双遍校验、宽松模式部分分。

## 设计边界（本版故意不做的事）

- 只梳理了出版专业资格**初级**两科的大纲；中级/其他考试可以用 `custom` 自己带大纲。
- SM-2 是标准实现，没有做每日配额、优先级混排等复习调度策略。
- 状态是单文件，没有并发锁；同一状态文件不要同时开两个 agent 写。
- 更新 `presets/*.json` 不会回灌已建好的状态（`outline` 是 init 时的快照）；要换大纲就重建状态或手动改 `outline`。
- 没有 UI、没有账号、没有云端同步——要同步就自己同步这个 JSON 文件。

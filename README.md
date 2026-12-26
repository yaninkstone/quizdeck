# quizdeck · 通用出题/陪练引擎

[![Tests](https://github.com/yaninkstone/quizdeck/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/yaninkstone/quizdeck/actions/workflows/tests.yml)

给一份 **deck**（题卡：主题 + 章节/考点 + 难度 + 题型），它帮你按计划出题、校验、批改、记错题本、排复习。
零依赖、纯本地、不联网、无 UI，所有进度存在一个 JSON 状态文件里，换会话、换 agent 都不丢。

出版资格考试只是内置四个示例 deck 之一（出版初级两科、日语 N3、教资综合素质）；换学科只需要换 deck，**引擎本身不含任何学科内容**。

- **零第三方依赖**：只用 `node:` 内置模块，`node quiz.mjs ...` 直接跑，不用 `npm install`。
- **范围锁定**：题目考点必须落在 deck 的 section/point 里，范围外直接拒收（`check` 逐条报错）。
- **出题前自查**：`check` 校验答案是否明确、`verified` 是否为 true、题干是否重复。
- **可追踪**：题量单向递增、错题本、SM-2 复习日期、按考点与章节的薄弱度统计。
- **可导出**：错题本可导出 Anki CSV（front/back/tags）与 Markdown（按 section/point 分组）。
- **可渲染**：`render` 把一轮题渲染成学生卷（`paper`）或批改报告（`report`），支持 Markdown 与 `--plain` 纯文本。

## 目录

```text
quizdeck/
├── quiz.mjs                        # CLI 本体（单文件，零依赖）
├── SKILL.md                        # 给 agent 的协议：deck 出题 / 双遍校验 / 逐项解析 / 无部分分
├── decks/
│   ├── publishing-basic.json       # 出版初级·基础知识（8 章 48 考点）
│   ├── publishing-practice.json    # 出版初级·实务（8 章 48 考点）
│   ├── japanese-n3-vocab.json      # 日语 N3 结构示例（未校验考纲）——演示跨学科
│   └── jiazi-zonghe.json           # 教资·综合素质（5 章 48 考点，全单选）
├── tests/                          # node --test，49 条用例
├── examples/
│   ├── round-1.json                # 出版 deck 的一轮示例（4 题，2 对 2 错）
│   ├── round-japanese.json         # 日语 deck 的一轮示例（3 题，2 对 1 错）
│   └── round-jiazi.json            # 教资·综合素质 deck 的一轮示例（3 题，2 对 1 错）
├── VERIFY.md                       # 验收记录：测试输出 + 假数据跑一轮的实际片段
└── README.md
```

## 安装成 agent skill

```bash
# 1) 取到目录（git clone 或直接复制 quizdeck/ 整个文件夹）
# 2) 把整个目录复制进 agent 的 skills 目录，quiz.mjs 和 decks/ 要一起复制
#    （SKILL.md 依赖同目录的 decks/，只复制 SKILL.md 跑不起来）

# Windows（Orca，本机实测路径）
xcopy /E /I quizdeck "%LOCALAPPDATA%\Programs\Orca\resources\skills\quizdeck"

# 其他 agent 的常用位置
#   ~/.claude/skills/quizdeck/      Claude Code
#   ~/.orca/skills/quizdeck/        部分 Orca 版本的用户级 skills 目录
```

复制完**重开一个会话**，新的 skill 才会被加载。agent 侧的使用协议全在 `SKILL.md`：每轮先 `plan`，出完题先 `check`，答完 `record`，按需 `export` / `render`。

### 通过 Claude Code plugin marketplace 安装

Claude Code 也可以直接把这个仓库当作 plugin marketplace 安装，插件会把根目录的 `SKILL.md` 暴露为名为 `quizdeck` 的单个 skill：

```bash
claude plugin marketplace add yaninkstone/quizdeck
claude plugin install quizdeck@quizdeck
```

或在 Claude Code 会话里一步完成：

```
/plugin install quizdeck --marketplace yaninkstone/quizdeck
```

## 快速开始：完整走一轮

```bash
cd quizdeck

# 1) 建状态：选 deck（内置 id 或 deck 文件路径），默认题量 10
node quiz.mjs init --deck publishing-basic

# 2) 看这一轮：题量、题型配比、该覆盖哪些 point、哪些错题到期（只读）
node quiz.mjs plan --state state/quiz.json

# 3) 出题 → 先校验这一轮（examples/round-1.json 是现成示例）
node quiz.mjs check --state state/quiz.json --round examples/round-1.json

# 4) 用户答完，把结果录进去
node quiz.mjs record --state state/quiz.json --round examples/round-1.json

# 5) 看累计正确率、薄弱考点、错题数
node quiz.mjs stats --state state/quiz.json

# 6) 导出错题本（Anki CSV 三列 front/back/tags，Anki 直接导入）
node quiz.mjs export --state state/quiz.json --format anki --out state/wrongbook.csv

# 需要贴笔记/发给人看的版本
node quiz.mjs export --state state/quiz.json --format markdown --out state/wrongbook.md

# 7) 把这一轮渲染成学生卷（paper）或批改报告（report）；--plain 输出纯文本
node quiz.mjs render --state state/quiz.json --round examples/round-1.json --format paper --out state/paper.md
node quiz.mjs render --state state/quiz.json --round examples/round-1.json --format report --out state/report.md
node quiz.mjs render --state state/quiz.json --round examples/round-1.json --format report --plain

# 换个学科：日语 deck（check → record 用 examples/round-japanese.json）
node quiz.mjs init --deck japanese-n3-vocab --state state/quiz-n3.json

# 内置教资·综合素质 deck（check → record → render 用 examples/round-jiazi.json）
node quiz.mjs init --deck jiazi-zonghe --state state/quiz-jiazi.json
```

一轮之后 `plan` 会告诉你下一轮建议题量。规则：**本轮 100% 正确，题量 +1；否则不变；下限 1，没有上限**。所以全对时是 10 → 11 → 12，答错一次就停在当前数字，不会往回掉。

## 命令参考

| 命令 | 作用 |
| --- | --- |
| `init --deck <deck.json\|id> [--state <path>] [--baseline 10] [--strict true\|false] [--force]` | 建状态文件：写入 deck 快照、题量基线、题型与严格模式 |
| `plan --state <path> [--limit 20]` | **只读**。输出下一轮：题量（附理由）、题型配比、聚焦 point（到期错题 > 薄弱点 > 未覆盖）、章节覆盖、薄弱点、到期复习 |
| `check --state <path> --round <json\|@file\|file>` | 校验一轮题目：point 必须在 deck 里、答案明确、`verified: true`、题干不重复；有问题逐条列出并 exit 2 |
| `record --state <path> --round <json>` | 录入一轮：先跑与 `check` 相同的校验，通过后判分、更新覆盖/错题本/SM-2/轮次历史、算下一轮题量 |
| `stats --state <path>` | 正确率、轮次、按薄弱度排序的 point 与 section、错题数、最近几轮 |
| `export --state <path> --format anki\|markdown [--out <file>] [--include-mastered] [--header]` | 导出错题本；不给 `--out` 就打到标准输出 |
| `render --state <path> --round <json\|@file\|file> [--format paper\|report] [--plain] [--out <file>] [--round-number N]` | 把一轮题渲染成学生卷 `paper` 或批改报告 `report`；不给 `--format` 默认 `paper`，`--plain` 输出纯文本，`--out` 写文件并打印 JSON 摘要 |
| `config --state <path> [--strict true\|false] [--questions <n>] [--baseline <n>] [--types single,multiple]` | 改设置（宽松模式、题量、题型），不重建状态 |
| `decks [--dir <目录>]` | 列出内置 deck 的 section/point 数与题型 |

`--state` 省略时默认 `state/quiz.json`（相对当前目录）；agent 建议始终传绝对路径。
`--deck` 可以写 `decks/` 里的 id（如 `publishing-basic`、`jiazi-zonghe`），也可以直接给任意路径的 deck 文件。

`render` 的默认轮次编号：`paper` 取 `rounds.length + 1`（下一轮），`report` 取 `rounds.length`（刚录入的这轮）；可用 `--round-number N` 覆盖。`--round` 支持文件路径、`@文件` 或直接内联 JSON。学生卷含多选题时会自动加「多选字母连写」说明；批改报告按状态的严格/宽松模式判分，并列出逐题结果、薄弱点与下一轮建议。`--out` 省略时把渲染文本打到标准输出。

退出码：`0` 成功；`1` 运行错误（文件坏了/找不到）；`2` 用法错误或校验不通过。

### `record` / `check` 的轮次 JSON

```json
{
  "startedAt": "2026-12-11T20:00:00+09:00",
  "note": "第一章专项",
  "questions": [
    {
      "id": "r1-q1",
      "type": "single",
      "stem": "出版工作的中心环节是（ ）。",
      "point": "ch01-01",
      "options": [{ "key": "A", "text": "复制" }, { "key": "B", "text": "编辑" }],
      "answer": ["B"],
      "userAnswer": ["B"],
      "explanation": "编辑工作处在出版工作的中心位置；复制与发行以编辑成果为基础。",
      "verified": true
    }
  ]
}
```

- `point` 写考点 id（`ch01-01`）或考点名（`出版的概念与构成要素`）都行；不在 deck 里会被拒收。
- `answer` / `userAnswer` 接受 `["A","C"]`、`"AC"`、`"A,C"`、`"A、C"`，统一大写去重后比较。
- `options` 可省略；带上后导出 Anki 时会把选项拼进正面，`check` 也会校验答案是否在选项里。
- `verified` 必须是 `true`（双遍校验），没验证的题不出、也录不进去。
- `round` 字段可省略；写了就必须等于下一轮序号，防止同一轮记两次。
- 同一轮里题干不能重复（题干哈希是错题卡的 key，重复会撞卡）。

## deck 格式：给任意主题建题卡

deck 就是一个 JSON：主题信息 + 若干 section（章节/类别），每个 section 下若干 point（考点）。
内置的四份 deck（出版两科、日语 N3、教资·综合素质）都是这个格式，可以直接照着改。

```json
{
  "id": "my-deck",
  "title": "某考试·某科目",
  "subject": "某科目（可选，展示用）",
  "level": "初级 / N3 / 入门（可选，出题难度的参考）",
  "description": "这份 deck 覆盖什么、不覆盖什么（可选）",
  "questionTypes": ["single", "multiple"],
  "sections": [
    {
      "id": "ch01",
      "title": "第一章 标题",
      "points": [
        { "id": "ch01-01", "name": "考点名", "summary": "一句话说明这个考点要考什么" }
      ]
    }
  ]
}
```

- `id` 可省略（默认取文件名/`deck`）；section 和 point 的 `id` 省略时会自动生成 `s01`、`s01-p01` 这类稳定 id。
- `questionTypes` 可省略，默认 `["single","multiple"]`；`plan` 的题型配比按它来（单选权重 3、多选 2、其他 1，按比例分配到本轮题量）。
- 建 deck 的原则：**只写考点名与一句话说明，不抄教材/题库原文**；考点粒度以「一道题能只考它」为准。
- 建好后：`node quiz.mjs decks --dir <你的目录>` 检查能否加载，再 `init --deck <路径>`。

## 状态文件 schema

默认 `state/quiz.json`，纯文本 JSON，可以直接看、直接改（改之前先 `plan` 确认）。

```json
{
  "schema": "quizdeck/state",
  "version": 1,
  "createdAt": "2026-12-11T12:00:00.000Z",
  "updatedAt": "2026-12-11T12:30:00.000Z",
  "deck": {
    "id": "publishing-basic",
    "title": "出版专业资格考试·初级·出版专业基础知识",
    "subject": "出版专业基础知识（初级）",
    "level": "初级",
    "source": "decks/publishing-basic.json",
    "questionTypes": ["single", "multiple"],
    "sections": [
      { "id": "ch01", "title": "出版概论", "points": [{ "id": "ch01-01", "name": "出版的概念与构成要素", "summary": "一句话说明" }] }
    ]
  },
  "settings": {
    "baselineQuestions": 10,
    "currentQuestions": 10,
    "strictScoring": true,
    "questionTypes": ["single", "multiple"]
  },
  "points": {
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
      "sections": ["ch01", "ch02"],
      "points": ["ch01-01", "ch01-02"],
      "types": [{ "type": "single", "count": 3 }, { "type": "multiple", "count": 1 }],
      "questions": []
    }
  ],
  "cards": {
    "q40d662a3": {
      "key": "q40d662a3",
      "questionId": "r1-q2",
      "point": "ch01-02",
      "pointName": "出版物及其种类",
      "section": "ch01",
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

| 字段 | 含义 |
| --- | --- |
| `deck.sections` | init 时从 deck 复制的**快照**；之后改 deck 文件不会回灌旧状态 |
| `settings.currentQuestions` | **下一轮**建议题量；`record` 每轮按「满分 +1，否则不变」更新 |
| `settings.strictScoring` | `true` 严格模式（多选全对才得分，与正式考试一致）；`false` 宽松模式给部分分 |
| `settings.questionTypes` | 题型配比用的题型列表，来自 deck，可 `config --types` 改 |
| `points{考点id}` | 考点覆盖统计，`plan`/`stats` 用它算错题率 |
| `rounds[]` | 轮次历史（含每题答案、对错、得分、解析、题型分布） |
| `cards{key}` | 错题卡片；`key` 由**题干**哈希得到，题干不变则跨轮复用同一张卡 |
| `cards.*.sm2` | SM-2 排期：`interval` 间隔天数、`repetitions` 连续答对次数、`ease` 难度系数、`due` 下次复习日 |
| `cards.*.masteredAt` | 连续答对 2 次即视为掌握，移出错题本（卡片保留，`--include-mastered` 可导出） |

## 测试

```bash
node --test            # 普通机器：49 条用例，全绿
```

如果跑在无法创建管道或受限的沙箱里（Windows 沙箱、部分 CI 容器），Node 测试运行器给每个测试文件开管道子进程会报 `EPERM`，此时就地跑：

```bash
node --test --test-isolation=none
```

测试覆盖的正是验收点：题量 10→11 且不下降、下限 1；`check` 拒收越界/未验证/答案与选项不符/题干重复；错题本与 SM-2 到期日、连对两次移出错题本；两种导出格式；宽松模式部分分；`render` 的 paper/report、`--plain`、多选说明、宽松模式、`--out` 与 `--round-number`；日语 deck、教资·综合素质 deck 与出版 deck 共用同一套规则。

## 设计边界（本版故意不做的事）

- deck 里的题目质量由出题人/agent 负责；引擎只校验结构（point 归属、答案明确、verified），不判断题目本身对不对。
- SM-2 是标准实现，没有每日配额、优先级混排等复习调度策略。
- 状态是单文件，没有并发锁；同一状态文件不要同时开两个 agent 写。
- 更新 deck 不会回灌已建好的状态（`deck.sections` 是 init 时的快照）；换 deck 就重建状态，或手动改状态里的 `deck.sections`。
- 没有 UI、没有账号、没有云端同步——要同步就自己同步这个 JSON 文件。

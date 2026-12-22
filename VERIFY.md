# 验收记录

> 说明：本文件记录的是 quizdeck MVP 基线（当时 3 份内置 deck / 41 条测试）。后续新增了内置 deck `jiazi-zonghe`、`render` 子命令与对应测试；当前命令、deck 列表与测试总数（49）以 README.md / SKILL.md 为准。

本文件是 quizdeck MVP 的验收证据：文件清单、测试输出、以及用假数据完整跑一轮的真实输出片段。
环境：Windows + Node v26.13.1；演示用的状态文件写在系统临时目录，不提交进仓库。

## 1. 文件清单

| 文件 | 行数 | 内容 |
| --- | --- | --- |
| `quiz.mjs` | 1401 | 引擎本体：init / plan / check / record / stats / export / config / decks |
| `SKILL.md` | 132 | 学科无关的 agent 协议（deck 出题、双遍校验、逐项解析、无部分分、SM-2） |
| `decks/publishing-basic.json` | 301 | 出版初级·基础知识，8 section / 48 point |
| `decks/publishing-practice.json` | 301 | 出版初级·实务，8 section / 48 point |
| `decks/japanese-n3-vocab.json` | 82 | 日语 N3 词汇与语法，6 section / 36 point（换学科示例） |
| `examples/round-1.json` | 137 | 出版 deck 的一轮示例（4 题，2 对 2 错） |
| `examples/round-japanese.json` | 54 | 日语 deck 的一轮示例（3 题，2 对 1 错） |
| `tests/helpers.mjs` | 146 | 测试公共工具（子进程调用、临时目录、CSV 解析） |
| `tests/cli.test.mjs` | 149 | init / plan 只读 / decks / stats / 用法错误 |
| `tests/check.test.mjs` | 111 | check 的通过、各类拒收、record 拒绝时不写状态 |
| `tests/question-count.test.mjs` | 69 | 10→11→12、不下降、下限 1、重复轮次拒绝 |
| `tests/record.test.mjs` | 179 | 错题本、SM-2、聚焦顺序、宽松模式、point/section 统计 |
| `tests/export.test.mjs` | 146 | Anki CSV 三列与转义、Markdown 分组、空错题本、已掌握过滤 |
| `.gitignore` | 3 | 本地 `state/`、`export/` 不进仓库 |

## 2. `node --test`

```text
✔ check：合格的一轮 ok 为 true，且不改状态文件
✔ check：越界考点被拒收（POINT_OUT_OF_DECK，exit 2）
✔ check：未通过双遍校验被拒收（UNVERIFIED）
✔ check：缺答案、答案不在选项里都被逐条列出
✔ check：同一轮题干重复被拒收（会撞同一张错题卡）
✔ check：round 序号与状态不一致被拒收
✔ check：空的 questions 被拒收
✔ check：题型不在 deck 列表里只警告，不阻断
✔ record：校验不通过时打印 problems 并 exit 2，状态不变
✔ check：考点也可以写考点名，解析成 id
✔ init：默认基线 10 道，deck 内容快照进状态
✔ init：换 deck（日语）与 --baseline / --strict
✔ init：--deck 可以直接给 deck 文件路径（自建 deck 也能用）
✔ init：未知 deck 报错；已有状态要 --force
✔ decks：列出三份内置 deck 与考点数
✔ plan：只读，不改状态文件
✔ plan：题型配比按 deck 题型给（出版 6 单选 + 4 多选；日语全单选）
✔ plan：建议题量来自基线，并带理由
✔ stats：空状态也能出统计
✔ 用法错误：未知子命令退出码 2，--help / --version 退出码 0
✔ 状态文件不存在时提示先 init
✔ anki 导出：front/back/tags 三列，含逗号与引号时正确转义
✔ anki 导出：--header 才带表头，默认不带（Anki 直接导入）
✔ markdown 导出：按 section / point 分组，含答案、解析与复习日期
✔ 不写 --out 时导出到标准输出
✔ 错题本为空时：anki 文件为空，markdown 写明为空
✔ 已掌握的错题默认不导出，--include-mastered 才导出
✔ 日语 deck 的错题也能导出，tags 带自己的 deck id
✔ export 缺少 --format 是用法错误
✔ 满分：10 → 11 → 12
✔ 未满分：题量不变，不下降
✔ 下限 1：题量到 1 后不降，答对才升到 2
✔ 轮次序号不一致时拒绝（防止同一轮记两次）
✔ 日语 deck 也遵守同一套题量规则
✔ 答错建卡，SM-2 次日复习；连对两次后掌握并移出错题本
✔ 已掌握的题再答错，重新回到错题本
✔ plan：到期错题优先级最高，进入 focus 与 dueReviews
✔ plan：weak 点在未覆盖点之前（priority 2 排在 3 前面）
✔ 多选：严格模式漏选不得分，宽松模式给部分分
✔ 考点与 section 统计：累加并按薄弱度排序
✔ record：一轮结果写进 round 历史，含题型与考点标签
ℹ tests 41
ℹ pass 41
ℹ fail 0
```

> 本机是受限 Windows 沙箱，Node 测试运行器给每个测试文件开**管道子进程**会 `EPERM`，所以上面是用
> `node --test --test-isolation=none` 在单进程里跑的；普通机器直接 `node --test` 即可，测试代码不依赖这个开关。

## 3. 假数据完整跑一轮

在 `projects/quizdeck` 下执行（`$STATE` 为临时状态文件）：

```bash
node quiz.mjs init   --deck publishing-basic --state $STATE
node quiz.mjs plan   --state $STATE
node quiz.mjs check  --state $STATE --round examples/round-1.json
node quiz.mjs record --state $STATE --round examples/round-1.json
node quiz.mjs plan   --state $STATE
node quiz.mjs stats  --state $STATE
node quiz.mjs export --state $STATE --format anki --out wrongbook.csv
```

### 3.1 `init`

```json
{
  "created": true,
  "deck": {
    "id": "publishing-basic",
    "title": "出版专业资格考试·初级·出版专业基础知识",
    "subject": "出版专业基础知识（初级）",
    "level": "初级",
    "source": "decks/publishing-basic.json",
    "questionTypes": ["single", "multiple"]
  },
  "baselineQuestions": 10,
  "currentQuestions": 10,
  "strictScoring": true,
  "sections": 8,
  "points": 48
}
```

### 3.2 `plan`（首轮，节选）

```json
{
  "roundNumber": 1,
  "questionCount": 10,
  "questionCountReason": "还没有轮次记录，先用基线 10 道",
  "scoring": { "strict": true, "partialCredit": false },
  "coverage": { "sectionCount": 8, "pointCount": 48, "coveredCount": 0 },
  "focus": [
    { "point": "ch01-01", "name": "出版的概念与构成要素", "section": "ch01", "sectionTitle": "出版概论", "why": "尚未覆盖", "priority": 3 },
    { "point": "ch01-02", "name": "出版物及其种类", "section": "ch01", "sectionTitle": "出版概论", "why": "尚未覆盖", "priority": 3 }
  ],
  "typeMix": [{ "type": "single", "count": 6 }, { "type": "multiple", "count": 4 }],
  "weakPoints": [],
  "dueReviews": []
}
```

### 3.3 `check`（示例轮次通过）

```json
{
  "schema": "quizdeck/check",
  "ok": true,
  "roundNumber": 1,
  "questionCount": 4,
  "points": ["ch01-01", "ch01-02", "ch02-01", "ch04-01"],
  "types": [{ "type": "single", "count": 3 }, { "type": "multiple", "count": 1 }],
  "problems": [],
  "warnings": []
}
```

被拒收时的样子（越界 + 未验证，exit 2）：

```json
{
  "ok": false,
  "problems": [
    { "index": 1, "code": "POINT_OUT_OF_DECK", "message": "第 1 题的考点「ch99-99」不在 deck「出版专业资格考试·初级·出版专业基础知识」里（范围锁定，范围外拒收）" },
    { "index": 1, "code": "UNVERIFIED", "message": "第 1 题未通过双遍校验：verified 必须是 true（出题后先独立验算/查规章，未验证的题不出）" }
  ]
}
```

### 3.4 `record`

```json
{
  "recorded": true,
  "round": 1,
  "questionCount": 4,
  "correctCount": 2,
  "scoreSum": 2,
  "accuracy": 0.5,
  "strictScoring": true,
  "fullMarks": false,
  "types": [{ "type": "single", "count": 3 }, { "type": "multiple", "count": 1 }],
  "questionCountChange": { "previous": 10, "next": 10, "reason": "本轮未满分，题量不变（单向递增，不下降）" },
  "wrongBook": { "created": ["q40d662a3", "q3d7cd24d"], "updated": [], "mastered": [], "openCount": 2 },
  "dueReviewsNow": []
}
```

### 3.5 `plan`（第二轮回读，节选）

```json
{
  "roundNumber": 2,
  "questionCount": 10,
  "questionCountReason": "上一轮 2/4 未满分，题量维持 10（不下降）",
  "coverage": { "sectionCount": 8, "pointCount": 48, "coveredCount": 4 },
  "focus": [
    { "point": "ch01-02", "name": "出版物及其种类", "why": "错题率 100%（1/1）", "priority": 2 },
    { "point": "ch02-01", "name": "出版物市场的构成与特点", "why": "错题率 100%（1/1）", "priority": 2 }
  ],
  "weakPoints": [
    { "point": "ch01-02", "name": "出版物及其种类", "attempts": 1, "correct": 0, "wrong": 1, "errorRate": 1, "accuracy": 0 },
    { "point": "ch02-01", "name": "出版物市场的构成与特点", "attempts": 1, "correct": 0, "wrong": 1, "errorRate": 1, "accuracy": 0 }
  ]
}
```

### 3.6 `stats`（摘要）

```json
{
  "rounds": 1,
  "questions": 4,
  "correct": 2,
  "accuracy": 0.5,
  "scoreRate": 0.5,
  "wrongBook": { "total": 2, "open": 2, "mastered": 0, "due": 0 },
  "points": [
    { "point": "ch01-02", "name": "出版物及其种类", "section": "ch01", "attempts": 1, "wrong": 1, "errorRate": 1 },
    { "point": "ch02-01", "name": "出版物市场的构成与特点", "section": "ch02", "attempts": 1, "wrong": 1, "errorRate": 1 }
  ],
  "sections": [
    { "section": "ch02", "title": "出版物市场", "points": 6, "attempts": 1, "correct": 0, "wrong": 1, "errorRate": 1 },
    { "section": "ch01", "title": "出版概论", "points": 6, "attempts": 2, "correct": 1, "wrong": 1, "errorRate": 0.5 }
  ]
}
```

### 3.7 `export --format anki`

```json
{ "exported": true, "format": "anki", "cards": 2, "bytes": 722, "includeMastered": false }
```

`wrongbook.csv` 实际内容（逗号分隔三列 `front,back,tags`；`<br>` 是给 Anki 渲染的换行）：

```text
下列各项中，不属于出版物的是（ ）。<br><br>A. 图书<br>B. 电影<br>C. 期刊<br>D. 电子出版物,正确答案：B<br>你的答案：A<br><br>解析：出版物经编辑加工并复制发行；电影属于影视作品，不是出版物。<br><br>复习日期：2026-12-12（错 1 次）,quizdeck publishing-basic point::ch01-02
出版物市场的构成要素包括（ ）。<br><br>A. 读者<br>B. 购买力<br>C. 购买动机<br>D. 印刷设备,正确答案：ABC<br>你的答案：AB<br><br>解析：出版物市场由读者、购买力和购买动机等要素构成；印刷设备属于生产资料。<br><br>复习日期：2026-12-12（错 1 次）,quizdeck publishing-basic point::ch02-01
```

### 3.8 `export --format markdown`（节选）

```markdown
# 错题本 · 出版专业资格考试·初级·出版专业基础知识

- deck：`publishing-basic`
- 科目/主题：出版专业基础知识（初级）
- 导出时间：2026-12-11T14:08:33.329Z
- 导出条目：2 道（只含未掌握）

## 出版概论

### 出版物及其种类（1 道）

#### 1. `q40d662a3`

**题干**：下列各项中，不属于出版物的是（ ）。

- A. 图书
- B. 电影
- C. 期刊
- D. 电子出版物

**正确答案**：B ｜ **你的答案**：A

**解析**：出版物经编辑加工并复制发行；电影属于影视作品，不是出版物。

**复习**：应复习日 2026-12-12（错 1 次，已连续答对 0 次）
```

## 4. 题量 10→11（满分轮）

接着上一份状态录第二轮：10 道题全对。

```json
{
  "round": 2,
  "questionCount": 10,
  "correctCount": 10,
  "fullMarks": true,
  "questionCountChange": { "previous": 10, "next": 11, "reason": "本轮满分，题量 +1" }
}
```

之后 `plan`：

```json
{
  "roundNumber": 3,
  "questionCount": 11,
  "questionCountReason": "上一轮 10/10 全对，题量 10→11",
  "typeMix": [{ "type": "single", "count": 7 }, { "type": "multiple", "count": 4 }]
}
```

`stats` 累计：`{ "rounds": 2, "questions": 14, "correct": 12, "accuracy": 0.86, "questionCount": 11 }`。

## 5. 换学科：日语 N3 deck 跑同一套流程

```json
{ "created": true, "deck": { "id": "japanese-n3-vocab" }, "sections": 6, "points": 36 }
```

`examples/round-japanese.json` → `check`：

```json
{ "ok": true, "questionCount": 3, "types": [{ "type": "single", "count": 3 }], "problems": [], "warnings": [] }
```

`record`：`{ "recorded": true, "correctCount": 2, "wrongBook": { "created": ["q…"], "openCount": 1 } }`，
`plan` 的题型配比变成 `[{ "type": "single", "count": 10 }]`（这份 deck 只有单选）。

## 6. 状态文件里的错题卡（SM-2）

```json
{
  "key": "q40d662a3",
  "point": "ch01-02",
  "pointName": "出版物及其种类",
  "section": "ch01",
  "stem": "下列各项中，不属于出版物的是（ ）。",
  "answer": ["B"],
  "wrongCount": 1,
  "correctCount": 0,
  "lastUserAnswer": ["A"],
  "sm2": { "ease": 2.18, "interval": 1, "repetitions": 0, "due": "2026-12-12", "lastReviewedAt": "2026-12-11", "quality": 2 },
  "masteredAt": null
}
```

答错一次 → 次日复习（`interval: 1`）；之后每答对一次间隔 1 → 6 → 上次间隔 × 难度系数，
连续答对 2 次即 `masteredAt` 标记掌握、移出错题本。

## 7. 环境注记

- 本机沙箱对 `projects/` 子目录没有写权限，所以演示状态写在系统临时目录（`--state` 用绝对路径）；
  普通机器上按 README 的默认 `state/quiz.json` 即可。
- 本机沙箱不允许子进程用管道 stdio，`node --test` 需加 `--test-isolation=none`（见第 2 节说明）。
- 提交都在 `quizdeck-mvp` 分支本地完成，未 push。

# 验收记录

本文件是 quizdeck MVP 的验收证据：文件清单、测试输出、以及用假数据完整跑一轮的真实输出片段。
环境：Windows + Node v26.13.1；演示用的状态文件写在系统临时目录，不提交进仓库。

## 1. 文件清单

| 文件 | 行数 | 内容 |
| --- | --- | --- |
| `coach.mjs` | 1176 | CLI 本体：init / plan / record / stats / export / config / presets |
| `SKILL.md` | 120 | 给 agent 的协议（范围锁定、双遍校验、逐项解析、无部分分、流程） |
| `README.md` | 216 | 安装、用法、状态 schema、考点大纲、测试、设计边界 |
| `presets/publishing-basic.json` | 105 | 初级·出版专业基础知识，8 章 48 考点 |
| `presets/publishing-practice.json` | 105 | 初级·出版专业实务，8 章 48 考点 |
| `examples/round-1.json` | 70 | 一轮示例题（4 道，2 对 2 错） |
| `tests/helpers.mjs` | 146 | 测试公共工具（子进程调用、临时目录、CSV 解析） |
| `tests/cli.test.mjs` | 104 | init / plan 只读 / stats / presets / 用法错误 |
| `tests/question-count.test.mjs` | 59 | 题量 10→11→12、不下降、下限 1、重复轮次拒绝 |
| `tests/record.test.mjs` | 205 | 错题本、SM-2 到期日、范围校验、双遍校验、宽松模式、考点统计 |
| `tests/export.test.mjs` | 125 | Anki CSV（三列/转义/表头）、Markdown 分组、空错题本、已掌握过滤 |
| `.gitignore` | 3 | 本地 `state/`、`export/` 不进仓库 |

## 2. `node --test`

```text
✔ init：默认基线 10 道，写入 48 个考点
✔ init：--baseline 3 与 --strict false 生效
✔ init：已有状态文件时拒绝，--force 才覆盖
✔ init：未知考试类型是用法错误（退出码 2）
✔ plan：只读，不改状态文件
✔ plan：没有记录时，建议题量来自基线
✔ stats：空状态也能出统计
✔ presets：列出两份内置大纲
✔ 用法错误：未知子命令退出码 2，--help 退出码 0
✔ 状态文件不存在时提示先 init
✔ anki 导出：front/back/tags 三列，含逗号与引号时正确转义
✔ anki 导出：--header 才带表头，默认不带（Anki 直接导入）
✔ markdown 导出：按考点分组，含答案、解析与复习日期
✔ 不写 --out 时导出到标准输出
✔ 错题本为空时：anki 文件为空，markdown 写明为空
✔ 已掌握的错题默认不导出，--include-mastered 才导出
✔ export 缺少 --format 是用法错误
✔ 满分：10 → 11 → 12
✔ 未满分：题量不变，不下降
✔ 下限 1：题量到 1 后不降，答对才升到 2
✔ 轮次序号不一致时拒绝（防止同一轮记两次）
✔ 答错建卡，SM-2 次日复习；连对两次后掌握并移出错题本
✔ 已掌握的题再答错，重新回到错题本
✔ plan：到期错题出现在 dueReviews 与 focus 里
✔ 范围校验：大纲外的考点被拒绝，状态不变
✔ 双遍校验：verified 不是 true 就拒绝，--allow-unverified 才放行
✔ 考点可以写考点名，自动解析成考点 id
✔ 多选：严格模式漏选不得分，宽松模式给部分分
✔ 考点统计：attempts/correct/wrong 累加，stats 按薄弱度排序
✔ 自定义考试无大纲时是开放范围，新考点自动进大纲
✔ record 接受 @文件 与直接 JSON 两种 --round 写法
ℹ tests 31
ℹ pass 31
ℹ fail 0
```

> 本机是受限 Windows 沙箱，Node 测试运行器给每个测试文件开**管道子进程**会 `EPERM`，所以上面是用
> `node --test --test-isolation=none` 在单进程里跑的；普通机器直接 `node --test` 即可，测试代码不依赖这个开关。

## 3. 假数据完整跑一轮

在 `projects/quizdeck` 下执行（`$STATE` 为临时状态文件）：

```bash
node coach.mjs init   --exam publishing-basic --state $STATE
node coach.mjs plan   --state $STATE
node coach.mjs record --state $STATE --round examples/round-1.json
node coach.mjs plan   --state $STATE
node coach.mjs stats  --state $STATE
node coach.mjs export --state $STATE --format anki --out wrongbook.csv
```

### 3.1 `init`

```json
{
  "created": true,
  "exam": {
    "id": "publishing-basic",
    "name": "出版专业资格考试·初级·出版专业基础知识",
    "subject": "出版专业基础知识（初级）",
    "presetSource": "presets/publishing-basic.json",
    "outlineLocked": true
  },
  "baselineQuestions": 10,
  "currentQuestions": 10,
  "strictScoring": true,
  "chapters": 8,
  "topics": 48
}
```

### 3.2 `plan`（第一轮，节选）

```json
{
  "roundNumber": 1,
  "questionCount": 10,
  "questionCountReason": "还没有轮次记录，先用基线 10 道",
  "scoring": { "strict": true, "partialCredit": false },
  "scope": { "locked": true, "topicCount": 48, "coveredCount": 0 },
  "weakTopics": [],
  "dueReviews": []
}
```

### 3.3 `record`（examples/round-1.json，4 道题 2 对 2 错）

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
  "questionCountChange": {
    "previous": 10,
    "next": 10,
    "reason": "本轮未满分，题量不变（单向递增，不下降）"
  },
  "wrongBook": { "created": ["q40d662a3", "q3d7cd24d"], "updated": [], "mastered": [], "openCount": 2 },
  "dueReviewsNow": []
}
```

### 3.4 `plan`（第二轮回读，节选）

```json
{
  "roundNumber": 2,
  "questionCount": 10,
  "questionCountReason": "上一轮 2/4 未满分，题量维持 10（不下降）",
  "scope": {
    "locked": true,
    "topicCount": 48,
    "coveredCount": 4,
    "focus": [
      { "topic": "ch01-02", "name": "出版物及其种类", "why": "错题率 100%（1/1）", "priority": 2 },
      { "topic": "ch02-01", "name": "出版物市场的构成与特点", "why": "错题率 100%（1/1）", "priority": 2 }
    ]
  },
  "dueReviews": []
}
```

### 3.5 `stats`（摘要）

```json
{
  "rounds": 1,
  "questions": 4,
  "correct": 2,
  "accuracy": 0.5,
  "scoreRate": 0.5,
  "wrongBook": { "total": 2, "open": 2, "mastered": 0, "due": 0 },
  "topics": [
    { "topic": "ch01-02", "name": "出版物及其种类", "attempts": 1, "correct": 0, "wrong": 1, "errorRate": 1, "accuracy": 0 },
    { "topic": "ch02-01", "name": "出版物市场的构成与特点", "attempts": 1, "correct": 0, "wrong": 1, "errorRate": 1, "accuracy": 0 }
  ]
}
```

### 3.6 `export --format anki`

```json
{ "exported": true, "format": "anki", "cards": 2, "bytes": 720, "includeMastered": false }
```

`wrongbook.csv` 实际内容（逗号分隔三列 `front,back,tags`；`<br>` 是给 Anki 渲染的换行）：

```text
下列各项中，不属于出版物的是（ ）。<br><br>A. 图书<br>B. 电影<br>C. 期刊<br>D. 电子出版物,正确答案：B<br>你的答案：A<br><br>解析：出版物经编辑加工并复制发行；电影属于影视作品，不是出版物。<br><br>复习日期：2026-12-12（错 1 次）,quizdeck publishing-basic topic::ch01-02
出版物市场的构成要素包括（ ）。<br><br>A. 读者<br>B. 购买力<br>C. 购买动机<br>D. 印刷设备,正确答案：ABC<br>你的答案：AB<br><br>解析：出版物市场由读者、购买力和购买动机等要素构成；印刷设备属于生产资料。<br><br>复习日期：2026-12-12（错 1 次）,quizdeck publishing-basic topic::ch02-01
```

### 3.7 `export --format markdown`（节选）

```markdown
# 错题本 · 出版专业资格考试·初级·出版专业基础知识

- 考试类型：`publishing-basic`
- 导出时间：2026-12-11T14:01:53.663Z
- 导出条目：2 道（只含未掌握）

## 出版概论 · 出版物及其种类（1 道）

### 1. `q40d662a3`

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
{ "roundNumber": 3, "questionCount": 11, "questionCountReason": "上一轮 10/10 全对，题量 10→11" }
```

`stats` 累计：

```json
{ "rounds": 2, "questions": 14, "correct": 12, "accuracy": 0.86, "wrongBook": { "total": 2, "open": 2, "due": 0 }, "questionCount": 11 }
```

## 5. 状态文件里的错题卡（SM-2）

```json
{
  "key": "q40d662a3",
  "topic": "ch01-02",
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

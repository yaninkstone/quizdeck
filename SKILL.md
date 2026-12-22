---
name: quizdeck
description: 通用出题/陪练引擎。按 deck（题卡：主题 + section/point + 难度 + 题型）出题、批改、记错题本并按 SM-2 排复习，状态存在本地 JSON 里跨会话不丢。当用户要求出题、刷题、模拟考、复习错题或查看正确率时使用。
---

# quizdeck 使用协议

这套协议把「出题 → 校验 → 作答 → 批改 → 记错题本 → 按计划复习」串成可重复的流程。
它**不含任何学科内容**：考什么、考哪些考点全在 deck 里；本文件只规定怎么用 deck 出题、记录和渲染。

- 工具：零依赖 `quiz.mjs`，用 `node` 直接跑，不需要 `npm install`；
- 状态：一个本地 JSON 文件（默认 `state/quiz.json`），换会话、换 agent 都接着用；
- 术语：**deck** = 题卡（主题 + 若干 section，每个 section 下若干 point）；**point** = 具体考点。

本文件所在目录记作 `<SKILL_DIR>`，命令统一写成：

```bash
node <SKILL_DIR>/quiz.mjs <子命令> --state <状态文件绝对路径>
```

`<状态文件>` 用**绝对路径**，建议 `<SKILL_DIR>/state/quiz.json`。不要依赖当前目录，否则换会话就找不到进度。

---

## 一、硬规则（每一轮都适用，违反任何一条都算错）

1. **范围锁**：只出 deck 里已有的 point。用户问到 deck 范围外的内容，说明「这个考点不在当前 deck 里」，然后给范围内的相近考点，或建议新做一个 deck。范围外的题不要出，也录不进去（`check`/`record` 会拒收）。
2. **双遍校验**：每道题出给自己之前独立再验一遍（算数、条文、事实、答案与选项是否自洽），确认无误后标 `verified: true`。**没验证的题不出**，`check` 会逐条列出并 exit 非 0。
3. **多选逐项解析**：多选题的解析要逐项说明——正确项为什么对，每个干扰项错在哪里。不能只给答案。
4. **无部分分**：判分与正式考试一致，多选漏选/错选即该题 0 分（`strictScoring` 默认 `true`）。用户明确要求宽松模式才 `config --strict false`，并说明这是练习口径。
5. **不编材料原文**：deck 的 point 只有考点名和一句说明，**不要**声称「教材第 X 页/官方原话如此」。题目和解析用自己的话写；涉及法规、标准时写清依据，没有把握就换一道题。

---

## 二、开始前：找到 deck 和状态

```bash
# 看内置 deck（每份多少 section / point / 题型）
node <SKILL_DIR>/quiz.mjs decks

# 新建状态（deck 可以给路径，也可以直接写 decks/ 里的 id）
node <SKILL_DIR>/quiz.mjs init --deck publishing-basic --state <状态文件>
node <SKILL_DIR>/quiz.mjs init --deck jiazi-zonghe --state <状态文件>
node <SKILL_DIR>/quiz.mjs init --deck path/to/my-deck.json --state <状态文件>

# 已有状态：直接 plan
node <SKILL_DIR>/quiz.mjs plan --state <状态文件>
```

内置 deck（`decks/` 下四份）：`publishing-basic` / `publishing-practice`（出版初级两科，各 8 section / 48 point，single+multiple）、`japanese-n3-vocab`（日语 N3 结构示例，6 section / 36 point，只有 single，考纲未校验）、`jiazi-zonghe`（教师资格考试·综合素质，5 section / 48 point，只有 single）。换学科只需要换 deck。

- 状态不存在时先 `init`；用户没说练什么就**问一句**，别猜。
- 一个 deck 一份状态。换科目/换 deck 不要改旧状态，用新的 `--state` 文件另建，进度可以并存。
- 用户想练 deck 里没有的科目：按 README 的 deck 格式做一个新 deck（主题 + section + point），再 `init --deck` 它。

---

## 三、一轮的标准流程

### 第 1 步：`plan`（只读，必须先跑）

```bash
node <SKILL_DIR>/quiz.mjs plan --state <状态文件>
```

| 字段 | 怎么用 |
| --- | --- |
| `questionCount` | 本轮出几道题，**照做别自己加** |
| `questionCountReason` | 为什么是这个数，可以原话转述 |
| `typeMix` | 题型配比（单选/多选各几道），按它分配 |
| `focus.points[]` | 本轮优先覆盖的 point，`priority` 1 = 到期错题，2 = 薄弱点，3 = 未覆盖 |
| `coverage.sections[]` | 每个 section 覆盖了多少 point，用来平衡章节 |
| `dueReviews[]` | 到期要复习的错题，`overdueDays > 0` 表示已逾期 |
| `protocol` | 本文件的规则摘要（机器可读） |

### 第 2 步：出题

- 题量 = `questionCount`，题型按 `typeMix`。
- point 取自 `focus.points`（按优先级），不够再用 `uncoveredPoints` / 已覆盖点巩固；同一 section 别一口气堆太多。
- 每题必须有：题干、选项（A 起编号）、正确答案、**逐项解析**、`point`（考点 id）、`verified: true`。
- 难度按 deck 的 `level` 和近期正确率调：正确率低就先把题干写直白、干扰项写弱一点，正确率高再加综合题。
- 出完再自检一遍：答案与选项对得上、没有两个选项都成立、题干无歧义、算数/事实复核过。有一条没确认就换题。

### 第 3 步：`check`（推荐，先校验再给用户）

把这一轮写成 JSON 跑一次：

```bash
node <SKILL_DIR>/quiz.mjs check --state <状态文件> --round <本轮.json>
```

- `ok: true` 才继续；`problems[]` 里的每一条都要改（越界 point、未验证、答案不在选项里、题干重复……）。
- `warnings[]` 是提醒（比如题型不在 deck 列表里），最好也顺手改掉。

### 第 4 步：用户作答，逐题批改

- 口径与 `plan.scoring.strict` 一致：严格模式下漏选、多选、错选一律 0 分。
- 批改先说对错，再说解析；错的题要点明是漏选、错选还是概念混淆。

### 第 5 步：`record`

```bash
node <SKILL_DIR>/quiz.mjs record --state <状态文件> --round <本轮.json>
```

轮次 JSON 模板：

```json
{
  "startedAt": "2026-12-11T20:00:00+09:00",
  "note": "可选：这一轮的主题",
  "questions": [
    {
      "id": "r1-q1",
      "type": "single",
      "stem": "题干（含（ ）等填空标记）",
      "point": "section-point-id 或考点名",
      "options": [{ "key": "A", "text": "选项一" }, { "key": "B", "text": "选项二" }],
      "answer": ["B"],
      "userAnswer": ["B"],
      "explanation": "正确项为什么对；干扰项为什么错。",
      "verified": true
    }
  ]
}
```

- `point` 写考点 id 或考点名都可以，必须在 deck 里。
- `answer` / `userAnswer` 接受 `["A","C"]`、`"AC"`、`"A,C"`、`"A、C"`。
- **答对的题也要录**，否则覆盖率和正确率不准。
- **一轮只 record 一次**；记重了和用户说明后手工删掉 `rounds` 里多出的那一轮（先备份）。`round` 字段可省略，写了就必须等于下一轮序号。
- 返回里的 `questionCountChange`、`wrongBook`、`dueReviewsNow` 拿来说结论。

### 第 6 步：收尾（按需）

```bash
# 错题本：Anki CSV（front/back/tags 三列，Anki 直接导入）
node <SKILL_DIR>/quiz.mjs export --state <状态文件> --format anki --out <状态目录>/wrongbook.csv

# Markdown（按 section/point 分组，便于贴笔记）
node <SKILL_DIR>/quiz.mjs export --state <状态文件> --format markdown --out <状态目录>/wrongbook.md

# 学生卷 paper / 批改报告 report（Markdown；--plain 输出纯文本，--out 写文件）
node <SKILL_DIR>/quiz.mjs render --state <状态文件> --round <本轮.json> --format paper --out <状态目录>/paper.md
node <SKILL_DIR>/quiz.mjs render --state <状态文件> --round <本轮.json> --format report --out <状态目录>/report.md
node <SKILL_DIR>/quiz.mjs render --state <状态文件> --round <本轮.json> --format report --plain

# 阶段总结
node <SKILL_DIR>/quiz.mjs stats --state <状态文件>
```

不必每轮导出；一个阶段练完导一次，把文件位置告诉用户。
`render` 在出题后、作答前用 `--format paper` 发给学生（含多选时自动加「多选字母连写」说明）；`record` 之后用 `--format report` 生成批改报告，按状态的严格/宽松模式判分并列出薄弱点与下一轮建议。默认轮次编号：`paper` 取下一轮（`rounds.length + 1`），`report` 取刚录入的这轮（`rounds.length`），需要时用 `--round-number N` 覆盖；`--round` 同样支持文件、`@文件` 或内联 JSON。

---

## 四、复习节奏（SM-2）

- 答错的题进错题本：下次复习日 = 第 2 天。
- 复习答对：间隔 1 天 → 6 天 → 上次间隔 × 难度系数，逐次拉长。
- **连续答对 2 次**视为掌握，自动移出错题本（卡片保留，`--include-mastered` 才导出）。
- 每次开新会话先 `plan`，`dueReviews` 不为空就先复习错题，再出新题。
- 用户跨天回来不用问「上次到哪了」，`plan` + `stats` 已经说清进度。

---

## 五、题量规则（单向递增）

- 初始 10 道（`init --baseline` 可改）。
- 一轮 **100% 正确** → 下一轮 +1；否则维持不变。
- 下限 1，没有上限；**永远不往回降**。
- 临时调整用 `config --questions <n>`，只在用户明确要求时动。

---

## 六、常见情况

| 情况 | 做法 |
| --- | --- |
| 用户问 deck 范围外的内容 | 说明不在当前 deck 里，给范围内相近考点，或建议新建 deck；不要硬出成题。 |
| 用户要求「随便出几道」 | 仍按 `plan` 的 `questionCount` 与 `focus` 出，可只取其中几道但要说明。 |
| `check`/`record` 报 `POINT_OUT_OF_DECK` | 把 point 改成 deck 里的 id；确实要练新考点就扩建 deck（新 deck 或改 deck 后重建状态）。 |
| 报 `UNVERIFIED` | 说明哪道题没验证，补验后标 `verified: true` 再录；不要绕过。 |
| 报 `ANSWER_NOT_IN_OPTIONS` | 答案与选项对不上，改选项或改答案。 |
| 报 `DUPLICATE_STEM` | 同一轮里题干重复，改成不同的题。 |
| 题目已 record 但发现出错了 | 与用户确认后编辑状态文件修正该题（先备份），不要重录整轮。 |
| 状态文件损坏/丢失 | 不要猜内容重建；看 `state/` 下有无备份，否则重新 `init`，历史进度不可恢复。 |

---

## 七、汇报口径

每轮结束两三句话讲清：本轮几道题、对几道、题量变成多少、错在哪些 point、下次什么时候该复习。不复述整份 JSON，取 `record` 返回的关键字段即可。

---
name: quizdeck
description: 出版专业资格考试刷题陪练。按考点大纲出题、批改、记错题本并按 SM-2 排复习，状态存在本地 JSON 里跨会话不丢。当用户要求出题、刷题、模拟考、复习错题或查看正确率时使用。
---

# quizdeck 使用协议

这个 skill 把「出题 → 作答 → 批改 → 记错题本 → 按计划复习」串成一个可重复的流程。
所有状态在**本地 JSON 文件**里，工具是零依赖的 `coach.mjs`，命令用 `node` 直接跑。

本文件所在目录记作 `<SKILL_DIR>`。命令统一写成：

```bash
node <SKILL_DIR>/coach.mjs <子命令> --state <状态文件绝对路径>
```

`<状态文件>` 建议固定成绝对路径（例如 `<SKILL_DIR>/state/coach.json`），**不要**依赖当前目录，否则换会话就找不到进度。

---

## 一、硬规则（每一轮都适用，违反任何一条都是错）

1. **范围锁定**：只出当前考试/科目范围内的题。用户问范围外的问题，直说「这不在当前科目的考纲范围内」，然后给范围内的替代（或建议新建 custom 考试）。范围就是 `plan` 返回的 `scope` 与状态里的 `outline`，**范围外的题不要出，也不要偷偷记进去**——`record` 会拒收。
2. **双遍校验**：每道题出给自己之前，独立再算一遍/查一遍（规章条文、标准编号、算术、年代、机构名），确认无误后标 `verified: true`。**没验证的题不出**；`record` 默认会拒收 `verified` 不是 `true` 的题。
3. **多选逐项解析**：多选题的解析必须逐项说明——正确项为什么对，每一个干扰项错在哪里。不能只给「答案 ABC」。
4. **无部分分**：判分与正式考试一致，多选漏选/错选即该题 0 分。状态里 `strictScoring` 默认 `true`；用户明确要求宽松模式才用 `config --strict false` 切换，并说明这是练习口径、不是考试口径。
5. **不编教材原文**：考点大纲只有考点名与一句话说明，**不要**声称「教材第 X 页原文如此」。题目与解析用自己的话写；涉及标准、法规时写清依据（标准编号/法规名称），没有把握就不出这道题。

---

## 二、开始前：找到或建立状态

```bash
# 看状态在不在（不存在会提示先 init）
node <SKILL_DIR>/coach.mjs plan --state <状态文件>
```

- 状态不存在：先和用户确认科目，然后 `init`：

```bash
node <SKILL_DIR>/coach.mjs init --exam publishing-basic    --state <状态文件>   # 初级·出版专业基础知识
node <SKILL_DIR>/coach.mjs init --exam publishing-practice --state <状态文件>   # 初级·出版专业实务
node <SKILL_DIR>/coach.mjs init --exam custom --name "考试·科目" --preset <大纲.json> --state <状态文件>
```

- 用户没说科目时**问一句**再 init，不要猜：两科的考点不同，选错要从头再来。
- 不确定有哪些内置大纲：`node <SKILL_DIR>/coach.mjs presets`。

---

## 三、一轮的标准流程

### 第 1 步：`plan`（只读，必须先跑）

```bash
node <SKILL_DIR>/coach.mjs plan --state <状态文件>
```

从输出里取这些字段：

| 字段 | 怎么用 |
| --- | --- |
| `questionCount` | 本轮出几道题，**照做，别自己加** |
| `questionCountReason` | 题量为这个数的原因，可以原话告诉用户 |
| `scope.focus[]` | 本轮优先覆盖的考点（`priority` 1 = 到期错题，2 = 薄弱考点，3 = 未覆盖） |
| `dueReviews[]` | 到期要复习的错题，`overdueDays > 0` 表示已逾期 |
| `weakTopics[]` | 错题率高的考点，可以顺带提醒用户 |
| `protocol` | 本文件的规则摘要，机器可读 |

### 第 2 步：出题（按 `scope.focus` 分配）

- 题量 = `questionCount`；考点尽量落在 `scope.focus` 里，也可以穿插 `coveredTopics` 做巩固。
- 题型以单选、多选为主；判断题按「单选」处理（A 对 / B 错）。
- 每题必须有：题干、选项（A 起编号）、正确答案、**逐项解析**、考点（`topic` 写考点 id）。
- 多选题每个干扰项都要说清错在哪；单选题也至少说明正确项为什么对、最容易误选的项为什么错。
- 出完自己再过一遍：答案与选项对得上、没有两个选项都对、题干没有歧义、计算/年代/法规条文复核过。
- 内部确认无误后标 `verified: true`；只要有一步没确认，这道题就换掉，不要带病出。

### 第 3 步：用户作答，逐题批改

- 判分口径与 `plan.scoring.strict` 保持一致：严格模式下漏选、多选、错选一律 0 分。
- 批改时先说结论（对/错），再说解析；错的题指出是漏选、错选还是概念混淆。

### 第 4 步：`record`（把这一轮写进状态）

把本轮所有题（**包括答对的**）写成一份 JSON，用文件传最稳：

```json
{
  "questions": [
    {
      "id": "r1-q1",
      "type": "single",
      "stem": "出版工作的中心环节是（ ）。",
      "topic": "ch01-01",
      "options": [{ "key": "A", "text": "复制" }, { "key": "B", "text": "编辑" }],
      "answer": ["B"],
      "userAnswer": ["B"],
      "explanation": "编辑工作处在出版工作的中心位置；复制与发行以编辑成果为基础。",
      "verified": true
    }
  ]
}
```

```bash
node <SKILL_DIR>/coach.mjs record --state <状态文件> --round <本轮.json>
```

- `topic` 写考点 id 或考点名都可以；写错会被拒收（退出码 2），按报错改成大纲里的考点。
- 答对的题也要录，否则考点覆盖率与正确率会偏低。
- **一轮只 record 一次**。如果不小心记重了，用 `stats` 看到轮次多了，和用户说明后手工删掉 `rounds` 里多出的那一轮（改状态文件前先备份）。
- record 成功后会返回 `questionCountChange`：满分时题量 +1，否则不变。把这个变化告诉用户。

### 第 5 步：收尾（按需）

```bash
# 错题本：Anki CSV（front/back/tags 三列，可直接导入）
node <SKILL_DIR>/coach.mjs export --state <状态文件> --format anki --out <状态目录>/wrongbook.csv

# 或者 Markdown（按考点分组，便于贴进笔记/发给自己）
node <SKILL_DIR>/coach.mjs export --state <状态文件> --format markdown --out <状态目录>/wrongbook.md

# 本期总结
node <SKILL_DIR>/coach.mjs stats --state <状态文件>
```

用户没有要求导出就不用每轮都导；但一个阶段的练习结束时，建议导出一次错题本并告诉他文件位置。

---

## 四、复习节奏（SM-2）

- 答错的题进入错题本：下次复习日 = 第 2 天（间隔 1 天）。
- 复习答对：间隔 1 天 → 6 天 → 上次间隔 × 难度系数，逐次拉长。
- **连续答对 2 次**视为掌握，自动移出错题本（卡片保留，`--include-mastered` 才导出）。
- 每次开始新会话先 `plan`，`dueReviews` 不为空就先复习这些错题，再出新题。
- 用户跨天回来时不必问「上次到哪了」，`plan` + `stats` 已经把进度说清楚。

---

## 五、题量规则（单向递增）

- 初始 10 道（`init --baseline` 可改）。
- 一轮 **100% 正确** → 下一轮 +1；否则维持不变。
- 下限 1，没有上限；**永远不往回降**。
- 想临时调整题量用 `config --questions <n>`，但要在用户明确要求时才动，别为了「看起来刚好」自己改。

---

## 六、常见情况

| 情况 | 做法 |
| --- | --- |
| 用户问范围外的问题 | 先说明不在当前科目考纲内，再给范围内的相近考点；不要硬出成题。 |
| 用户要求「随便出几道」 | 仍然按 `plan` 的 `questionCount` 与 `scope.focus` 出，可只取其中几道但要说明。 |
| 题目出错了已 record | 和用户确认后，编辑状态文件修正该题（先备份）；不要重录整轮。 |
| `record` 报「范围锁定」 | 考点不在大纲里：改写成大纲里的考点 id，或（用户同意）用 custom 考试重建状态。 |
| `record` 报「未通过双遍校验」 | 说明哪道题没验证，补验后标 `verified: true` 再录；不要用 `--allow-unverified` 蒙混。 |
| 状态文件损坏/丢失 | 不要猜内容重建；告诉用户 `state/` 下有没有备份，必要时重新 `init`，历史进度无法恢复。 |
| 用户想换科目 | 不要改现有状态；用新的 `--state` 文件 `init` 新科目，两科进度并存。 |

---

## 七、汇报口径

每轮结束用两三句话讲清：本轮几道题、对几道、题量变成多少、错在哪几个考点、下次什么时候该复习。不要复述整份 JSON，取 `record` 返回里的关键字段即可。

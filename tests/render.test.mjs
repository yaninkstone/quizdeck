/** render：学生卷 paper / 批改报告 report / --plain / 多选说明 / 宽松模式 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, runJSON, initState, question, writeRound } from './helpers.mjs';

const ROUND_1 = path.resolve(import.meta.dirname, '..', 'examples', 'round-1.json');
const ROUND_JIAZI = path.resolve(import.meta.dirname, '..', 'examples', 'round-jiazi.json');

test('render paper：Markdown 学生卷，带多选说明、不含答案与解析，且只读', () => {
  const { state } = initState('publishing-basic');
  const before = fs.readFileSync(state, 'utf8');
  const r = run(['render', '--state', state, '--round', ROUND_1, '--format', 'paper']);
  assert.equal(r.status, 0);
  const text = r.stdout;
  assert.ok(text.startsWith('# 出版专业资格考试·初级·出版专业基础知识 · 第 1 轮（4 题）\n'));
  assert.match(text, /答题说明：直接回复答案字母即可（例：1A 2B 3C；多选字母连写，例：3AC）。/);
  assert.match(text, /^## 1\. 出版工作的中心环节是（ ）。$/m);
  assert.match(text, /^A\. 复制　B\. 发行　C\. 编辑　D\. 印制$/m);
  assert.match(text, /^## 4\. 图书中记载书名、作者、出版者等著录信息的页面是（ ）。$/m);
  assert.ok(!text.includes('得分：'), '学生卷不能带分数');
  assert.ok(!text.includes('解析：'), '学生卷不能带解析');
  assert.ok(text.endsWith('\n'));
  assert.equal(fs.readFileSync(state, 'utf8'), before, 'render 必须只读');
});

test('render paper --plain：纯文本学生卷；单题型 deck 不写多选说明', () => {
  const { state } = initState('jiazi-zonghe');
  const r = run(['render', '--state', state, '--round', ROUND_JIAZI, '--format', 'paper', '--plain']);
  assert.equal(r.status, 0);
  const text = r.stdout;
  assert.ok(text.startsWith('第 1 轮 · 3 题\n\n'));
  assert.match(text, /^答题：直接回字母，例 1A 2B 3C。答完我批改并逐题解析。$/m);
  assert.ok(!text.includes('多选'), '全是单选时不该有多选说明');
  assert.match(text, /^1\. 素质教育面向全体学生，其重点培养的是学生的（ ）。$/m);
  assert.match(text, /^A\. 应试技巧　B\. 创新精神和实践能力　C\. 死记硬背　D\. 单一特长$/m);
  assert.ok(!text.startsWith('# '), '--plain 不写 Markdown 标题');
});

test('render report：Markdown 批改报告，含得分、逐题结果、考点名与薄弱点', () => {
  const { state } = initState('jiazi-zonghe');
  runJSON(['record', '--state', state, '--round', ROUND_JIAZI]);
  const r = run(['render', '--state', state, '--round', ROUND_JIAZI, '--format', 'report']);
  assert.equal(r.status, 0);
  const text = r.stdout;
  assert.ok(text.startsWith('# 第 1 轮 · 批改报告\n'));
  assert.match(text, /^\*\*得分：2 \/ 3（67%）\*\*$/m);
  assert.match(text, /^## 逐题结果$/m);
  assert.match(text, /^\*\*第 1 题 ✅\*\* 你答 B，正确 B$/m);
  assert.match(text, /^\*\*第 3 题 ❌\*\* 你答 B，正确 A$/m);
  assert.match(text, /^考点：素质教育的内涵与实施$/m);
  assert.match(text, /^考点：中小学教师职业道德规范$/m);
  assert.match(text, /^## 薄弱点$/m);
  assert.match(text, /^- 中小学教师职业道德规范：错 1 题$/m);
  assert.ok(!text.includes('错 2 题'));
  assert.match(text, /下一轮按 10 题出，优先错题考点和未做的章节；全对则题量 \+1。/);
  assert.ok(text.includes('> 完整错题本（Anki / Markdown）见导出文件。'));
});

test('render report --plain：纯文本批改报告，多选漏选按严格模式判错', () => {
  const { state } = initState('publishing-basic');
  runJSON(['record', '--state', state, '--round', ROUND_1]);
  const r = run(['render', '--state', state, '--round', ROUND_1, '--format', 'report', '--plain']);
  assert.equal(r.status, 0);
  const text = r.stdout;
  assert.ok(text.startsWith('第 1 轮 · 批改报告\n\n'));
  assert.match(text, /^得分：2 \/ 4（50%）$/m);
  assert.match(text, /^3\. ❌ 你答 AB，正确 ABC$/m);
  assert.match(text, /^考点：出版物市场的构成与特点$/m);
  assert.match(text, /^薄弱点：\n- 出版物及其种类：错 1 题\n- 出版物市场的构成与特点：错 1 题$/m);
  assert.match(text, /^下一轮：按 10 题出，优先错题考点和未做章节；全对题量 \+1。$/m);
  assert.ok(!text.startsWith('# '), '--plain 不写 Markdown 标题');
});

test('render report：宽松模式给部分分并标注「宽松模式含部分分」', () => {
  const { dir, state } = initState('publishing-basic', ['--strict', 'false']);
  const roundFile = writeRound(dir, {
    questions: [
      question({
        stem: '宽松模式多选：（ ）属于出版物市场要素。',
        type: 'multiple',
        point: 'ch02-01',
        options: [
          { key: 'A', text: '读者' },
          { key: 'B', text: '购买力' },
          { key: 'C', text: '购买动机' },
          { key: 'D', text: '印刷设备' },
        ],
        answer: ['A', 'B', 'C'],
        userAnswer: ['A', 'B'],
        explanation: '出版物市场由读者、购买力和购买动机等要素构成；印刷设备属于生产资料。',
      }),
    ],
  });
  runJSON(['record', '--state', state, '--round', roundFile]);
  const r = run(['render', '--state', state, '--round', roundFile, '--format', 'report']);
  assert.equal(r.status, 0);
  const text = r.stdout;
  assert.match(text, /^\*\*得分：0\.67 \/ 1（67%，宽松模式含部分分）\*\*$/m);
  assert.match(text, /◐ 部分得分 0\.67/);
  assert.match(text, /你答 AB，正确 ABC/);
  assert.match(text, /^- 出版物市场的构成与特点：错 1 题$/m);
});

test('render --out 写文件并输出 JSON 摘要；--round-number 覆盖轮次编号', () => {
  const { dir, state } = initState('publishing-basic');
  runJSON(['record', '--state', state, '--round', ROUND_1]);
  const out = path.join(dir, 'reports', 'paper.md');
  const summary = runJSON([
    'render', '--state', state, '--round', ROUND_1, '--format', 'paper',
    '--round-number', '5', '--out', out,
  ]);
  assert.equal(summary.rendered, true);
  assert.equal(summary.format, 'paper');
  assert.equal(summary.roundNumber, 5);
  assert.equal(summary.out, path.resolve(out));
  const text = fs.readFileSync(out, 'utf8');
  assert.ok(text.startsWith('# 出版专业资格考试·初级·出版专业基础知识 · 第 5 轮（4 题）\n'));
  assert.equal(summary.bytes, Buffer.byteLength(text, 'utf8'));

  const report = run(['render', '--state', state, '--round', ROUND_1, '--format', 'report', '--round-number', '7']);
  assert.equal(report.status, 0);
  assert.ok(report.stdout.startsWith('# 第 7 轮 · 批改报告\n'));
});

test('render 用法错误：缺 --round / 非法 --format / 非法 --round-number 都 exit 2', () => {
  const { state } = initState();
  const noRound = run(['render', '--state', state, '--format', 'paper']);
  assert.equal(noRound.status, 2);
  assert.match(noRound.stderr, /--round/);

  const badFormat = run(['render', '--state', state, '--round', ROUND_1, '--format', 'html']);
  assert.equal(badFormat.status, 2);
  assert.match(badFormat.stderr, /--format/);

  const badNumber = run(['render', '--state', state, '--round', ROUND_1, '--round-number', 'abc']);
  assert.equal(badNumber.status, 2);
  assert.match(badNumber.stderr, /--round-number/);
});

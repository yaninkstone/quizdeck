/** export：Anki CSV 与 Markdown 两种错题本格式 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, runJSON, initState, recordRound, question, parseCsvLine } from './helpers.mjs';

/** 造一份含两道错题（分属两个 point）的错题本 */
function seedWrongBook(deck = 'publishing-basic') {
  const { dir, state } = initState(deck);
  recordRound(dir, state, [
    question({
      stem: '带,逗号与"引号"的题干：（ ）是出版活动的中心环节。',
      point: 'ch01-01',
      userAnswer: ['A'],
    }),
    question({
      stem: '第二道错题：（ ）属于出版物。',
      point: 'ch01-02',
      userAnswer: ['A'],
      explanation: '出版物是经编辑加工并复制发行的产品。',
    }),
  ]);
  return { dir, state };
}

test('anki 导出：front/back/tags 三列，含逗号与引号时正确转义', () => {
  const { dir, state } = seedWrongBook();
  const out = path.join(dir, 'wrongbook.csv');
  const summary = runJSON(['export', '--state', state, '--format', 'anki', '--out', out]);
  assert.equal(summary.exported, true);
  assert.equal(summary.cards, 2);
  assert.ok(summary.bytes > 0);

  const text = fs.readFileSync(out, 'utf8');
  assert.ok(!text.includes('\r\n\r\n'), '每张卡一行，不留空行');
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  assert.equal(lines.length, 2);

  const first = parseCsvLine(lines[0]);
  assert.equal(first.length, 3, '必须是 front,back,tags 三列');
  assert.match(first[0], /带,逗号与"引号"的题干/);
  assert.match(first[0], /A\. 复制/);
  assert.match(first[0], /B\. 编辑/);
  assert.match(first[1], /正确答案：B/);
  assert.match(first[1], /你的答案：A/);
  assert.match(first[1], /解析：编辑工作在出版工作中处于中心位置/);
  assert.match(first[1], /复习日期：\d{4}-\d{2}-\d{2}/);
  assert.equal(first[2], 'quiz-engine publishing-basic point::ch01-01');

  const second = parseCsvLine(lines[1]);
  assert.equal(second[2], 'quiz-engine publishing-basic point::ch01-02');
});

test('anki 导出：--header 才带表头，默认不带（Anki 直接导入）', () => {
  const { dir, state } = seedWrongBook();
  const plain = path.join(dir, 'plain.csv');
  runJSON(['export', '--state', state, '--format', 'anki', '--out', plain]);
  assert.ok(!fs.readFileSync(plain, 'utf8').startsWith('front,'));

  const headered = path.join(dir, 'headered.csv');
  runJSON(['export', '--state', state, '--format', 'anki', '--out', headered, '--header']);
  assert.equal(fs.readFileSync(headered, 'utf8').split(/\r?\n/)[0], 'front,back,tags');
});

test('markdown 导出：按 section / point 分组，含答案、解析与复习日期', () => {
  const { dir, state } = seedWrongBook();
  const out = path.join(dir, 'wrongbook.md');
  const summary = runJSON(['export', '--state', state, '--format', 'markdown', '--out', out]);
  assert.equal(summary.cards, 2);

  const text = fs.readFileSync(out, 'utf8');
  assert.match(text, /^# 错题本 · 出版专业资格考试·初级·出版专业基础知识/m);
  assert.match(text, /^## 出版概论$/m);
  assert.match(text, /^### 出版的概念与构成要素（1 道）$/m);
  assert.match(text, /^### 出版物及其种类（1 道）$/m);
  assert.match(text, /\*\*正确答案\*\*：B ｜ \*\*你的答案\*\*：A/);
  assert.match(text, /\*\*解析\*\*：编辑工作在出版工作中处于中心位置/);
  assert.match(text, /\*\*复习\*\*：应复习日 \d{4}-\d{2}-\d{2}/);
});

test('不写 --out 时导出到标准输出', () => {
  const { state } = seedWrongBook();
  const r = run(['export', '--state', state, '--format', 'markdown']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^# 错题本/);
});

test('错题本为空时：anki 文件为空，markdown 写明为空', () => {
  const { dir, state } = initState();
  const anki = path.join(dir, 'empty.csv');
  const summary = runJSON(['export', '--state', state, '--format', 'anki', '--out', anki]);
  assert.equal(summary.cards, 0);
  assert.equal(fs.readFileSync(anki, 'utf8'), '');

  const md = run(['export', '--state', state, '--format', 'markdown']);
  assert.match(md.stdout, /（错题本为空）/);
});

test('已掌握的错题默认不导出，--include-mastered 才导出', () => {
  const { dir, state } = initState();
  const stem = '掌握后导出测试：（ ）是出版活动的中心环节。';
  recordRound(dir, state, [question({ stem, userAnswer: ['A'] })]); // 错
  recordRound(dir, state, [question({ stem })]); // 对
  recordRound(dir, state, [question({ stem })]); // 对 → 掌握

  const off = runJSON(['export', '--state', state, '--format', 'anki', '--out', path.join(dir, 'off.csv')]);
  assert.equal(off.cards, 0);
  const on = runJSON([
    'export',
    '--state',
    state,
    '--format',
    'anki',
    '--out',
    path.join(dir, 'on.csv'),
    '--include-mastered',
  ]);
  assert.equal(on.cards, 1);
});

test('日语 deck 的错题也能导出，tags 带自己的 deck id', () => {
  const { dir, state } = initState('japanese-n3-vocab');
  recordRound(dir, state, [
    question({
      stem: '「花火」の読み方はどれですか。',
      point: 'n3-v-04',
      options: [
        { key: 'A', text: 'はなび' },
        { key: 'B', text: 'はなひ' },
      ],
      answer: ['A'],
      userAnswer: ['B'],
      explanation: '「花＋火」复合时后项首音浊化。',
    }),
  ]);
  const out = path.join(dir, 'jp.csv');
  runJSON(['export', '--state', state, '--format', 'anki', '--out', out]);
  const cells = parseCsvLine(fs.readFileSync(out, 'utf8').split(/\r?\n/)[0]);
  assert.equal(cells[2], 'quiz-engine japanese-n3-vocab point::n3-v-04');
});

test('export 缺少 --format 是用法错误', () => {
  const { state } = initState();
  const r = run(['export', '--state', state, '--out', 'x.csv']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--format/);
});

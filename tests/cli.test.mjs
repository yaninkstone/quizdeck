/** 基础命令：init / plan / decks / stats / 用法错误 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, runJSON, readState, initState } from './helpers.mjs';

test('init：默认基线 10 道，deck 内容快照进状态', () => {
  const { state } = initState('publishing-basic');
  const st = readState(state);
  assert.equal(st.version, 1);
  assert.equal(st.deck.id, 'publishing-basic');
  assert.equal(st.deck.sections.length, 8);
  assert.equal(Object.keys(st.points).length, 48);
  assert.deepEqual(st.settings.questionTypes, ['single', 'multiple']);
  assert.equal(st.settings.baselineQuestions, 10);
  assert.equal(st.settings.currentQuestions, 10);
  assert.equal(st.settings.strictScoring, true);
  assert.equal(st.rounds.length, 0);
  assert.deepEqual(st.cards, {});
});

test('init：换 deck（日语）与 --baseline / --strict', () => {
  const { state } = initState('japanese-n3-vocab', ['--baseline', '3', '--strict', 'false']);
  const st = readState(state);
  assert.equal(st.deck.id, 'japanese-n3-vocab');
  assert.equal(Object.keys(st.points).length, 36);
  assert.deepEqual(st.settings.questionTypes, ['single']);
  assert.equal(st.settings.currentQuestions, 3);
  assert.equal(st.settings.strictScoring, false);
});

test('init：--deck 可以直接给 deck 文件路径（自建 deck 也能用）', () => {
  const { dir } = initState();
  const deckFile = path.join(dir, 'my-deck.json');
  fs.writeFileSync(
    deckFile,
    JSON.stringify({
      id: 'my-deck',
      title: '自定义小 deck',
      sections: [{ title: '第一组', points: [{ name: '考点甲' }, { name: '考点乙' }] }],
    }),
    'utf8',
  );
  const state = path.join(dir, 'custom.json');
  const created = runJSON(['init', '--deck', deckFile, '--state', state]);
  assert.equal(created.created, true);
  assert.equal(created.deck.id, 'my-deck');
  assert.equal(created.sections, 1);
  assert.equal(created.points, 2);
  const st = readState(state);
  assert.equal(st.deck.sections[0].points[0].id, 's01-p01', '没写 id 时自动生成稳定 id');
});

test('init：未知 deck 报错；已有状态要 --force', () => {
  const missing = run(['init', '--deck', 'no-such-deck']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /找不到 deck/);

  const { state } = initState();
  const again = run(['init', '--deck', 'publishing-basic', '--state', state]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /已存在/);
  const forced = run(['init', '--deck', 'japanese-n3-vocab', '--state', state, '--force']);
  assert.equal(forced.status, 0);
  assert.equal(readState(state).deck.id, 'japanese-n3-vocab');
});

test('decks：列出四份内置 deck 与考点数', () => {
  const data = runJSON(['decks']);
  assert.equal(data.decks.length, 4);
  const byId = Object.fromEntries(data.decks.map((d) => [d.id, d]));
  assert.equal(byId['publishing-basic'].points, 48);
  assert.equal(byId['publishing-practice'].points, 48);
  assert.equal(byId['japanese-n3-vocab'].points, 36);
  assert.deepEqual(byId['japanese-n3-vocab'].questionTypes, ['single']);
  assert.equal(byId['publishing-basic'].sections, 8);
  assert.equal(byId['jiazi-zonghe'].points, 48);
  assert.equal(byId['jiazi-zonghe'].sections, 5);
  assert.deepEqual(byId['jiazi-zonghe'].questionTypes, ['single']);
});

test('plan：只读，不改状态文件', () => {
  const { state } = initState();
  const before = fs.readFileSync(state, 'utf8');
  const plan = runJSON(['plan', '--state', state]);
  assert.equal(fs.readFileSync(state, 'utf8'), before);
  assert.equal(plan.schema, 'quiz-engine/plan');
  assert.equal(plan.roundNumber, 1);
  assert.equal(plan.questionCount, 10);
  assert.equal(plan.coverage.sectionCount, 8);
  assert.equal(plan.coverage.pointCount, 48);
  assert.equal(plan.coverage.coveredCount, 0);
  assert.deepEqual(plan.focus.points.length, 5, '未覆盖时按上限给 5 个聚焦点');
  assert.deepEqual(plan.weakPoints, []);
  assert.deepEqual(plan.dueReviews, []);
  assert.equal(plan.protocol.requireVerified, true);
  assert.equal(plan.protocol.noPartialCredit, true);
});

test('plan：题型配比按 deck 题型给（出版 6 单选 + 4 多选；日语全单选）', () => {
  const basic = initState('publishing-basic');
  const plan = runJSON(['plan', '--state', basic.state]);
  assert.deepEqual(plan.typeMix, [
    { type: 'single', count: 6 },
    { type: 'multiple', count: 4 },
  ]);

  const jp = initState('japanese-n3-vocab');
  const plan2 = runJSON(['plan', '--state', jp.state]);
  assert.deepEqual(plan2.typeMix, [{ type: 'single', count: 10 }]);
});

test('plan：建议题量来自基线，并带理由', () => {
  const { state } = initState('publishing-basic', ['--baseline', '6']);
  const plan = runJSON(['plan', '--state', state]);
  assert.equal(plan.questionCount, 6);
  assert.match(plan.questionCountReason, /基线 6/);
  assert.deepEqual(plan.typeMix, [
    { type: 'single', count: 4 },
    { type: 'multiple', count: 2 },
  ]);
});

test('stats：空状态也能出统计', () => {
  const { state } = initState();
  const stats = runJSON(['stats', '--state', state]);
  assert.equal(stats.rounds, 0);
  assert.equal(stats.questions, 0);
  assert.equal(stats.accuracy, 0);
  assert.equal(stats.wrongBook.open, 0);
  assert.equal(stats.points.length, 48);
  assert.equal(stats.sections.length, 8);
});

test('用法错误：未知子命令退出码 2，--help / --version 退出码 0', () => {
  const bad = run(['nonsense']);
  assert.equal(bad.status, 2);
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /quiz-engine/);
  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('状态文件不存在时提示先 init', () => {
  const { dir } = initState();
  const missing = run(['plan', '--state', `${dir}\\missing.json`]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /先运行/);
});

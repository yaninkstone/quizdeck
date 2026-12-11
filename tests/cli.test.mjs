/** 基础命令：init / plan / stats / presets / 用法错误 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run, runJSON, readState, initState } from './helpers.mjs';

test('init：默认基线 10 道，写入 48 个考点', () => {
  const { state } = initState('publishing-basic');
  const st = readState(state);
  assert.equal(st.version, 1);
  assert.equal(st.exam.id, 'publishing-basic');
  assert.equal(st.exam.outlineLocked, true);
  assert.equal(st.settings.baselineQuestions, 10);
  assert.equal(st.settings.currentQuestions, 10);
  assert.equal(st.settings.strictScoring, true);
  assert.equal(st.outline.length, 48);
  assert.equal(st.rounds.length, 0);
  assert.deepEqual(st.cards, {});
});

test('init：--baseline 3 与 --strict false 生效', () => {
  const { state } = initState('publishing-basic', ['--baseline', '3', '--strict', 'false']);
  const st = readState(state);
  assert.equal(st.settings.currentQuestions, 3);
  assert.equal(st.settings.strictScoring, false);
});

test('init：已有状态文件时拒绝，--force 才覆盖', () => {
  const { state } = initState();
  const again = run(['init', '--exam', 'publishing-basic', '--state', state]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /已存在/);
  const forced = run(['init', '--exam', 'publishing-practice', '--state', state, '--force']);
  assert.equal(forced.status, 0);
  assert.equal(readState(state).exam.id, 'publishing-practice');
});

test('init：未知考试类型是用法错误（退出码 2）', () => {
  const bad = run(['init', '--exam', 'nope']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /未知考试类型/);
});

test('plan：只读，不改状态文件', () => {
  const { state } = initState();
  const before = fs.readFileSync(state, 'utf8');
  const plan = runJSON(['plan', '--state', state]);
  assert.equal(fs.readFileSync(state, 'utf8'), before);
  assert.equal(plan.schema, 'exam-coach/plan');
  assert.equal(plan.roundNumber, 1);
  assert.equal(plan.questionCount, 10);
  assert.equal(plan.scope.topicCount, 48);
  assert.equal(plan.scope.coveredCount, 0);
  assert.equal(plan.scope.locked, true);
  assert.equal(plan.coveredTopics.length, 0);
  assert.equal(plan.uncoveredTopics.length, 48);
  assert.deepEqual(plan.weakTopics, []);
  assert.deepEqual(plan.dueReviews, []);
  assert.equal(plan.protocol.requireVerified, true);
  assert.equal(plan.protocol.noPartialCredit, true);
});

test('plan：没有记录时，建议题量来自基线', () => {
  const { state } = initState('publishing-basic', ['--baseline', '6']);
  const plan = runJSON(['plan', '--state', state]);
  assert.equal(plan.questionCount, 6);
  assert.match(plan.questionCountReason, /基线 6/);
});

test('stats：空状态也能出统计', () => {
  const { state } = initState();
  const stats = runJSON(['stats', '--state', state]);
  assert.equal(stats.rounds, 0);
  assert.equal(stats.questions, 0);
  assert.equal(stats.accuracy, 0);
  assert.equal(stats.wrongBook.open, 0);
  assert.equal(stats.topics.length, 48);
});

test('presets：列出两份内置大纲', () => {
  const data = runJSON(['presets']);
  const basic = data.presets.find((p) => p.id === 'publishing-basic');
  const practice = data.presets.find((p) => p.id === 'publishing-practice');
  assert.equal(basic.available, true);
  assert.equal(practice.available, true);
  assert.equal(basic.topics, 48);
  assert.equal(practice.topics, 48);
  assert.equal(basic.chapters, 8);
});

test('用法错误：未知子命令退出码 2，--help 退出码 0', () => {
  const bad = run(['nonsense']);
  assert.equal(bad.status, 2);
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /exam-coach/);
});

test('状态文件不存在时提示先 init', () => {
  const { dir } = initState();
  const missing = run(['plan', '--state', `${dir}\\missing.json`]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /先运行/);
});

/** record：错题本、SM-2 复习日期、范围校验、双遍校验、宽松模式 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  run,
  runJSON,
  readState,
  initState,
  recordRound,
  writeRound,
  question,
  todayPlus,
} from './helpers.mjs';

test('答错建卡，SM-2 次日复习；连对两次后掌握并移出错题本', () => {
  const { dir, state } = initState();
  const stem = '错题本测试：出版活动的前提是什么？';
  const r1 = recordRound(dir, state, [question({ stem, userAnswer: ['A'] })]);
  assert.equal(r1.correctCount, 0);
  assert.equal(r1.wrongBook.created.length, 1);
  const key = r1.wrongBook.created[0];

  let card = readState(state).cards[key];
  assert.equal(card.stem, stem);
  assert.equal(card.topic, 'ch01-01');
  assert.equal(card.wrongCount, 1);
  assert.deepEqual(card.answer, ['B']);
  assert.deepEqual(card.lastUserAnswer, ['A']);
  assert.equal(card.sm2.repetitions, 0);
  assert.equal(card.sm2.interval, 1);
  assert.equal(card.sm2.due, todayPlus(1));
  assert.equal(card.masteredAt, null);

  // 第二天复习答对：重复 1 次，间隔仍是 1 天
  const r2 = recordRound(dir, state, [question({ stem })]);
  card = readState(state).cards[key];
  assert.equal(r2.correctCount, 1);
  assert.equal(card.sm2.repetitions, 1);
  assert.equal(card.sm2.interval, 1);
  assert.equal(card.sm2.due, todayPlus(1));
  assert.equal(card.masteredAt, null);

  // 再答对一次：间隔 6 天，达到掌握次数，移出错题本
  recordRound(dir, state, [question({ stem })]);
  card = readState(state).cards[key];
  assert.equal(card.sm2.repetitions, 2);
  assert.equal(card.sm2.interval, 6);
  assert.equal(card.sm2.due, todayPlus(6));
  assert.ok(card.masteredAt, '连对两次后应标记 masteredAt');

  const stats = runJSON(['stats', '--state', state]);
  assert.equal(stats.wrongBook.open, 0);
  assert.equal(stats.wrongBook.mastered, 1);
});

test('已掌握的题再答错，重新回到错题本', () => {
  const { dir, state } = initState();
  const stem = '掌握后再错：出版物包括哪些？';
  recordRound(dir, state, [question({ stem, userAnswer: ['A'] })]);
  recordRound(dir, state, [question({ stem })]);
  recordRound(dir, state, [question({ stem })]);
  const key = Object.keys(readState(state).cards)[0];
  assert.ok(readState(state).cards[key].masteredAt);

  const r = recordRound(dir, state, [question({ stem, userAnswer: ['A'] })]);
  const card = readState(state).cards[key];
  assert.equal(card.masteredAt, null);
  assert.equal(card.wrongCount, 2);
  assert.equal(card.sm2.repetitions, 0);
  assert.equal(r.wrongBook.openCount, 1);
});

test('plan：到期错题出现在 dueReviews 与 focus 里', () => {
  const { dir, state } = initState();
  recordRound(dir, state, [question({ stem: '到期复习测试题', userAnswer: ['A'] })]);
  // 把到期日改到昨天，模拟隔天回来复习
  const st = readState(state);
  const key = Object.keys(st.cards)[0];
  st.cards[key].sm2.due = todayPlus(-1);
  fs.writeFileSync(state, `${JSON.stringify(st, null, 2)}\n`, 'utf8');

  const plan = runJSON(['plan', '--state', state]);
  assert.equal(plan.dueReviews.length, 1);
  assert.equal(plan.dueReviews[0].key, key);
  assert.equal(plan.dueReviews[0].due, todayPlus(-1));
  assert.equal(plan.dueReviews[0].overdueDays, 1);
  assert.equal(plan.scope.focus[0].priority, 1);
  assert.equal(plan.scope.focus[0].topic, 'ch01-01');
  assert.match(plan.scope.focus[0].why, /到期复习/);
});

test('范围校验：大纲外的考点被拒绝，状态不变', () => {
  const { dir, state } = initState();
  const before = fs.readFileSync(state, 'utf8');
  const file = writeRound(dir, {
    questions: [question({ stem: '范围外题目', topic: 'ch99-99' })],
  });
  const r = run(['record', '--state', state, '--round', file]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /范围/);
  assert.equal(fs.readFileSync(state, 'utf8'), before, '被拒绝的轮次不能改状态');
});

test('双遍校验：verified 不是 true 就拒绝，--allow-unverified 才放行', () => {
  const { dir, state } = initState();
  const file = writeRound(dir, { questions: [question({ stem: '未验证题目', verified: false })] });
  const rejected = run(['record', '--state', state, '--round', file]);
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /双遍校验/);

  const noFlag = question({ stem: '缺 verified 字段' });
  delete noFlag.verified;
  const missing = writeRound(dir, { questions: [noFlag] });
  const rejected2 = run(['record', '--state', state, '--round', missing]);
  assert.equal(rejected2.status, 2);

  const allowed = run(['record', '--state', state, '--round', file, '--allow-unverified']);
  assert.equal(allowed.status, 0);
  assert.equal(readState(state).rounds.length, 1);
});

test('考点可以写考点名，自动解析成考点 id', () => {
  const { dir, state } = initState();
  const r = recordRound(dir, state, [question({ stem: '按考点名记录', topic: '出版物及其种类' })]);
  assert.equal(r.round, 1);
  const round = readState(state).rounds[0];
  assert.equal(round.questions[0].topic, 'ch01-02');
  assert.equal(round.questions[0].topicName, '出版物及其种类');
});

test('多选：严格模式漏选不得分，宽松模式给部分分', () => {
  const { dir, state } = initState();
  const multi = question({
    stem: '多选部分分测试：出版物包括哪些？',
    type: 'multiple',
    options: [
      { key: 'A', text: '图书' },
      { key: 'B', text: '期刊' },
      { key: 'C', text: '电影' },
    ],
    answer: ['A', 'B'],
    userAnswer: ['A'],
  });

  const strict = recordRound(dir, state, [multi]);
  assert.equal(strict.scoreSum, 0);
  assert.equal(strict.correctCount, 0);
  assert.equal(strict.strictScoring, true);

  runJSON(['config', '--state', state, '--strict', 'false']);
  const loose = recordRound(dir, state, [multi]);
  assert.equal(loose.strictScoring, false);
  assert.equal(loose.scoreSum, 0.5);
  assert.equal(loose.correctCount, 0);

  const stats = runJSON(['stats', '--state', state]);
  assert.equal(stats.accuracy, 0, '整题正确率仍按全对计算');
  assert.equal(stats.scoreRate, 0.25, '(0 + 0.5) / 2');
});

test('考点统计：attempts/correct/wrong 累加，stats 按薄弱度排序', () => {
  const { dir, state } = initState();
  recordRound(dir, state, [
    question({ stem: '考点统计 A1', topic: 'ch01-01', userAnswer: ['A'] }),
    question({ stem: '考点统计 B1', topic: 'ch01-02' }),
    question({ stem: '考点统计 B2', topic: 'ch01-02' }),
  ]);
  const stats = runJSON(['stats', '--state', state]);
  const ch0101 = stats.topics.find((t) => t.topic === 'ch01-01');
  const ch0102 = stats.topics.find((t) => t.topic === 'ch01-02');
  assert.equal(ch0101.attempts, 1);
  assert.equal(ch0101.wrong, 1);
  assert.equal(ch0101.errorRate, 1);
  assert.equal(ch0102.attempts, 2);
  assert.equal(ch0102.correct, 2);
  assert.equal(ch0102.errorRate, 0);
  assert.equal(stats.topics[0].topic, 'ch01-01', '错题率最高的排最前');
  assert.equal(stats.rounds, 1);
  assert.equal(stats.questions, 3);
  assert.equal(stats.correct, 2);
});

test('自定义考试无大纲时是开放范围，新考点自动进大纲', () => {
  const { dir, state } = initState('custom', ['--name', '自定义测试']);
  assert.equal(readState(state).exam.outlineLocked, false);
  const r = recordRound(dir, state, [question({ stem: '自定义考题', topic: '自定义考点A' })]);
  assert.equal(r.round, 1);
  const st = readState(state);
  assert.equal(st.outline.length, 1);
  assert.equal(st.outline[0].id, '自定义考点A');
  const plan = runJSON(['plan', '--state', state]);
  assert.equal(plan.scope.locked, false);
  assert.equal(plan.scope.topicCount, 1);
});

test('record 接受 @文件 与直接 JSON 两种 --round 写法', () => {
  const { dir, state } = initState();
  const file = writeRound(dir, { questions: [question({ stem: '@文件写法测试' })] });
  const viaFile = runJSON(['record', '--state', state, '--round', `@${file}`]);
  assert.equal(viaFile.round, 1);

  const inline = JSON.stringify({ questions: [question({ stem: '直接 JSON 写法测试' })] });
  const viaInline = runJSON(['record', '--state', state, '--round', inline]);
  assert.equal(viaInline.round, 2);
});

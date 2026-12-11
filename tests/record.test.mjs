/** record：错题本、SM-2 复习日期、考点统计、宽松模式、plan 的聚焦顺序 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runJSON, readState, initState, recordRound, question, todayPlus } from './helpers.mjs';

test('答错建卡，SM-2 次日复习；连对两次后掌握并移出错题本', () => {
  const { dir, state } = initState();
  const stem = '错题本测试：（ ）是出版活动的中心环节。';
  const r1 = recordRound(dir, state, [question({ stem, userAnswer: ['A'] })]);
  assert.equal(r1.correctCount, 0);
  assert.equal(r1.wrongBook.created.length, 1);
  const key = r1.wrongBook.created[0];

  let card = readState(state).cards[key];
  assert.equal(card.stem, stem);
  assert.equal(card.point, 'ch01-01');
  assert.equal(card.section, 'ch01');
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
  const stem = '掌握后再错：（ ）是出版活动的中心环节。';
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

test('plan：到期错题优先级最高，进入 focus 与 dueReviews', () => {
  const { dir, state } = initState();
  recordRound(dir, state, [question({ stem: '到期复习测试题：……', userAnswer: ['A'] })]);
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
  assert.equal(plan.focus.points[0].priority, 1);
  assert.equal(plan.focus.points[0].point, 'ch01-01');
  assert.match(plan.focus.points[0].why, /到期复习/);
  assert.ok(plan.focus.sections.includes('ch01'));
});

test('plan：weak 点在未覆盖点之前（priority 2 排在 3 前面）', () => {
  const { dir, state } = initState();
  recordRound(dir, state, [question({ stem: '薄弱点测试：……', point: 'ch02-01', userAnswer: ['A'] })]);
  const plan = runJSON(['plan', '--state', state]);
  const weak = plan.focus.points.find((p) => p.point === 'ch02-01');
  const uncovered = plan.focus.points.find((p) => p.priority === 3);
  assert.equal(weak.priority, 2);
  assert.ok(uncovered, '未覆盖点应出现在 focus 里');
  assert.ok(plan.focus.points.indexOf(weak) < plan.focus.points.indexOf(uncovered));
});

test('多选：严格模式漏选不得分，宽松模式给部分分', () => {
  const { dir, state } = initState();
  const multi = question({
    stem: '多选部分分测试：（ ）属于出版物。',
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
  assert.equal(stats.scoreRate, 0.25);
});

test('考点与 section 统计：累加并按薄弱度排序', () => {
  const { dir, state } = initState();
  recordRound(dir, state, [
    question({ stem: '考点统计 A1：……', point: 'ch01-01', userAnswer: ['A'] }),
    question({ stem: '考点统计 B1：……', point: 'ch01-02' }),
    question({ stem: '考点统计 B2：……', point: 'ch01-02' }),
  ]);
  const stats = runJSON(['stats', '--state', state]);
  const ch0101 = stats.points.find((p) => p.point === 'ch01-01');
  const ch0102 = stats.points.find((p) => p.point === 'ch01-02');
  assert.equal(ch0101.attempts, 1);
  assert.equal(ch0101.wrong, 1);
  assert.equal(ch0101.errorRate, 1);
  assert.equal(ch0102.attempts, 2);
  assert.equal(ch0102.correct, 2);
  assert.equal(ch0102.errorRate, 0);
  assert.equal(stats.points[0].point, 'ch01-01', '错题率最高的排最前');
  assert.equal(stats.rounds, 1);
  assert.equal(stats.questions, 3);
  assert.equal(stats.correct, 2);
  const ch01 = stats.sections.find((s) => s.section === 'ch01');
  assert.equal(ch01.attempts, 3);
  assert.equal(ch01.wrong, 1);
  assert.equal(stats.sections[0].section, 'ch01', 'section 也按错题率排序');
});

test('record：一轮结果写进 round 历史，含题型与考点标签', () => {
  const { dir, state } = initState();
  const r = recordRound(dir, state, [
    question({ stem: '历史测试 1：……' }),
    question({
      stem: '历史测试 2：……',
      type: 'multiple',
      options: [
        { key: 'A', text: '甲' },
        { key: 'B', text: '乙' },
        { key: 'C', text: '丙' },
      ],
      answer: ['A', 'B'],
      userAnswer: ['A', 'B'],
      point: 'ch01-02',
    }),
  ]);
  assert.equal(r.round, 1);
  assert.deepEqual(r.types, [
    { type: 'single', count: 1 },
    { type: 'multiple', count: 1 },
  ]);
  const round = readState(state).rounds[0];
  assert.deepEqual(round.points, ['ch01-01', 'ch01-02']);
  assert.deepEqual(round.sections, ['ch01']);
  assert.equal(round.questions.length, 2);
  assert.equal(round.questions[0].verified, true);
  assert.equal(round.strictScoring, true);
});

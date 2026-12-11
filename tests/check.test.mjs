/** check：一轮题目的校验与拒收（范围锁、双遍校验、答案自洽、题干重复） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run, runJSON, initState, writeRound, question, readState } from './helpers.mjs';

/** 把若干题目写成一轮文件并跑 check，返回 { status, out } */
function check(questions, options = {}) {
  const { dir, state } = options.ctx ?? initState(options.deck ?? 'publishing-basic');
  const payload = Array.isArray(questions) ? { questions } : questions;
  const file = writeRound(dir, payload);
  const result = run(['check', '--state', state, '--round', file]);
  return { ...result, out: JSON.parse(result.stdout), state, dir };
}

test('check：合格的一轮 ok 为 true，且不改状态文件', () => {
  const ctx = initState();
  const before = fs.readFileSync(ctx.state, 'utf8');
  const { status, out } = check(
    [question(), question({ stem: '第二题：（ ）是出版活动的中心环节。' })],
    { ctx },
  );
  assert.equal(status, 0);
  assert.equal(out.ok, true);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.warnings, []);
  assert.equal(out.questionCount, 2);
  assert.deepEqual(out.points, ['ch01-01']);
  assert.deepEqual(out.types, [{ type: 'single', count: 2 }]);
  assert.equal(fs.readFileSync(ctx.state, 'utf8'), before, 'check 必须只读');
});

test('check：越界考点被拒收（POINT_OUT_OF_DECK，exit 2）', () => {
  const { status, out } = check([question({ stem: '越界题：……', point: 'ch99-99' })]);
  assert.equal(status, 2);
  assert.equal(out.ok, false);
  const codes = out.problems.map((p) => p.code);
  assert.ok(codes.includes('POINT_OUT_OF_DECK'));
});

test('check：未通过双遍校验被拒收（UNVERIFIED）', () => {
  const noFlag = question({ stem: '未验证题：……' });
  delete noFlag.verified;
  const { status, out } = check([noFlag]);
  assert.equal(status, 2);
  assert.ok(out.problems.some((p) => p.code === 'UNVERIFIED'));
});

test('check：缺答案、答案不在选项里都被逐条列出', () => {
  const missingAnswer = question({ stem: '缺答案题：……', answer: [] });
  const badAnswer = question({ stem: '答案不在选项题：……', answer: ['D'] });
  const { status, out } = check([missingAnswer, badAnswer]);
  assert.equal(status, 2);
  const codes = out.problems.map((p) => p.code);
  assert.ok(codes.includes('MISSING_ANSWER'));
  assert.ok(codes.includes('ANSWER_NOT_IN_OPTIONS'));
  assert.equal(out.problems[0].index, 1);
  assert.equal(out.problems.find((p) => p.code === 'ANSWER_NOT_IN_OPTIONS').index, 2);
});

test('check：同一轮题干重复被拒收（会撞同一张错题卡）', () => {
  const { status, out } = check([question({ stem: '重复题干：……' }), question({ stem: '重复题干：……' })]);
  assert.equal(status, 2);
  assert.ok(out.problems.some((p) => p.code === 'DUPLICATE_STEM'));
});

test('check：round 序号与状态不一致被拒收', () => {
  const { status, out } = check({ round: 9, questions: [question()] });
  assert.equal(status, 2);
  assert.ok(out.problems.some((p) => p.code === 'ROUND_MISMATCH'));
});

test('check：空的 questions 被拒收', () => {
  const { status, out } = check({ questions: [] });
  assert.equal(status, 2);
  assert.ok(out.problems.some((p) => p.code === 'NO_QUESTIONS'));
});

test('check：题型不在 deck 列表里只警告，不阻断', () => {
  const { status, out } = check(
    [
      question({ stem: '题型测试：……', type: 'multiple', point: 'n3-v-01' }),
    ],
    { deck: 'japanese-n3-vocab' },
  );
  assert.equal(status, 0);
  assert.equal(out.ok, true);
  assert.equal(out.warnings.length, 1);
  assert.equal(out.warnings[0].code, 'TYPE_NOT_IN_DECK');
});

test('record：校验不通过时打印 problems 并 exit 2，状态不变', () => {
  const ctx = initState();
  const before = fs.readFileSync(ctx.state, 'utf8');
  const file = writeRound(ctx.dir, {
    questions: [question({ stem: '未验证：……', verified: false })],
  });
  const result = run(['record', '--state', ctx.state, '--round', file]);
  assert.equal(result.status, 2);
  const out = JSON.parse(result.stdout);
  assert.equal(out.recorded, false);
  assert.ok(out.problems.length > 0);
  assert.equal(fs.readFileSync(ctx.state, 'utf8'), before, '被拒的一轮不能改状态');
  assert.equal(readState(ctx.state).rounds.length, 0);
});

test('check：考点也可以写考点名，解析成 id', () => {
  const { status, out } = check([question({ stem: '按考点名：……', point: '出版的概念与构成要素' })]);
  assert.equal(status, 0);
  assert.deepEqual(out.points, ['ch01-01']);
});

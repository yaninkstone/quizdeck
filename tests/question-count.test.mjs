/** 题量单向递增规则：100% 正确 +1；否则不变；不低于 1；不设上限 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, runJSON, initState, recordRound, allCorrect, question } from './helpers.mjs';

test('满分：10 → 11 → 12', () => {
  const { dir, state } = initState();
  const r1 = recordRound(dir, state, allCorrect(10, 'R1'));
  assert.equal(r1.questionCount, 10);
  assert.equal(r1.correctCount, 10);
  assert.equal(r1.fullMarks, true);
  assert.equal(r1.questionCountChange.previous, 10);
  assert.equal(r1.questionCountChange.next, 11);
  assert.equal(runJSON(['plan', '--state', state]).questionCount, 11);

  const r2 = recordRound(dir, state, allCorrect(11, 'R2'));
  assert.equal(r2.questionCountChange.next, 12);
  assert.equal(runJSON(['plan', '--state', state]).questionCount, 12);
});

test('未满分：题量不变，不下降', () => {
  const { dir, state } = initState();
  recordRound(dir, state, allCorrect(10, 'R1')); // 10 → 11
  const round2 = allCorrect(11, 'R2');
  round2[0].userAnswer = ['A']; // 错一题
  const r2 = recordRound(dir, state, round2);
  assert.equal(r2.fullMarks, false);
  assert.equal(r2.correctCount, 10);
  assert.equal(r2.questionCountChange.previous, 11);
  assert.equal(r2.questionCountChange.next, 11);

  // 再录一轮全错，仍然停在 11（单向：只升不降）
  const round3 = allCorrect(11, 'R3').map((q) => ({ ...q, userAnswer: ['A'] }));
  const r3 = recordRound(dir, state, round3);
  assert.equal(r3.correctCount, 0);
  assert.equal(r3.questionCountChange.next, 11);
  assert.equal(runJSON(['plan', '--state', state]).questionCount, 11);
});

test('下限 1：题量到 1 后不降，答对才升到 2', () => {
  const { dir, state } = initState();
  runJSON(['config', '--state', state, '--questions', '1']);
  const wrong = recordRound(dir, state, [question({ stem: '下限测试：第 1 次', userAnswer: ['A'] })]);
  assert.equal(wrong.questionCountChange.previous, 1);
  assert.equal(wrong.questionCountChange.next, 1);
  const right = recordRound(dir, state, [question({ stem: '下限测试：第 2 次' })]);
  assert.equal(right.questionCountChange.next, 2);
});

test('轮次序号不一致时拒绝（防止同一轮记两次）', () => {
  const { dir, state } = initState();
  recordRound(dir, state, allCorrect(1, 'D1'));
  const dup = path.join(dir, 'dup.json');
  fs.writeFileSync(dup, JSON.stringify({ round: 1, questions: allCorrect(1, 'D2') }), 'utf8');
  const r = run(['record', '--state', state, '--round', dup]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /ROUND_MISMATCH/);
  assert.equal(runJSON(['plan', '--state', state]).roundNumber, 2);
});

test('日语 deck 也遵守同一套题量规则', () => {
  const { dir, state } = initState('japanese-n3-vocab', ['--baseline', '2']);
  const r = recordRound(dir, state, [
    question({ stem: '日语题 1：（ ）是……', point: 'n3-v-01' }),
    question({ stem: '日语题 2：（ ）是……', point: 'n3-g-01' }),
  ]);
  assert.equal(r.fullMarks, true);
  assert.equal(r.questionCountChange.next, 3);
});

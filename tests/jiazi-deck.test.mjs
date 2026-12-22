/** 内置 deck jiazi-zonghe：decks 能列出，init 能建状态 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runJSON, initState, readState } from './helpers.mjs';

test('内置 deck jiazi-zonghe：decks 列出 id 且 init 成功', () => {
  const data = runJSON(['decks']);
  const listed = data.decks.find((d) => d.id === 'jiazi-zonghe');
  assert.ok(listed, 'decks 必须列出 jiazi-zonghe');
  assert.equal(listed.sections, 5);
  assert.equal(listed.points, 48);
  assert.deepEqual(listed.questionTypes, ['single']);

  const { state } = initState('jiazi-zonghe');
  const st = readState(state);
  assert.equal(st.deck.id, 'jiazi-zonghe');
  assert.equal(st.deck.title, '教师资格考试·综合素质（中小学通用）');
  assert.equal(st.deck.sections.length, 5);
  assert.equal(Object.keys(st.points).length, 48);
  assert.deepEqual(st.settings.questionTypes, ['single']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterviewStore } from '../server/interviews.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE questions (id TEXT PRIMARY KEY); INSERT INTO questions VALUES ('one'), ('two');");
  return { db, store: createInterviewStore(db) };
}
const opening = { text: '能举个例子吗？', source: 'live' };

test('new chats preserve earlier sessions and their original answers', t => {
  const { store } = setup(t);
  const first = store.create('one', '第一个回答', opening);
  const second = store.create('one', '修改后的回答', { text: '有什么边界条件？', source: 'mock' });
  assert.notEqual(first.id, second.id);
  assert.deepEqual(store.list('one').map(item => item.id), [second.id, first.id]);
  assert.equal(store.get('one', first.id).answer, '第一个回答');
  assert.deepEqual(store.get('one', first.id).messages, [{ role: 'assistant', ...opening }]);
  assert.equal(store.get('one', second.id).messages[0].source, 'mock');
});

test('sessions are scoped to their question', t => {
  const { store } = setup(t);
  const session = store.create('one', '我的回答', opening);
  assert.equal(store.get('two', session.id), undefined);
  assert.deepEqual(store.list('two'), []);
});

test('saving an exchange appends the candidate answer and next question together', t => {
  const { store } = setup(t);
  const session = store.create('one', '我的回答', opening);
  const saved = store.append(session, '这是一个例子。', { text: '这个例子何时会失效？', source: 'live' });
  assert.equal(saved.revision, 1);
  assert.equal(saved.answer, '我的回答');
  assert.deepEqual(saved.messages.map(message => message.role), ['assistant', 'user', 'assistant']);
  assert.equal(saved.messages[1].text, '这是一个例子。');
  assert.equal(saved.messages[2].text, '这个例子何时会失效？');
  assert.equal(store.list('one')[0].revision, 1);
});

test('concurrent replies cannot overwrite a newer exchange or save half a turn', t => {
  const { store } = setup(t);
  const session = store.create('one', '我的回答', opening);
  store.append(session, '第一窗口的回答', { text: '第一窗口的追问', source: 'live' });
  assert.equal(store.append(session, '另一个窗口的回答', { text: '不应覆盖的追问', source: 'live' }), undefined);
  const saved = store.get('one', session.id);
  assert.equal(saved.revision, 1);
  assert.equal(saved.messages.length, 3);
  assert.equal(saved.messages[1].text, '第一窗口的回答');
});

test('initializing the store again preserves existing interview records', t => {
  const { db, store } = setup(t);
  const session = store.create('one', '已有的回答', opening);
  const reopened = createInterviewStore(db);
  assert.deepEqual(reopened.get('one', session.id), session);
});

test('marks historical incomplete questions and repairs just the last question', t => {
  const { store } = setup(t);
  const session = store.create('one', '原始回答', { text: '追问：**如果 prompt 没有 JSON（比如只写了', source: 'live' });
  assert.equal(session.needsRegeneration, true);
  const repaired = store.replaceLast(session, { text: '如果 prompt 没有 JSON 字样，会发生什么？', source: 'live' });
  assert.equal(repaired.needsRegeneration, false);
  assert.equal(repaired.messages.length, 1);
  assert.equal(repaired.revision, 1);
  assert.equal(repaired.turns, 0);
  assert.equal(store.list('one')[0].turns, 0);
});

test('regeneration preserves prior answers, drafts outside storage, and actual turn count', t => {
  const { store } = setup(t);
  const initial = store.create('one', '原始回答', opening);
  const session = store.append(initial, '已提交的回答', { text: '比如只写了', source: 'live' });
  const repaired = store.replaceLast(session, { text: '请解释这个边界情况会如何处理？', source: 'live' });
  assert.deepEqual(repaired.messages.slice(0, -1), session.messages.slice(0, -1));
  assert.equal(repaired.answer, '原始回答');
  assert.equal(repaired.revision, 2);
  assert.equal(repaired.turns, 1);
  assert.equal(store.list('one')[0].turns, 1);
  assert.equal(store.replaceLast(session, opening), undefined, 'A stale regeneration must not overwrite a newer question');
});

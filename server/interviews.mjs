import { randomUUID } from 'node:crypto';
import { isCompleteInterviewReply } from './response-validation.mjs';

export function createInterviewStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_sessions (
      seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
      questionId TEXT NOT NULL REFERENCES questions(id),
      answer TEXT NOT NULL, messages TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS interview_sessions_question ON interview_sessions(questionId, seq);
  `);
  const list = db.prepare('SELECT id, createdAt, updatedAt, revision, CAST((json_array_length(messages)-1)/2 AS INTEGER) AS turns FROM interview_sessions WHERE questionId=? ORDER BY seq DESC');
  const select = db.prepare('SELECT id, questionId, answer, messages, revision, createdAt, updatedAt FROM interview_sessions WHERE questionId=? AND id=?');
  const insert = db.prepare('INSERT INTO interview_sessions (id, questionId, answer, messages, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE interview_sessions SET messages=?, revision=revision+1, updatedAt=? WHERE questionId=? AND id=? AND revision=?');

  function get(questionId, id) {
    const row = select.get(questionId, id);
    if (!row) return undefined;
    const messages = JSON.parse(row.messages);
    return { ...row, messages, turns: Math.floor((messages.length - 1) / 2), needsRegeneration: !isCompleteInterviewReply(messages.at(-1)?.text) };
  }

  return {
    list: questionId => list.all(questionId),
    get,
    create(questionId, answer, reply) {
      const id = randomUUID();
      const now = Date.now();
      insert.run(id, questionId, answer, JSON.stringify([{ role: 'assistant', ...reply }]), now, now);
      return get(questionId, id);
    },
    append(session, message, reply) {
      const messages = [...session.messages, { role: 'user', text: message }, { role: 'assistant', ...reply }];
      const result = update.run(JSON.stringify(messages), Date.now(), session.questionId, session.id, session.revision);
      return result.changes ? get(session.questionId, session.id) : undefined;
    },
    replaceLast(session, reply) {
      const messages = [...session.messages.slice(0, -1), { role: 'assistant', ...reply }];
      const result = update.run(JSON.stringify(messages), Date.now(), session.questionId, session.id, session.revision);
      return result.changes ? get(session.questionId, session.id) : undefined;
    },
  };
}

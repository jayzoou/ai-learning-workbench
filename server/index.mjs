import { createServer } from 'node:http';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve, extname, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { questions } from './seed.mjs';
import { readConfig } from './config.mjs';
import { createTutor, tutorMode } from './tutor.mjs';
import { createInterviewStore } from './interviews.mjs';

const config = readConfig(process.env);
const isDev = process.argv.includes('--dev');
const host = '127.0.0.1';
const preferredPort = Number(process.env.PORT ?? 5174);
if (!Number.isInteger(preferredPort) || preferredPort < 0 || preferredPort > 65535) {
  console.error('PORT 必须是 0 到 65535 之间的整数。');
  process.exit(1);
}
const askTutor = createTutor(config);

const root = resolve(import.meta.dirname, '..');
const dataDir = process.env.WORKBENCH_DATA_DIR || resolve(root, 'data');
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'workbench.sqlite'));
const defaultSubjectId = 'frontend-ai';
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS subjects (
    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
  );
  CREATE TABLE IF NOT EXISTS questions (
    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, payload TEXT NOT NULL,
    subjectId TEXT NOT NULL REFERENCES subjects(id),
    answer TEXT NOT NULL DEFAULT '', reviewAt INTEGER,
    assistant TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE IF NOT EXISTS review_attempts (
    id INTEGER PRIMARY KEY, questionId TEXT NOT NULL, answer TEXT NOT NULL,
    needsPractice INTEGER NOT NULL, createdAt INTEGER NOT NULL
  );
`);
db.prepare('INSERT OR IGNORE INTO subjects (id, name) VALUES (?, ?)').run(defaultSubjectId, '前端转 AI');
if (!db.prepare('PRAGMA table_info(questions)').all().some(column => column.name === 'subjectId')) {
  db.exec('ALTER TABLE questions ADD COLUMN subjectId TEXT REFERENCES subjects(id)');
  db.prepare('UPDATE questions SET subjectId=? WHERE subjectId IS NULL').run(defaultSubjectId);
}
const insert = db.prepare('INSERT INTO questions (id, payload, subjectId) VALUES (?, ?, ?)');
const seed = db.prepare('INSERT INTO questions (id, payload, subjectId) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING');
for (const question of questions) seed.run(question.id, JSON.stringify(question), defaultSubjectId);
db.exec('COMMIT');
const interviews = createInterviewStore(db);

const listSubjects = db.prepare('SELECT id, name FROM subjects ORDER BY seq');
const selectSubject = db.prepare('SELECT id FROM subjects WHERE id=?');
const insertSubject = db.prepare('INSERT INTO subjects (id, name) VALUES (?, ?) ON CONFLICT(name) DO NOTHING');
const select = db.prepare('SELECT * FROM questions WHERE id = ?');
const list = db.prepare('SELECT * FROM questions ORDER BY seq');
const update = db.prepare('UPDATE questions SET answer=?, reviewAt=? WHERE id=?');
const updateTitle = db.prepare("UPDATE questions SET payload=json_set(payload, '$.title', ?) WHERE id=?");
const saveAssistant = db.prepare('UPDATE questions SET assistant=? WHERE id=?');
const saveAttempt = db.prepare('INSERT INTO review_attempts (questionId, answer, needsPractice, createdAt) VALUES (?, ?, ?, ?)');
const dayMs = 24 * 60 * 60 * 1000;
function readAssistant(raw) {
  return Object.fromEntries(Object.entries(JSON.parse(raw)).map(([mode, feedback]) => [
    mode, typeof feedback === 'string' ? { text: feedback, source: 'previous' } : feedback,
  ]));
}

function item(row) {
  const { payload, subjectId, answer, reviewAt, assistant } = row;
  return { ...JSON.parse(payload), subjectId, answer, reviewAt, assistant: readAssistant(assistant) };
}

function respond(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 96_000) throw Object.assign(new Error('提交内容太长。'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Return the same client error for malformed JSON and unsupported shapes.
  }
  throw Object.assign(new Error('提交内容格式有误。'), { status: 400 });
}

async function api(req, res, pathname) {
  if (pathname === '/api/workbench' && req.method === 'GET') {
    return respond(res, 200, { subjects: listSubjects.all(), questions: list.all().map(item), aiMode: config.AI_MODE });
  }
  if (req.method !== 'GET' && !req.headers['content-type']?.startsWith('application/json')) {
    return respond(res, 415, { error: '请提交 JSON。' });
  }
  if (pathname === '/api/subjects' && req.method === 'POST') {
    const { name } = await readBody(req);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
      return respond(res, 400, { error: '请输入 1–40 个字符的科目名称。' });
    }
    const subject = { id: randomUUID(), name: name.trim() };
    if (insertSubject.run(subject.id, subject.name).changes === 0) {
      return respond(res, 409, { error: '已有同名科目，请使用其他名称。' });
    }
    return respond(res, 201, { subject });
  }
  if (pathname === '/api/questions' && req.method === 'POST') {
    const { titles, source, day, subjectId = defaultSubjectId } = await readBody(req);
    if (typeof subjectId !== 'string' || !selectSubject.get(subjectId)) {
      return respond(res, 400, { error: '请先选择一个有效的科目。' });
    }
    if (!Array.isArray(titles) || titles.length < 1 || titles.length > 30 ||
        !titles.every(title => typeof title === 'string' && title.trim() && title.length <= 250) ||
        typeof day !== 'string' || !day.trim() || day.length > 40 ||
        typeof source !== 'string' || source.length > 2000 ||
        (source && !/^https?:\/\//i.test(source))) {
      return respond(res, 400, { error: '请填写学习分组、有效的资料链接和 1–30 道问题。' });
    }
    db.exec('BEGIN');
    try {
      const added = titles.map(title => {
        const question = { id: randomUUID(), day: day.trim(), topic: '自定义问题', title: title.trim(), detail: '', source };
        insert.run(question.id, JSON.stringify(question), subjectId);
        return item(select.get(question.id));
      });
      db.exec('COMMIT');
      return respond(res, 201, { questions: added });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const match = pathname.match(/^\/api\/questions\/([a-z\d-]+)(?:\/(review|assist|follow-up|interviews))?(?:\/([a-z\d-]+))?(?:\/(regenerate))?$/);
  if (!match) return respond(res, 404, { error: '找不到这个接口。' });
  const [, id, action, sessionId, interviewAction] = match;
  if (sessionId && action !== 'interviews') return respond(res, 404, { error: '找不到这个接口。' });
  if (interviewAction && (action !== 'interviews' || !sessionId)) return respond(res, 404, { error: '找不到这个接口。' });
  const row = select.get(id);
  if (!row) return respond(res, 404, { error: '找不到这道题。' });

  if (action === 'interviews') {
    const regenerating = interviewAction === 'regenerate';
    const session = sessionId ? interviews.get(id, sessionId) : undefined;
    if (sessionId && !session) return respond(res, 404, { error: '找不到这次面试聊天。' });
    if (regenerating && req.method !== 'POST') return respond(res, 405, { error: '该操作暂不可用。' });
    if (req.method === 'GET') {
      return respond(res, 200, session ? { session } : { sessions: interviews.list(id) });
    }
    if (req.method !== 'POST') return respond(res, 405, { error: '该操作暂不可用。' });
    const body = await readBody(req);
    const answer = session ? session.answer : body.answer;
    const message = regenerating ? session.messages.at(-2)?.text : typeof body.message === 'string' ? body.message.trim() : '';
    if (!session && (typeof answer !== 'string' || !answer.trim() || answer.length > 16000)) {
      return respond(res, 400, { error: '先写下自己的回答，再开始面试追问（最多 16000 字）。' });
    }
    if (session && !regenerating && (!message || body.message.length > 8000)) {
      return respond(res, 400, { error: '请填写 1–8000 字的回答。' });
    }
    if (session && (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0)) {
      return respond(res, 400, { error: '聊天记录已失效，请刷新记录后继续。' });
    }
    if (session && body.expectedRevision !== session.revision) {
      return respond(res, 409, { error: '这次聊天已有新消息，请刷新记录后继续。' });
    }
    if (session && !regenerating && session.needsRegeneration) {
      return respond(res, 409, { error: '当前追问可能未生成完整，请先重新生成追问。' });
    }
    const controller = new AbortController();
    const onDisconnect = () => controller.abort();
    res.once('close', onDisconnect);
    try {
      const history = regenerating ? session.messages.slice(0, -2) : session?.messages;
      const context = history?.length ? { kind: 'interview', messages: history, message } : undefined;
      const reply = await askTutor(item(row), 'interview', answer, controller.signal, context);
      if (res.destroyed || controller.signal.aborted) return;
      const saved = regenerating ? interviews.replaceLast(session, reply) : session ? interviews.append(session, message, reply) : interviews.create(id, answer, reply);
      if (!saved) return respond(res, 409, { error: '这次聊天已有新消息，请刷新记录后继续。' });
      return respond(res, session ? 200 : 201, { session: saved, sessions: interviews.list(id) });
    } finally {
      res.off('close', onDisconnect);
    }
  }

  if (!action && req.method === 'PATCH') {
    const { title } = await readBody(req);
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 250) {
      return respond(res, 400, { error: '问题标题不能为空，且不能超过 250 个字符。' });
    }
    updateTitle.run(title.trim(), id);
    return respond(res, 200, { question: item(select.get(id)) });
  }

  if (!action && req.method === 'PUT') {
    const { answer, schedule } = await readBody(req);
    if (typeof answer !== 'string' || answer.length > 16000) {
      return respond(res, 400, { error: '答案格式不正确或超过长度限制。' });
    }
    if (schedule && !answer.trim()) return respond(res, 400, { error: '先写下自己的答案，再安排复习。' });
    update.run(answer, schedule ? row.reviewAt ?? Date.now() + dayMs : row.reviewAt, id);
    return respond(res, 200, { question: item(select.get(id)) });
  }

  if (action === 'review' && req.method === 'POST') {
    const { answer, needsPractice } = await readBody(req);
    if (row.reviewAt === null || typeof answer !== 'string' || !answer.trim() ||
        answer.length > 16000 || typeof needsPractice !== 'boolean') {
      return respond(res, 400, { error: '先填写本次复习答案。' });
    }
    const now = Date.now();
    db.exec('BEGIN');
    try {
      saveAttempt.run(id, answer, Number(needsPractice), now);
      db.prepare('UPDATE questions SET reviewAt=? WHERE id=?').run(now + dayMs * (needsPractice ? 1 : 3), id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return respond(res, 200, { question: item(select.get(id)) });
  }

  if ((action === 'assist' || action === 'follow-up') && req.method === 'POST') {
    const isFollowUp = action === 'follow-up';
    const { mode, draft, message, expectedTurns } = await readBody(req);
    const parsedMode = tutorMode.safeParse(mode);
    if (typeof draft !== 'string' || draft.length > 16000 ||
        (!isFollowUp && (!parsedMode.success || (mode === 'check' && !draft.trim())))) {
      return respond(res, 400, { error: '请确认辅助方式和答案内容。' });
    }

    const feedbackMode = isFollowUp ? 'explain' : mode;
    const previous = readAssistant(select.get(id).assistant)[feedbackMode];
    const turns = previous?.turns ?? [];
    if (isFollowUp) {
      if (typeof message !== 'string' || !message.trim() || message.length > 2000 ||
          !Number.isSafeInteger(expectedTurns) || expectedTurns < 0) {
        return respond(res, 400, { error: '请输入 1–2000 个字符的追问。' });
      }
      if (!previous) return respond(res, 409, { error: '先获取 AI 解答，再发起追问。' });
      if (expectedTurns !== turns.length) {
        return respond(res, 409, { error: '追问记录已更新，刷新后可继续。' });
      }
    } else if (feedbackMode === 'explain' && turns.length > 0) {
      return respond(res, 409, { error: '这条解答已有追问记录，可以继续追问。' });
    }

    const controller = new AbortController();
    const onDisconnect = () => controller.abort();
    res.once('close', onDisconnect);
    try {
      const conversation = isFollowUp ? { explanation: previous.text, turns, message: message.trim() } : undefined;
      const reply = await askTutor(item(row), feedbackMode, draft, controller.signal, conversation);
      if (res.destroyed || controller.signal.aborted) return;
      const assistant = readAssistant(select.get(id).assistant);
      if (feedbackMode === 'explain' && JSON.stringify(assistant.explain) !== JSON.stringify(previous)) {
        return respond(res, 409, { error: '解答或追问记录已更新，刷新后可继续。' });
      }
      assistant[feedbackMode] = isFollowUp
        ? { ...previous, turns: [...turns, { question: conversation.message, ...reply }] }
        : feedbackMode === 'check' ? { ...reply, checkedAnswer: draft } : reply;
      saveAssistant.run(JSON.stringify(assistant), id);
      return respond(res, 200, { assistant });
    } finally {
      res.off('close', onDisconnect);
    }
  }
  return respond(res, 405, { error: '该操作暂不可用。' });
}

const dist = resolve(root, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/api/')) return await api(req, res, pathname);
    if (vite) return vite.middlewares(req, res, () => respond(res, 404, { error: '找不到页面。' }));
    const file = resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(dist + sep) || !(await stat(file).catch(() => null))?.isFile()) {
      return respond(res, 404, { error: '找不到页面。请先运行 npm run build。' });
    }
    res.writeHead(200, { 'Content-Type': (types[extname(file)] || 'application/octet-stream') + (types[extname(file)] ? '; charset=utf-8' : '') });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (res.destroyed) return;
    if (error.status) return respond(res, error.status, { error: error.message, code: error.code });
    console.error(error);
    respond(res, 500, { error: '保存或读取失败，请稍后重试。' });
  }
});

const vite = isDev
  ? await import('vite').then(({ createServer: createVite }) =>
    createVite({ root, server: { middlewareMode: true, hmr: { server } } }))
  : null;

async function listen() {
  const lastPort = isDev && preferredPort !== 0 ? Math.min(preferredPort + 9, 65535) : preferredPort;
  for (let port = preferredPort; port <= lastPort; port++) {
    try {
      const listening = once(server, 'listening');
      server.listen(port, host);
      await listening;
      const actualPort = server.address().port;
      if (preferredPort !== 0 && actualPort !== preferredPort) {
        console.log(`端口 ${preferredPort} 已被占用，开发服务已切换到 ${actualPort}。`);
      }
      console.log(`学习工作台  http://${host}:${actualPort}`);
      return;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (port === lastPort) {
        const range = lastPort === preferredPort ? `${port}` : `${preferredPort}–${lastPort}`;
        throw new Error(`端口 ${range} 已被占用。请在 .env 中设置其他 PORT 后重试。`);
      }
    }
  }
}

try {
  await listen();
} catch (error) {
  console.error(`学习工作台启动失败：${error.message}`);
  await vite?.close();
  process.exitCode = 1;
}

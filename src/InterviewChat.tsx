import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { request, getError } from './api';
import { MarkdownContent } from './MarkdownContent';

type SessionSummary = { id: string; createdAt: number; updatedAt: number; revision: number; turns: number };
type InterviewSession = SessionSummary & {
  answer: string;
  needsRegeneration: boolean;
  messages: { role: 'user' | 'assistant'; text: string; source?: 'mock' | 'live' }[];
};
type ChatResult = { session: InterviewSession; sessions: SessionSummary[] };
const formatTime = (value: number) => new Intl.DateTimeFormat('zh-CN', {
  month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(value);

export function InterviewChat({ questionId, answer, open, disabled }: {
  questionId: string; answer: string; open: boolean; disabled: boolean;
}) {
  const id = useId();
  const basePath = `/api/questions/${questionId}/interviews`;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const initialized = useRef(false);
  const loadVersion = useRef(0);
  const messagesRef = useRef<HTMLOListElement>(null);
  const blocked = loading || busy || disabled;
  const draft = session ? drafts[session.id] ?? '' : '';

  useEffect(() => () => { loadVersion.current++; }, []);
  useEffect(() => {
    if (open && !initialized.current) {
      initialized.current = true;
      void refresh();
    }
  }, [open]);
  useEffect(() => {
    if (open && messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [open, session?.id, session?.revision]);

  async function refresh() {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    try {
      const result = await request<{ sessions: SessionSummary[] }>(basePath);
      const activeId = result.sessions.find(item => item.id === session?.id)?.id ?? result.sessions[0]?.id;
      const current = activeId ? (await request<{ session: InterviewSession }>(`${basePath}/${activeId}`)).session : null;
      if (version !== loadVersion.current) return;
      setSessions(result.sessions);
      setSession(current);
    } catch (failure) {
      if (version === loadVersion.current) setError(getError(failure));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  async function selectSession(sessionId: string) {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    try {
      const result = await request<{ session: InterviewSession }>(`${basePath}/${sessionId}`);
      if (version === loadVersion.current) setSession(result.session);
    } catch (failure) {
      if (version === loadVersion.current) setError(getError(failure));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  async function startChat() {
    if (blocked || !answer.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<ChatResult>(basePath, 'POST', { answer });
      setSessions(result.sessions);
      setSession(result.session);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function sendAnswer(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (blocked || !session || session.needsRegeneration || !message) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<ChatResult>(`${basePath}/${session.id}`, 'POST', { message, expectedRevision: session.revision });
      setSessions(result.sessions);
      setSession(result.session);
      setDrafts(previous => ({ ...previous, [session.id]: '' }));
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateQuestion() {
    if (blocked || !session) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<ChatResult>(`${basePath}/${session.id}/regenerate`, 'POST', { expectedRevision: session.revision });
      setSessions(result.sessions);
      setSession(result.session);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section className="interview-panel" id={`interview-panel-${questionId}`} aria-labelledby={`${id}-heading`} hidden={!open}>
    <div className="interview-toolbar">
      <div><h3 id={`${id}-heading`}>面试官追问</h3><p className="muted">每次一个问题，沿着你的回答继续深入。</p></div>
      <div className="actions">
        <button className="secondary" disabled={blocked} onClick={() => refresh()}>刷新记录</button>
        <button className="primary" disabled={blocked || !answer.trim()} onClick={startChat}>新开聊天</button>
      </div>
    </div>
    <p className="muted">新聊天使用「我的答案」中的当前回答，已有聊天保留开始时的回答。</p>
    {sessions.length > 0 && <>
      <label htmlFor={`${id}-sessions`}>聊天记录（{sessions.length}）</label>
      <select className="interview-select" id={`${id}-sessions`} value={session?.id ?? ''} disabled={blocked} onChange={event => selectSession(event.target.value)}>
        {!session && <option value="">请选择聊天</option>}
        {sessions.map((item, index) => <option key={item.id} value={item.id}>第 {sessions.length - index} 次 · {formatTime(item.createdAt)} · {item.turns} 轮回答</option>)}
      </select>
    </>}
    {loading && <p role="status" className="muted">正在读取面试记录…</p>}
    {!loading && !session && !error && <p className="interview-empty">{answer.trim() ? '点击「新开聊天」，面试官会根据当前题目和你的回答开始提问。' : '先在「我的答案」中写下回答，再新开聊天。'}</p>}
    {session && !loading && <>
      <details className="interview-context"><summary>本次面试的初始回答</summary><MarkdownContent>{session.answer}</MarkdownContent></details>
      <ol className="interview-messages" aria-label="面试问答记录" aria-live="polite" aria-relevant="additions" tabIndex={0} ref={messagesRef}>
        {session.messages.map((message, index) => <li key={index} className={`interview-message interview-message--${message.role}`}>
          <div className="interview-message-label"><strong>{message.role === 'user' ? '你' : '面试官'}</strong>{message.source === 'mock' && <span className="muted">离线示例</span>}</div>
          <MarkdownContent>{message.text}</MarkdownContent>
        </li>)}
      </ol>
      {session.needsRegeneration && <p className="error" role="status">这条追问可能未生成完整，请重新生成后继续回答。</p>}
      <form className="follow-up-form" onSubmit={sendAnswer}>
        <label htmlFor={`${id}-answer`}>回答面试官</label>
        <textarea id={`${id}-answer`} rows={3} maxLength={8000} disabled={blocked} value={draft}
          onChange={event => setDrafts(previous => ({ ...previous, [session.id]: event.target.value }))} placeholder="写下你的回答，面试官会继续追问相关细节…" />
        <div className="actions">
          <button className="primary" disabled={blocked || session.needsRegeneration || !draft.trim()}>提交回答</button>
          <button type="button" className="secondary" disabled={blocked} onClick={regenerateQuestion}>重新生成追问</button>
        </div>
      </form>
    </>}
    {busy && <p role="status" className="muted">面试官正在准备追问…</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

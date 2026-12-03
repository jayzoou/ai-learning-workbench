import { StrictMode, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MarkdownContent } from './MarkdownContent';
import { InterviewChat } from './InterviewChat';
import { EditableQuestionTitle } from './EditableQuestionTitle';
import { request, getError } from './api';
import './styles.css';

type Mode = 'hint' | 'check' | 'explain';
type AIMode = 'mock' | 'live';
type CheckVerdict = 'correct' | 'partial' | 'incorrect';
type Feedback = { text: string; source: AIMode | 'previous' };
type FollowUp = Feedback & { question: string };
type Assistant = Partial<Record<Mode, Feedback & { turns?: FollowUp[]; verdict?: CheckVerdict; checkedAnswer?: string }>>;
type Subject = { id: string; name: string };
type Question = {
  answer: string; subjectId: string;
  id: string; title: string; topic: string; detail: string; day: string; source: string;
  reviewAt: number | null; assistant: Assistant;
};
type IconName = 'book' | 'review' | 'plus' | 'check' | 'spark' | 'link' | 'close';
const paths: Record<IconName, ReactNode> = {
  book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h8m-8 4h5"/></>,
  review: <><path d="M3 12a9 9 0 1 1 2.6 6.4M3 12V7m0 5h5"/><path d="M12 7v5l3 2"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  spark: <><path d="M10 2c0 5-3 8-8 8 5 0 8 3 8 8 0-5 3-8 8-8-5 0-8-3-8-8ZM19 14c0 2.8-1.2 4-4 4 2.8 0 4 1.2 4 4 0-2.8 1.2-4 4-4-2.8 0-4-1.2-4-4Z"/></>,
  link: <><path d="M13 5h6v6m0-6-8 8"/><path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
};
function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

const modes: { value: Mode; title: string }[] = [
  { value: 'hint', title: '给我提示' }, { value: 'check', title: '检查答案' }, { value: 'explain', title: '直接看解释' },
];
const checkResults: Record<CheckVerdict, string> = { correct: '完全正确', partial: '基本正确', incorrect: '错误' };

function CheckResultDot({ verdict }: { verdict?: CheckVerdict }) {
  const label = verdict && checkResults[verdict];
  if (!label) return null;
  const description = `最近一次 AI 检查：${label}`;
  return <span className={`check-dot check-dot--${verdict}`} role="img" aria-label={description} title={description} />;
}

const formatDate = (value: number) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(value);

function Editor({ question, aiMode, onUpdate, onAssistant, onRename }: {
  question: Question; aiMode: AIMode;
  onUpdate: (value: Question) => void;
  onAssistant: (id: string, assistant: Assistant) => void;
  onRename: (id: string, title: string) => void;
}) {
  const draftKey = `workbench.draft.${question.id}`;
  const [draft, setDraft] = useState<string>(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null');
      if (typeof stored?.answer === 'string') return stored.answer;
    } catch {
      // Fall back to the saved answer if the local draft cannot be read.
    }
    return question.answer;
  });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Mode | null>(() => question.assistant.explain ? 'explain' : null);
  const [followUp, setFollowUp] = useState('');
  const [asking, setAsking] = useState(false);
  const [assistError, setAssistError] = useState('');
  const [interviewOpen, setInterviewOpen] = useState(false);
  const dirty = draft !== question.answer;

  useEffect(() => {
    if (dirty) sessionStorage.setItem(draftKey, JSON.stringify({ answer: draft }));
    else sessionStorage.removeItem(draftKey);
  }, [draft, draftKey, dirty]);

  function change(value: string) {
    setStatus('');
    setDraft(value);
  }

  async function renameTitle(title: string) {
    const result = await request<{ question: Question }>(`/api/questions/${question.id}`, 'PATCH', { title });
    onRename(question.id, result.question.title);
  }

  async function save(schedule = false) {
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const result = await request<{ question: Question }>(`/api/questions/${question.id}`, 'PUT', { answer: draft, schedule });
      onUpdate(result.question);
      setStatus(schedule ? '已安排复习' : '已保存');
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function assist(value: Mode, regenerate = false) {
    setInterviewOpen(false);
    setMode(value);
    setAssistError('');
    const previous = question.assistant[value];
    const sameAnswer = value !== 'check' || (previous?.checkedAnswer === draft && (aiMode === 'mock' || previous.verdict));
    if (!regenerate && previous && sameAnswer && (value === 'explain' || previous.source === aiMode)) return;
    setAsking(true);
    try {
      const result = await request<{ assistant: Question['assistant'] }>(`/api/questions/${question.id}/assist`, 'POST', { mode: value, draft });
      onAssistant(question.id, result.assistant);
    } catch (failure) {
      setAssistError(getError(failure));
    } finally {
      setAsking(false);
    }
  }

  const feedback = mode ? question.assistant[mode] : undefined;

  const turns = feedback?.turns ?? [];

  async function sendFollowUp(event: FormEvent) {
    event.preventDefault();
    const message = followUp.trim();
    if (!message || asking || saving) return;
    setAsking(true);
    setAssistError('');
    try {
      const result = await request<{ assistant: Assistant }>(`/api/questions/${question.id}/follow-up`, 'POST', {
        draft, message, expectedTurns: turns.length,
      });
      onAssistant(question.id, result.assistant);
      setFollowUp('');
    } catch (failure) {
      setAssistError(getError(failure));
    } finally {
      setAsking(false);
    }
  }

  return <>
    <header className="question-heading">
      <div className="topic">{question.topic}</div>
      <EditableQuestionTitle title={question.title} disabled={saving || asking} onSave={renameTitle} />
      {question.detail && <p>{question.detail}</p>}
      {question.source && <a className="source" href={question.source} target="_blank" rel="noreferrer">阅读来源 <Icon name="link" size={15} /></a>}
    </header>
    <section className="card answer-card" aria-labelledby="answer-label">
      <h2 id="answer-label">我的答案</h2>
      <label className="visually-hidden" htmlFor="answer">我的答案</label>
      <textarea id="answer" rows={5} maxLength={16000} disabled={saving} value={draft} onChange={event => change(event.target.value)} placeholder="先用自己的话解释，或者写下你卡在哪里…" />
      <div className="actions">
        <button className="primary" disabled={saving || asking || !dirty} onClick={() => save()}>{saving ? '正在保存…' : '保存学习记录'}</button>
        <button className="secondary" disabled={saving || asking || !draft.trim() || question.reviewAt !== null} onClick={() => save(true)}>
          {question.reviewAt === null ? '加入复习' : `${formatDate(question.reviewAt)}复习`}
        </button>
        <span className="feedback" role="status">{status || (dirty ? '草稿已保留，保存后写入学习记录' : '')}</span>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <section className="card tutor">
      <h2><Icon name="spark" /> AI 助教</h2>
      <p className="muted">{aiMode === 'live' ? '百炼实时模式。你的答案与 AI 反馈分别保存。' : '当前是离线演示。配置百炼后可启用实时解答。'}</p>
      <div className="actions">
        {modes.map(option => <button key={option.value} className={!interviewOpen && mode === option.value ? 'choice chosen' : 'choice'} aria-pressed={!interviewOpen && mode === option.value} disabled={asking || saving || (option.value === 'check' && !draft.trim())} onClick={() => assist(option.value)}>{option.title}</button>)}
        <button className={interviewOpen ? 'choice chosen' : 'choice'} aria-expanded={interviewOpen} aria-controls={`interview-panel-${question.id}`} disabled={asking || saving} onClick={() => setInterviewOpen(previous => !previous)}>面试官追问</button>
      </div>
      <InterviewChat questionId={question.id} answer={draft} open={interviewOpen} disabled={asking || saving} />
      {!interviewOpen && mode && feedback && <div className="ai-response">
        <p className="muted">{feedback.source === 'mock' ? '离线示例' : feedback.source === 'live' ? '百炼反馈' : '此前保存的反馈'}</p>
        {mode === 'check' && feedback.verdict && <p className="check-result" role="status">检查结果：<strong>{checkResults[feedback.verdict]}</strong></p>}
        {mode === 'check' && feedback.checkedAnswer !== undefined && feedback.checkedAnswer !== draft && <p className="muted">答案已修改，请重新检查。</p>}
        <MarkdownContent>{feedback.text}</MarkdownContent>
        {turns.length === 0 && <button className="secondary" disabled={saving || asking} onClick={() => assist(mode, true)}>重新生成</button>}
        {mode === 'explain' && <>
          {turns.length > 0 && <ol className="follow-up-list" aria-label="追问记录">
            {turns.map((turn, index) => <li key={index}>
              <div className="follow-up-question"><strong>你</strong><MarkdownContent>{turn.question}</MarkdownContent></div>
              <div className="follow-up-reply"><strong>{turn.source === 'mock' ? '离线示例' : 'AI 助教'}</strong><MarkdownContent>{turn.text}</MarkdownContent></div>
            </li>)}
          </ol>}
          <form className="follow-up-form" onSubmit={sendFollowUp}>
            <label htmlFor="follow-up">继续追问</label>
            <textarea id="follow-up" rows={2} maxLength={2000} disabled={asking || saving} value={followUp}
              onChange={event => setFollowUp(event.target.value)} placeholder="例如：能用一个更具体的例子解释吗？" />
            <div className="actions"><button className="primary" disabled={asking || saving || !followUp.trim()}>发送追问</button></div>
          </form>
        </>}
      </div>}
      {asking && <p role="status" className="muted">正在请求 AI 反馈…</p>}
      {!interviewOpen && assistError && <p role="alert" className="error">{assistError}</p>}
    </section>
  </>;
}

function SubjectForm({ dismiss, onAdd }: { dismiss: () => void; onAdd: (subject: Subject) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = name.trim();
    if (busy || !value) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<{ subject: Subject }>('/api/subjects', 'POST', { name: value });
      onAdd(result.subject);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }

  return <form className="card import-card" onSubmit={submit}>
    <header><h1>新建科目</h1><button type="button" className="icon-button" aria-label="关闭新建科目" disabled={busy} onClick={dismiss}><Icon name="close" /></button></header>
    <label htmlFor="subject-name">科目名称</label>
    <input id="subject-name" autoFocus required maxLength={40} value={name} onChange={event => setName(event.target.value)} placeholder="例如：面试题" />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary" disabled={busy || !name.trim()}>{busy ? '正在创建…' : '创建科目'}</button></div>
  </form>;
}

function ImportForm({ subject, defaultDay, dismiss, onAdd }: {
  subject: Subject; defaultDay: string; dismiss: () => void; onAdd: (questions: Question[]) => void;
}) {
  const [day, setDay] = useState(defaultDay);
  const [raw, setRaw] = useState('');
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const titles = raw.split(/\r?\n/).map(line => line.trim().replace(/^(?:(?:\d+[.)、．]|[-*•])\s+(?:\[[ xX]\]\s*)?)/, '')).filter(Boolean);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await request<{ questions: Question[] }>('/api/questions', 'POST', { titles, source: source.trim(), day, subjectId: subject.id });
      onAdd(result.questions);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }
  return <form className="card import-card" onSubmit={submit}>
    <header><h1>添加学习问题</h1><button type="button" className="icon-button" aria-label="关闭导入" onClick={dismiss}><Icon name="close" /></button></header>
    <p className="muted">所属科目 · {subject.name}</p>
    <label htmlFor="day">学习分组</label>
    <input id="day" required maxLength={40} value={day} onChange={event => setDay(event.target.value)} />
    <label htmlFor="source">资料链接（选填）</label>
    <input id="source" type="url" maxLength={2000} placeholder="https://…" value={source} onChange={event => setSource(event.target.value)} />
    <label htmlFor="questions">问题清单，每行一道</label>
    <textarea id="questions" rows={6} maxLength={8000} autoFocus value={raw} onChange={event => setRaw(event.target.value)} />
    {titles.length > 0 && <details><summary>预览 {titles.length} 道问题</summary><ol>{titles.map((title, index) => <li key={index}>{title}</li>)}</ol></details>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary" disabled={busy || !titles.length || titles.length > 30}>{busy ? '正在导入…' : '确认导入'}</button></div>
  </form>;
}

function Review({ question, onUpdate }: { question: Question; onUpdate: (value: Question) => void }) {
  const [answer, setAnswer] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function finish(needsPractice: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await request<{ question: Question }>(`/api/questions/${question.id}/review`, 'POST', { answer, needsPractice });
      onUpdate(result.question);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      setBusy(false);
    }
  }
  return <section className="card review-card">
    <div className="topic">{question.day} · 闭卷复习</div>
    <h1>{question.title}</h1>
    <label htmlFor="review-answer">本次回答</label>
    <textarea id="review-answer" rows={6} maxLength={16000} readOnly={revealed} value={answer} onChange={event => setAnswer(event.target.value)} />
    {revealed ? <>
      <h2>上次写下的答案</h2><p className="preserve">{question.answer}</p>
      <div className="actions"><button className="primary" disabled={busy} onClick={() => finish(false)}>已经能讲清</button><button className="secondary" disabled={busy} onClick={() => finish(true)}>还需要再练</button></div>
    </> : <button className="primary" disabled={!answer.trim()} onClick={() => setRevealed(true)}>对照上次的答案</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}

const defaultSubjectId = 'frontend-ai';
const questionKey = (subjectId: string) => `workbench.active.${subjectId}`;

function App() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectId, setSubjectId] = useState(() => localStorage.getItem('workbench.subject') ?? defaultSubjectId);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [aiMode, setAIMode] = useState<AIMode>('mock');
  const [active, setActive] = useState(() => localStorage.getItem(questionKey(subjectId)) ?? localStorage.getItem('workbench.active') ?? '');
  const [view, setView] = useState<'study' | 'review' | 'import' | 'new-subject'>('study');
  const [reviewId, setReviewId] = useState('');
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading');

  function refresh() {
    setLoad('loading');
    request<{ subjects: Subject[]; questions: Question[]; aiMode: AIMode }>('/api/workbench').then(data => {
      setSubjects(data.subjects);
      setQuestions(data.questions);
      setAIMode(data.aiMode);
      setLoad('ready');
    }).catch(() => setLoad('error'));
  }
  useEffect(refresh, []);

  const subject = subjects.find(item => item.id === subjectId) ?? subjects[0];
  const subjectQuestions = questions.filter(item => item.subjectId === subject?.id);
  const selected = subjectQuestions.find(item => item.id === active) ?? subjectQuestions[0];
  const groups = [...new Set(subjectQuestions.map(item => item.day))];
  const scheduled = subjectQuestions.filter(item => item.reviewAt !== null).sort((a, b) => a.reviewAt! - b.reviewAt!);
  const dueCount = scheduled.filter(item => item.reviewAt! <= Date.now()).length;
  const reviewing = scheduled.find(item => item.id === reviewId);
  const complete = subjectQuestions.filter(item => item.answer.trim()).length;

  function selectSubject(id: string) {
    setSubjectId(id);
    localStorage.setItem('workbench.subject', id);
    setActive(localStorage.getItem(questionKey(id)) ?? (id === defaultSubjectId ? localStorage.getItem('workbench.active') ?? '' : ''));
    setReviewId('');
    setView('study');
  }

  function select(item: Question) {
    if (item.subjectId !== subject?.id) selectSubject(item.subjectId);
    setActive(item.id);
    localStorage.setItem(questionKey(item.subjectId), item.id);
    setView('study');
  }

  function update(question: Question) {
    // Answer/review saves must preserve a title renamed while their request was in flight.
    setQuestions(previous => previous.map(item => item.id === question.id ? { ...question, title: item.title } : item));
  }

  function updateAssistant(id: string, assistant: Assistant) {
    setQuestions(previous => previous.map(item => item.id === id ? { ...item, assistant } : item));
  }

  function renameQuestion(id: string, title: string) {
    setQuestions(previous => previous.map(item => item.id === id ? { ...item, title } : item));
  }

  return <div className="app">
    <header className="top">
      <button className="brand" onClick={() => setView('study')}><span className="logo"><Icon name="book" size={21} /></span>学习工作台</button>
      <nav aria-label="工作台">
        <button className={view === 'study' ? 'nav-current' : ''} onClick={() => setView('study')}>学习</button>
        <button className={view === 'review' ? 'nav-current' : ''} onClick={() => { setReviewId(''); setView('review'); }}><Icon name="review" size={16} />复习{dueCount > 0 && <span className="due">{dueCount}</span>}</button>
      </nav>
      <button className="add" disabled={!subject || load !== 'ready'} onClick={() => setView('import')}><Icon name="plus" size={17} /> <span>添加问题</span></button>
    </header>
    <div className="layout">
      <aside className="sidebar">
        <div className="plan">
          <div className="subject-toolbar">
            <label htmlFor="subject-picker">科目</label>
            <button className="subject-add" disabled={load !== 'ready'} onClick={() => setView('new-subject')}><Icon name="plus" size={16} /> 新建科目</button>
          </div>
          <div className="subject-picker">
            <select id="subject-picker" value={subject?.id ?? ''} disabled={!subject} onChange={event => selectSubject(event.target.value)}>
              {!subject && <option value="">正在读取</option>}
              {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </div>
          <div className="progress-label"><span>已记录答案</span><span>{complete} / {subjectQuestions.length}</span></div>
          <progress max={subjectQuestions.length || 1} value={complete} aria-label="已记录答案" />
        </div>
        {groups.map(day => <details className="day" key={JSON.stringify([subject?.id, day])} open>
          <summary><span>{day}{subject?.id === defaultSubjectId && day === 'Day 1' && <span className="day-topic">LLM API 基础</span>}</span></summary>
          {subjectQuestions.filter(item => item.day === day).map(item => <button className={selected?.id === item.id && view === 'study' ? 'question selected' : 'question'} key={item.id} onClick={() => select(item)} aria-current={selected?.id === item.id && view === 'study' ? 'true' : undefined}>
            <span className={item.answer.trim() ? 'marker done' : 'marker'}>{item.answer.trim() && <Icon name="check" size={12} />}</span>
            <span className="question-title">{item.title}</span><CheckResultDot verdict={item.assistant.check?.verdict} />
          </button>)}
        </details>)}
      </aside>
      <main>
        {load === 'loading' && <p role="status">正在读取学习记录…</p>}
        {load === 'error' && <div className="card"><p role="alert">暂时无法读取学习记录。</p><button className="primary" onClick={refresh}>重新加载</button></div>}
        {load === 'ready' && <>
          {selected && <div hidden={view !== 'study'}><Editor key={selected.id} question={selected} aiMode={aiMode} onUpdate={update} onAssistant={updateAssistant} onRename={renameQuestion} /></div>}
          {view === 'study' && !selected && subject && <section className="card">
            <h1>{subject.name}</h1>
            <p className="muted">这个科目还没有问题。</p>
            <button className="primary" onClick={() => setView('import')}>添加第一个问题</button>
          </section>}
          {view === 'new-subject' && <SubjectForm dismiss={() => setView('study')} onAdd={added => {
            setSubjects(previous => [...previous, added]);
            selectSubject(added.id);
          }} />}
          {view === 'import' && subject && <ImportForm key={subject.id} subject={subject} defaultDay={selected?.day ?? '常规'}
            dismiss={() => setView('study')} onAdd={added => {
              setQuestions(previous => [...previous, ...added]);
              select(added[0]);
            }} />}
          {view === 'review' && (reviewing
            ? <Review key={reviewing.id} question={reviewing} onUpdate={question => { update(question); setReviewId(''); }} />
            : <section className="card review-card"><div className="topic">{subject?.name}</div><h1>闭卷复习</h1>
              {scheduled.length ? <ul className="review-list">{scheduled.map(item => <li key={item.id}><button onClick={() => setReviewId(item.id)}><span className="review-question-title"><span>{item.title}</span><CheckResultDot verdict={item.assistant.check?.verdict} /></span><span className="muted">{item.reviewAt! <= Date.now() ? '现在复习' : formatDate(item.reviewAt!)}</span></button></li>)}</ul> : <p className="muted">在学习页面写下答案后，可以把问题加入复习。</p>}
            </section>)}
        </>}
      </main>
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

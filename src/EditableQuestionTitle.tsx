import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { getError } from './api';

export function EditableQuestionTitle({ title, disabled, onSave }: {
  title: string; disabled: boolean; onSave: (title: string) => Promise<void>;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const active = useRef(false);
  const focusOnFailure = useRef(true);

  useEffect(() => {
    if (editing) { inputRef.current?.focus(); inputRef.current?.select(); }
  }, [editing]);
  useEffect(() => {
    if (editing && !saving && focusOnFailure.current) inputRef.current?.focus();
  }, [saving]);

  function startEditing() {
    if (disabled || pending.current) return;
    setDraft(title);
    setError('');
    composing.current = false;
    active.current = true;
    setEditing(true);
  }

  function finishEditing(restoreFocus = true) {
    active.current = false;
    setEditing(false);
    if (restoreFocus) requestAnimationFrame(() => headingRef.current?.focus());
  }

  async function saveTitle(restoreFocus: boolean, input = draft) {
    if (!active.current || disabled || pending.current || composing.current) return;
    const value = input.trim();
    if (!value) { setError('问题标题不能为空。'); return; }
    if (value === title) { finishEditing(restoreFocus); return; }
    pending.current = true;
    focusOnFailure.current = restoreFocus;
    setSaving(true);
    setError('');
    try {
      await onSave(value);
      finishEditing(restoreFocus);
    } catch (failure) {
      setError(getError(failure));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void saveTitle(true);
  }

  if (!editing) return <h1 ref={headingRef} className="editable-question-title" tabIndex={0} title="双击修改标题，或按回车开始编辑"
    onDoubleClick={startEditing} onKeyDown={event => {
      if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); startEditing(); }
    }}>{title}</h1>;

  return <form className="question-title-editor" onSubmit={submit}>
    <label className="visually-hidden" htmlFor={`${id}-input`}>问题标题</label>
    <input ref={inputRef} id={`${id}-input`} className="question-title-input" value={draft} maxLength={250} disabled={saving || disabled} enterKeyHint="done"
      aria-invalid={!!error} aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
      onChange={event => { setDraft(event.target.value); setError(''); }}
      onBlur={event => { void saveTitle(false, event.currentTarget.value); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => {
        composing.current = false;
        if (document.activeElement !== event.currentTarget) void saveTitle(false, event.currentTarget.value);
      }}
      onKeyDown={event => {
        const isComposing = composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
        if (event.key === 'Enter' && isComposing) event.preventDefault();
        if (event.key === 'Escape' && !isComposing && !pending.current) { event.preventDefault(); finishEditing(); }
      }} />
    <p className="muted" id={`${id}-help`} role="status">{saving ? '正在保存标题…' : '回车或失去焦点保存，Esc 取消'}</p>
    {error && <p className="error" id={`${id}-error`} role="alert">{error}</p>}
  </form>;
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../server/config.mjs';
import { createTutor } from '../server/tutor.mjs';

const question = { id: 'day1-headers', title: '两个 Header 有什么用？', detail: '说明格式和身份验证。' };
const signal = () => new AbortController().signal;

function modelResponse(output, { finishReason = 'stop', rawText } = {}) {
  return Response.json({
    choices: [{ message: { role: 'assistant', content: rawText ?? JSON.stringify(output) }, finish_reason: finishReason }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  });
}

function liveTutor(output, model = 'qwen-plus', onRequest = () => {}) {
  return createTutor(readConfig({ AI_MODE: 'live', BAILIAN_API_KEY: 'test-key', BAILIAN_MODEL: model }), async (_url, init) => {
    onRequest(JSON.parse(init.body));
    return modelResponse(output);
  });
}

for (const model of ['qwen-plus', 'qwen4-max']) {
  for (const verdict of ['correct', 'partial', 'incorrect']) {
    test(`${model} preserves the model's ${verdict} verdict separately from Markdown feedback`, async () => {
      let request;
      const ask = liveTutor({ reply: '**检查说明**', verdict }, model, value => { request = value; });
      const feedback = await ask(question, 'check', '我的回答', signal());
      assert.deepEqual(feedback, { text: '**检查说明**', source: 'live', verdict });
      const schema = model === 'qwen4-max'
        ? request.response_format.json_schema.schema
        : JSON.parse(request.messages[0].content.split('返回符合以下 JSON Schema 的 JSON 对象：')[1]);
      assert.ok(schema.required.includes('verdict'));
      assert.deepEqual(schema.properties.verdict.enum, ['correct', 'partial', 'incorrect']);
    });
  }
}

for (const output of [{ reply: '没有判断' }, { reply: '不支持的判断', verdict: 'unknown' }, { reply: '', verdict: 'correct' }]) {
  test(`rejects incomplete or invalid assessment: ${JSON.stringify(output)}`, async () => {
    await assert.rejects(liveTutor(output)(question, 'check', '我的回答', signal()), { code: 'MODEL_INVALID_OUTPUT' });
  });
}

test('hints, explanations and follow-ups still accept reply-only output', async () => {
  const ask = liveTutor({ reply: '解释内容' });
  for (const mode of ['hint', 'explain']) {
    assert.deepEqual(await ask(question, mode, '我的回答', signal()), { text: '解释内容', source: 'live' });
  }
  assert.deepEqual(await ask(question, 'explain', '', signal(), { explanation: '初始解释', turns: [], message: '为什么？' }), { text: '解释内容', source: 'live' });
});

test('offline checks do not invent an AI assessment', async () => {
  const ask = createTutor(readConfig({ AI_MODE: 'mock' }));
  const feedback = await ask(question, 'check', '我的回答', signal());
  assert.equal(feedback.source, 'mock');
  assert.equal(feedback.verdict, undefined);
  assert.match(feedback.text, /无法判断/);
});

for (const model of ['qwen-plus', 'qwen4-max']) {
  test(`${model} starts an interview from the question and submitted answer`, async () => {
    let request;
    const ask = liveTutor({ reply: '这个结论成立的前提是什么？' }, model, value => { request = value; });
    const feedback = await ask(question, 'interview', '请求头说明格式和身份。', signal());
    assert.deepEqual(feedback, { text: '这个结论成立的前提是什么？', source: 'live' });
    assert.match(request.messages[0].content, /技术面试官/);
    assert.match(request.messages[0].content, /只提出一个具体追问/);
    assert.deepEqual(JSON.parse(request.messages.at(-1).content), { question: question.title, task: question.detail, answer: '请求头说明格式和身份。' });
    if (model === 'qwen4-max') {
      assert.equal(request.response_format.json_schema.name, 'workbench_interview');
      assert.deepEqual(request.response_format.json_schema.schema.required, ['reply']);
    }
  });
}

test('interview continuation includes the latest question, candidate answer and ordered history', async () => {
  let request;
  const ask = liveTutor({ reply: '如何验证？' }, 'qwen-plus', value => { request = value; });
  const messages = [
    { role: 'assistant', text: '如果缺少这个请求头呢？', source: 'live' },
    { role: 'user', text: '服务端可能无法解析。' },
    { role: 'assistant', text: '请给出具体场景。', source: 'live' },
  ];
  await ask(question, 'interview', '最初的回答', signal(), { kind: 'interview', messages, message: '我会发送一个 JSON 请求。' });
  const input = JSON.parse(request.messages.at(-1).content);
  assert.equal(input.answer, '最初的回答');
  assert.equal(input.latestQuestion, '请给出具体场景。');
  assert.equal(input.candidateAnswer, '我会发送一个 JSON 请求。');
  assert.deepEqual(input.previousMessages, messages.slice(0, -1).map(({ role, text }) => ({ role, text })));
  assert.match(request.messages[0].content, /不要替候选人作答/);
});

test('long interviews retain the latest exchange while staying within the prompt limit', async () => {
  let request;
  const ask = liveTutor({ reply: '下一问？' }, 'qwen-plus', value => { request = value; });
  const messages = Array.from({ length: 31 }, (_, index) => ({ role: index % 2 ? 'user' : 'assistant', text: `${index}:` + '内容'.repeat(1500) }));
  messages.at(-1).text = '当前追问：' + '问题'.repeat(3500);
  const message = '最新回答：' + '答案'.repeat(3500);
  await ask(question, 'interview', '原始'.repeat(7500), signal(), { kind: 'interview', messages, message });
  const prompt = request.messages.at(-1).content;
  const input = JSON.parse(prompt);
  assert.ok(prompt.length <= 40000);
  assert.equal(input.latestQuestion, messages.at(-1).text);
  assert.equal(input.candidateAnswer, message);
  assert.ok(input.previousMessages.length > 0 && input.previousMessages.length < 12);
  assert.equal(input.previousMessages.at(-1).text, messages.at(-2).text);
});

test('offline interview examples use the submitted answer and latest response', async () => {
  const ask = createTutor(readConfig({ AI_MODE: 'mock' }));
  const opening = await ask(question, 'interview', '使用请求头验证身份', signal());
  assert.equal(opening.source, 'mock');
  assert.match(opening.text, /使用请求头验证身份/);
  const next = await ask(question, 'interview', '使用请求头验证身份', signal(), {
    kind: 'interview', messages: [{ role: 'assistant', text: opening.text }], message: '可以检查服务端的日志',
  });
  assert.equal(next.source, 'mock');
  assert.match(next.text, /可以检查服务端的日志/);
});

function sequencedTutor(t, frames, overrides = {}) {
  const requests = [];
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  const ask = createTutor(readConfig({ AI_MODE: 'live', BAILIAN_API_KEY: 'test-key', BAILIAN_MODEL: 'qwen4-max', ...overrides }), async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const frame = frames[Math.min(requests.length - 1, frames.length - 1)];
    return frame.response ?? modelResponse(frame.output, frame);
  });
  return { ask, requests, warnings };
}

test('regenerates a valid JSON reply that stops in the middle of the reported question', async t => {
  const { ask, requests, warnings } = sequencedTutor(t, [
    { output: { reply: '回答正确。追问：**如果没有提到 "JSON"（比如只写了' } },
    { output: { reply: '如果开启 JSON mode 但 prompt 没有 JSON 字样，服务端会如何响应？' } },
  ]);
  const result = await ask(question, 'interview', '我的回答', signal());
  assert.match(result.text, /服务端会如何响应？$/);
  assert.equal(requests.length, 2);
  assert.match(requests[1].messages[0].content, /不要只续写结尾/);
  assert.deepEqual(requests[1].messages.at(-1), requests[0].messages.at(-1));
  const detail = JSON.parse(warnings[0][1]);
  assert.equal(detail.finishReason, 'stop');
  assert.equal(detail.code, 'MODEL_INCOMPLETE_REPLY');
  assert.equal(detail.outputTokens, 10);
});

for (const rawText of [undefined, '{"reply":"写到一半']) {
  test(`retries token truncation with a larger budget even when JSON parsing ${rawText ? 'fails' : 'succeeds'}`, async t => {
    const { ask, requests } = sequencedTutor(t, [
      { output: { reply: '如何验证？' }, rawText, finishReason: 'length' },
      { output: { reply: '如何验证完整的请求和响应？' } },
    ], { MAX_OUTPUT_TOKENS: '128' });
    const result = await ask(question, 'interview', '我的回答', signal());
    assert.equal(result.text, '如何验证完整的请求和响应？');
    assert.deepEqual(requests.map(request => request.max_tokens), [128, 256]);
  });
}

test('bounds automatic regeneration and rejects a second incomplete response', async t => {
  const { ask, requests } = sequencedTutor(t, [{ output: { reply: '这个结论的前提是' } }]);
  await assert.rejects(ask(question, 'interview', '我的回答', signal()), { code: 'MODEL_INCOMPLETE_REPLY' });
  assert.equal(requests.length, 2);
});

test('does not accept an unknown finish reason as successful completion', async t => {
  const { ask, requests } = sequencedTutor(t, [
    { output: { reply: '如何验证？' }, finishReason: 'unexpected_stop' },
    { output: { reply: '如何复现并验证这个行为？' } },
  ]);
  assert.equal((await ask(question, 'interview', '我的回答', signal())).text, '如何复现并验证这个行为？');
  assert.equal(requests.length, 2);
});

test('does not retry content filtering or authorization errors', async t => {
  const filtered = sequencedTutor(t, [{ output: { reply: '如何验证？' }, finishReason: 'content_filter' }]);
  await assert.rejects(filtered.ask(question, 'interview', '我的回答', signal()), { code: 'MODEL_FILTERED' });
  assert.equal(filtered.requests.length, 1);
  const denied = sequencedTutor(t, [{ response: Response.json({ error: { message: 'denied' } }, { status: 401 }) }]);
  await assert.rejects(denied.ask(question, 'interview', '我的回答', signal()), { code: 'MODEL_ACCESS_DENIED' });
  assert.equal(denied.requests.length, 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readConfig } from '../server/config.mjs';
import { createTutor } from '../server/tutor.mjs';

const question = { id: 'day1-headers', title: '两个 Header 有什么用？', detail: '说明格式和身份验证。' };
const signal = () => new AbortController().signal;

function modelResponse(output) {
  return Response.json({
    choices: [{ message: { role: 'assistant', content: JSON.stringify(output) }, finish_reason: 'stop' }],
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

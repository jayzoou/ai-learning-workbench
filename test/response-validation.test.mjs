import assert from 'node:assert/strict';
import test from 'node:test';
import { isCompleteInterviewReply } from '../server/response-validation.mjs';

test('detects the reported valid-JSON but unfinished interview text', () => {
  const reply = '回答方向正确。\n\n追问一个细节：**如果 prompt 里完全没有提到 "JSON" 这个词（比如只写了';
  assert.doesNotThrow(() => JSON.parse(JSON.stringify({ reply })));
  assert.equal(isCompleteInterviewReply(reply), false);
});

test('rejects incomplete Markdown and unfinished endings even if a question appears earlier', () => {
  for (const reply of ['如何验证？比如只写了', '**如何验证？', '这个 `Content-Type 字段如何验证？', '如何验证？\n```js\nconsole.log(1)', '只给出一个结论。', '']) {
    assert.equal(isCompleteInterviewReply(reply), false, reply);
  }
});

test('accepts complete questions with formatted code, emphasis, quotes and closed blocks', () => {
  for (const reply of [
    '如果设置了 `response_format: { type: "json_object" }`，但 prompt 没有 JSON 字样，会怎样？',
    '请说明 **这个结论为什么成立？**',
    '你会如何验证？\n\n参考字段：`Content-Type`。',
    '这个例子为什么失败？\n```js\nconst marker = "**";\n```',
    'What would happen if the JSON keyword were missing?',
    '这个错误意味着什么（例如“无效参数”）？',
  ]) assert.equal(isCompleteInterviewReply(reply), true, reply);
});

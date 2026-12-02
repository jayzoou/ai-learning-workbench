const docs = 'https://api-docs.deepseek.com/zh-cn/';
const completion = docs + 'api/create-chat-completion/';

export const questions = [
  {
    id: 'day1-headers', day: 'Day 1', topic: '第一次请求',
    title: 'curl 请求里的两个 Header 各有什么用？',
    detail: '拆解示例中的 -H、Content-Type 和 Authorization，给每一段写一句注释。',
    source: docs,
  },
  {
    id: 'day1-messages', day: 'Day 1', topic: '请求结构',
    title: 'messages 数组长什么样？',
    detail: '自己写出一个最小的请求体，说明 system、user、assistant 各从哪里来。',
    source: completion,
  },
  {
    id: 'day1-usage', day: 'Day 1', topic: '用量统计',
    title: 'usage 里的 token 数代表什么？',
    detail: '从真实响应记录 prompt_tokens、completion_tokens、total_tokens，再比较带历史和省略历史的两次请求。',
    source: completion,
  },
  {
    id: 'day1-finish', day: 'Day 1', topic: '响应结构',
    title: 'finish_reason 告诉我们什么？',
    detail: '对照文档看常见取值，再限制输出长度，观察这次为什么停下来。',
    source: completion,
  },
  {
    id: 'day1-history', day: 'Day 1', topic: '多轮对话',
    title: '模型为什么能接着上一轮聊？',
    detail: '用同一个追问测试两次。一次带首轮消息，一次省略。先写下预测，再记录真实结果。',
    source: docs + 'guides/multi_round_chat/',
  },
];

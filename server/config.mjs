import { z } from 'zod';

const schema = z.object({
  AI_MODE: z.enum(['mock', 'live']).default('mock'),
  BAILIAN_API_KEY: z.string().trim().min(1).optional(),
  BAILIAN_BASE_URL: z.url().refine(value => ['https:', 'http:'].includes(new URL(value).protocol), 'Use an HTTP(S) endpoint').default('https://dashscope.aliyuncs.com/compatible-mode/v1'),
  BAILIAN_MODEL: z.string().trim().min(1).default('qwen-plus'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180000).default(60000),
  MAX_OUTPUT_TOKENS: z.coerce.number().int().min(128).max(8000).default(2000),
  MAX_CONCURRENT_STREAMS: z.coerce.number().int().min(1).max(100).default(10),
}).superRefine((value, context) => {
  if (value.AI_MODE === 'live' && !value.BAILIAN_API_KEY) {
    context.addIssue({ code: 'custom', path: ['BAILIAN_API_KEY'], message: 'Live mode requires BAILIAN_API_KEY' });
  }
});

export function readConfig(env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path.join('.')).join(', ');
    throw new Error(`无效的 AI 服务端配置：${fields}。`);
  }
  return result.data;
}

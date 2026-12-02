import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

/** Shared transport only. Each feature owns its prompts, tools and output contracts. */
export function createBailianModel(config, fetch, supportsStructuredOutputs = false) {
  if (!config.BAILIAN_API_KEY) throw new Error('Live mode requires BAILIAN_API_KEY')
  return createOpenAICompatible({
    name: 'bailian',
    apiKey: config.BAILIAN_API_KEY,
    baseURL: config.BAILIAN_BASE_URL,
    fetch,
    supportsStructuredOutputs,
    transformRequestBody: (body) => ({ ...body, enable_thinking: false })
  })(config.BAILIAN_MODEL)
}

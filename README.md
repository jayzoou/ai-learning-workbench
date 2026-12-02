# 学习工作台

把学习问题、自己的答案、AI 解答和追问放在一起。初次启动会在「前端转 AI」科目载入 Day 1 的五道题。侧栏可切换或新增科目，每个科目可按学习分组导入问题，并分别查看学习进度与复习清单。

## 本机运行

需要 Node.js 22.13+。

```sh
npm ci
npm run dev
```

默认打开 http://127.0.0.1:5174。开发端口被占用时会依次尝试后续端口，请打开终端打印的地址。可在 `.env` 中设置 `PORT` 指定起始端口。答案、AI 对话和复习记录写入项目目录下的 `data/workbench.sqlite`。服务仅监听本机。

## AI 助教

配置与 `jayzou-api` 的百炼接入一致，使用相同版本的 Vercel AI SDK 和 OpenAI-compatible adapter。默认 `AI_MODE=mock`，提供明确标记的离线示例。需要实时回答时，将 `.env.example` 复制为 `.env`，设置：

```dotenv
AI_MODE=live
BAILIAN_API_KEY=你的百炼密钥
BAILIAN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
BAILIAN_MODEL=qwen-plus
```

保存后重启。`LLM_TIMEOUT_MS`、`MAX_OUTPUT_TOKENS` 和 `MAX_CONCURRENT_STREAMS` 可按相同方式调整。`live` 模式配置无效会在启动时报错。此前使用 `DEEPSEEK_*` 的本地配置需换用上述变量，已保存的学习记录和反馈仍可读取。AI 反馈基于题目和当前编辑中的答案。点击「直接看解释」后，可以围绕初始解答和近期对话继续追问。对话按问题保存。

AI 提示、答案检查、解答和追问记录支持 Markdown 展示，包括标题、加粗、列表、引用、链接、代码块和表格。代码块和表格在窄屏下可横向滚动；已有反馈也会按 Markdown 显示。

实时模式下，「检查答案」会同时返回三档判断：完全正确（绿点）、基本正确（黄点）、错误（红点）。题目列表标题右侧显示最近一次检查结果，悬停圆点可查看文字说明；结果随 AI 反馈保存，刷新后仍可查看。修改答案后再次点击检查会重新判断。未检查、尚无三档判断的历史反馈及离线示例不显示结果圆点。

## 构建与本机运行生产版本

```sh
npm run build
npm start
```

前端在 `src/`，同项目的 Node 服务在 `server/`。SQLite 数据目录和本地环境变量由 Git 忽略。

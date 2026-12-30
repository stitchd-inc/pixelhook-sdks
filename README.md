# pixelhook-sdks

Official client libraries and agent skill for [Pixelhook](https://pixelhook.dev), the website capture API, visual reviews for Storybook and Playwright screenshots, and hosted MCP server.

| Path | Package |
| --- | --- |
| [`sdks/javascript`](sdks/javascript) | [`@pixelhook/sdk`](https://www.npmjs.com/package/@pixelhook/sdk) (JavaScript / TypeScript) |
| [`sdks/python`](sdks/python) | [`pixelhook`](https://pypi.org/project/pixelhook/) (Python) |
| [`skills/pixelhook`](skills/pixelhook/SKILL.md) | Agent skill (`SKILL.md`), also served at <https://pixelhook.dev/skill.md> |

## Integrations

The n8n and AI SDK packages are on npm, and the LangChain and LlamaIndex packages are on PyPI. [PUBLISHING.md](PUBLISHING.md#integrations) says how to release them (Zapier: its README). The GitHub Action is in its own repository, [`stitchd-inc/pixelhook-action`](https://github.com/stitchd-inc/pixelhook-action).

| Path | What it is |
| --- | --- |
| [`integrations/zapier`](integrations/zapier) | Zapier app: capture, extract Markdown, run flows, compare devices; triggers for captures, flow runs and alerts |
| [`integrations/n8n`](integrations/n8n) | `n8n-nodes-pixelhook`: n8n node (also usable as an AI agent tool) and a signed-webhook trigger |
| [`integrations/langchain-pixelhook`](integrations/langchain-pixelhook) | `langchain-pixelhook`: LangChain document loader and tools (Python) |
| [`integrations/llama-index-readers-pixelhook`](integrations/llama-index-readers-pixelhook) | `llama-index-readers-pixelhook`: LlamaIndex reader (Python) |
| [`integrations/ai-sdk`](integrations/ai-sdk) | `@pixelhook/ai-sdk`: Vercel AI SDK tools (TypeScript) |

Releases: see [PUBLISHING.md](PUBLISHING.md).

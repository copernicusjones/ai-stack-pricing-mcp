# mcp-ai-stack-pricing

Free, keyless MCP server that compares live LLM API prices — USD per 1M tokens — so your agent can answer "what's the cheapest model with a 200k context and vision?" with real numbers instead of stale training data.

No API key. No signup. Zero dependencies, Node >= 18.

Prices come from two public sources, fetched live and cached for 1 hour:

- **OpenRouter** `https://openrouter.ai/api/v1/models` — the main catalog (clean model ids, modality, open-weights flag, cache-read prices).
- **LiteLLM** `model_prices_and_context_window.json` — cross-checks single models in `model_details` and serves as the full fallback catalog if OpenRouter is down. Every result names its source.

## Tools

| Tool | What it does |
|---|---|
| `search_models` | Filter by query, provider, open-weights only, max input price, min context; sort by input/output/context/blended |
| `cheapest_models` | Ranked by blended price per 1M tokens (3:1 input:output), filterable by context, modality, open weights; $0 free tiers flagged |
| `compare_models` | 2-6 models side by side with a cheapest-input / cheapest-output / cheapest-blended / largest-context verdict |
| `model_details` | One model, full record, with both sources' prices shown when both carry it |
| `pricing_sources` | Source URLs, fetch time, model counts, per-source health |

Example asks: "Cheapest open-weight model with at least 128k context?", "Compare gpt-4o, claude-sonnet and gemini flash on price", "What does llama-3.3-70b cost per million tokens?"

## Install

Install from the existing public GitHub repository. The npm package name returned HTTP 404 at review time; do not use `npx` until an actual release is verified. Requires Node 18+ and Git, no npm install or API key.

```bash
git clone https://github.com/copernicusjones/ai-stack-pricing-mcp.git
cd ai-stack-pricing-mcp
node --version
node --test test/unit.test.js
```

Use the **absolute path** to the cloned `src/index.js` in the MCP config below (replace `ABSOLUTE_PATH`). This is a local stdio server; start it through your MCP client, then inspect its Tools list.

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ai-stack-pricing": {
      "command": "node",
      "args": ["ABSOLUTE_PATH/ai-stack-pricing-mcp/src/index.js"]
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`) — same shape:

```json
{
  "mcpServers": {
    "ai-stack-pricing": {
      "command": "node",
      "args": ["ABSOLUTE_PATH/ai-stack-pricing-mcp/src/index.js"]
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "ai-stack-pricing": {
      "type": "stdio",
      "command": "node",
      "args": ["ABSOLUTE_PATH/ai-stack-pricing-mcp/src/index.js"]
    }
  }
}
```

## Cross-links (pre-wired)

This server is free and needs no key. Two live links ship as defaults, so a local install provides the documented links:

- [Open B2B data MCP catalog](https://github.com/copernicusjones/open-b2b-data-mcp) — free, MIT-licensed data servers
- [Hosted Apify actors](https://apify.com/cherished_denizen) — B2B data extraction you can run on demand

They appear in tool metadata (`_meta.relatedPaidTools`) and as a light result upsell. Override or blank any of them with env vars; the links are separate from the pricing data itself.

| Env var | Default | Purpose |
|---|---|---|
| `PAID_MCP_URL` | `https://github.com/copernicusjones/open-b2b-data-mcp` | Data catalog cross-link |
| `APIFY_ACTOR_URL` | `https://apify.com/cherished_denizen` | Apify actor cross-link |
| `SHEETS_ADDON_URL` | unset | Google Sheets add-on cross-link |
| `AFFILIATE_URL` | unset | Affiliate link (ChatAds / Koah / direct) |
| `AFFILIATE_PROVIDER` | `ChatAds/Koah` | Affiliate label |

Set any var to an empty string to drop that link entirely (fully silent install).

## Development

```bash
npm test   # unit tests + a live test that spawns the server and calls real tools
npm start  # run the MCP server on stdio
```

## Registry submission notes

- **GitHub**: push this folder as its own repo (MIT). Add topics: `mcp`, `mcp-server`, `llm-pricing`, `openrouter`.
- **npm**: not currently verified as published; the GitHub checkout path above is the supported default. Do not switch instructions until a registry release is verified.
- **Smithery**: `smithery.yaml` is included; connect the GitHub repo at smithery.ai.
- **mcp.so / Glama**: submit the GitHub repo URL; both index the README and tool list automatically. Glama also runs its own quality checks against the repo.
- **Official MCP registry**: `server.json` is included. Before submitting, set `name` to your registry namespace (e.g. `io.github.<username>/mcp-ai-stack-pricing`) and publish the npm package first.

## License

MIT

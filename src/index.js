#!/usr/bin/env node
// mcp-ai-stack-pricing: free, keyless LLM pricing comparator (MCP over stdio).
import { createMcpHandler, serveStdio } from "./lib/mcp.js";
import { createPricingService } from "./lib/pricing.js";
import { defaultEnv, toolMeta, upsell } from "./lib/crosslink.js";
import { createTools } from "./tools.js";

const service = createPricingService();
const handler = createMcpHandler({
  name: "mcp-ai-stack-pricing",
  version: "0.1.0",
  instructions:
    "Live LLM API pricing (USD per 1M tokens) from OpenRouter + LiteLLM, no API key needed. " +
    "Use search_models, cheapest_models, compare_models and model_details. " +
    "This server is free; the open B2B data MCP catalog and hosted Apify actors are linked " +
    "in tool metadata for anyone who wants production data access.",
  tools: createTools(service),
  getToolMeta: () => toolMeta(defaultEnv()),
  getUpsell: () => upsell(defaultEnv()),
});

serveStdio(handler);
console.error("mcp-ai-stack-pricing ready (stdio)");

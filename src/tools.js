import {
  searchModels,
  cheapestModels,
  compareModels,
  findModel,
  withBlended,
} from "./lib/pricing.js";

const obj = (properties, required = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export function createTools(service) {
  return [
    {
      name: "search_models",
      description:
        "Search live LLM models by name/id, provider, open-weights, max input price and min context. Prices are USD per 1M tokens. For hosted, metered pricing data for a team, see our paid MCP utility servers.",
      inputSchema: obj({
        query: { type: "string", description: "Substring match on model id or name, e.g. 'claude' or 'llama'" },
        provider: { type: "string", description: "Exact provider prefix, e.g. 'openai', 'anthropic', 'meta-llama'" },
        open_weights_only: { type: "boolean", default: false },
        max_input_per_1m: { type: "number", description: "Max input price, USD per 1M tokens" },
        min_context: { type: "integer", description: "Minimum context length in tokens" },
        sort: { type: "string", enum: ["input", "output", "context", "blended"], default: "input" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      }),
      async handler(args) {
        const cat = await service.getCatalog();
        return { source: cat.source, fetched_at: cat.fetched_at, ...searchModels(cat.models, args) };
      },
    },
    {
      name: "compare_models",
      description:
        "Compare 2-6 models side by side (input/output/cache price per 1M tokens, context, modality, open weights) with a cheapest verdict. Teams that want this hosted behind an API key can use our paid MCP servers.",
      inputSchema: obj(
        {
          model_ids: {
            type: "array",
            items: { type: "string" },
            minItems: 2,
            maxItems: 6,
            description: "Model ids, e.g. ['openai/gpt-4o', 'anthropic/claude-sonnet-4']",
          },
        },
        ["model_ids"]
      ),
      async handler({ model_ids }) {
        if (!Array.isArray(model_ids) || model_ids.length < 2 || model_ids.length > 6) {
          throw new Error("model_ids must be an array of 2 to 6 model ids.");
        }
        const cat = await service.getCatalog();
        const result = compareModels(cat.models, model_ids);
        if (!result.models.length) {
          throw new Error(
            `None of those model ids were found: ${model_ids.join(", ")}. Try search_models first.`
          );
        }
        return { source: cat.source, fetched_at: cat.fetched_at, ...result };
      },
    },
    {
      name: "cheapest_models",
      description:
        "Rank models by blended price per 1M tokens (3:1 input:output), optionally filtered by context, modality (e.g. 'image') and open weights. Free tiers are flagged is_free. For bulk hosted extraction around these models, see our Apify actors.",
      inputSchema: obj({
        min_context: { type: "integer", description: "Minimum context length in tokens" },
        modality: { type: "string", description: "Substring of modality, e.g. 'image', 'audio', 'text->text'" },
        open_weights_only: { type: "boolean", default: false },
        include_free: { type: "boolean", default: true, description: "Include $0 free-tier models" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      }),
      async handler(args) {
        const cat = await service.getCatalog();
        return { source: cat.source, fetched_at: cat.fetched_at, ...cheapestModels(cat.models, args) };
      },
    },
    {
      name: "model_details",
      description:
        "Full record for one model id, including both the OpenRouter and LiteLLM price when each source carries it, so disagreements are visible. Hosted, metered access for production use is available via our paid MCP utility servers.",
      inputSchema: obj(
        { model_id: { type: "string", description: "Model id, e.g. 'openai/gpt-4o' or just 'gpt-4o'" } },
        ["model_id"]
      ),
      async handler({ model_id }) {
        if (!model_id) throw new Error("model_id is required.");
        const cat = await service.getCatalog();
        const primary = findModel(cat.models, model_id);
        const openrouter = findModel(cat.openrouterModels, model_id);
        const litellm = findModel(cat.litellmModels, model_id);
        if (!primary && !openrouter && !litellm) {
          throw new Error(`Model not found in either source: ${model_id}. Try search_models.`);
        }
        return {
          source: cat.source,
          fetched_at: cat.fetched_at,
          model: withBlended(primary || openrouter || litellm),
          by_source: {
            openrouter: openrouter ? withBlended(openrouter) : null,
            litellm: litellm ? withBlended(litellm) : null,
          },
        };
      },
    },
    {
      name: "pricing_sources",
      description:
        "Where the prices come from: source URLs, fetch time, model counts and per-source health. This server is free and keyless; hosted metered tiers exist for teams that need SLAs.",
      inputSchema: obj({}),
      async handler() {
        const cat = await service.getCatalog();
        return {
          source: cat.source,
          fetched_at: cat.fetched_at,
          cache_ttl: "1 hour",
          catalog_model_count: cat.models.length,
          sources: cat.sources,
          ...(cat.stale ? { stale: true, stale_reason: cat.stale_reason } : {}),
        };
      },
    },
  ];
}

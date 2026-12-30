import { test } from "node:test";
import assert from "node:assert/strict";
import {
  per1M,
  normalizeOpenRouter,
  normalizeLiteLLM,
  searchModels,
  cheapestModels,
  compareModels,
  findModel,
  blendedPer1M,
  createPricingService,
} from "../src/lib/pricing.js";
import { toolMeta, upsell } from "../src/lib/crosslink.js";
import { createMcpHandler, negotiateProtocol } from "../src/lib/mcp.js";
import { createTools } from "../src/tools.js";

const OR_FIXTURE = {
  data: [
    {
      id: "openai/gpt-4o",
      name: "OpenAI: GPT-4o",
      context_length: 128000,
      architecture: { modality: "text+image->text" },
      pricing: { prompt: "0.0000025", completion: "0.00001", input_cache_read: "0.00000125" },
      hugging_face_id: null,
      is_open_weight: false,
    },
    {
      id: "meta-llama/llama-3.3-70b-instruct",
      name: "Meta: Llama 3.3 70B",
      context_length: 131072,
      architecture: { modality: "text->text" },
      pricing: { prompt: "0.00000012", completion: "0.0000003" },
      hugging_face_id: "meta-llama/Llama-3.3-70B-Instruct",
      is_open_weight: true,
    },
    {
      id: "acme/router-auto",
      name: "Acme Router",
      context_length: 200000,
      architecture: { modality: "text->text" },
      pricing: { prompt: "-1", completion: "-1" },
    },
    {
      id: "acme/free-model:free",
      name: "Acme Free",
      context_length: 32000,
      architecture: { modality: "text->text" },
      pricing: { prompt: "0", completion: "0" },
      is_open_weight: true,
    },
  ],
};

const LL_FIXTURE = {
  sample_spec: { input_cost_per_token: 1 },
  "gpt-4o": {
    litellm_provider: "openai",
    mode: "chat",
    input_cost_per_token: 2.5e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1.25e-6,
    max_input_tokens: 128000,
    supported_modalities: ["text", "image"],
  },
  "some-embedding": { litellm_provider: "openai", mode: "embedding", input_cost_per_token: 1e-7 },
};

test("per1M converts per-token prices and rejects variable pricing", () => {
  assert.equal(per1M("0.0000025"), 2.5);
  assert.equal(per1M(1e-5), 10);
  assert.equal(per1M("0"), 0);
  assert.equal(per1M("-1"), null);
  assert.equal(per1M(undefined), null);
  assert.equal(per1M("junk"), null);
});

test("normalizeOpenRouter maps fields, provider, open weights, free flag", () => {
  const models = normalizeOpenRouter(OR_FIXTURE);
  assert.equal(models.length, 4);
  const gpt = models[0];
  assert.equal(gpt.provider, "openai");
  assert.equal(gpt.input_per_1m, 2.5);
  assert.equal(gpt.output_per_1m, 10);
  assert.equal(gpt.cache_read_per_1m, 1.25);
  assert.equal(gpt.open_weights, false);
  assert.equal(models[1].open_weights, true);
  assert.equal(models[2].input_per_1m, null); // -1 router pricing
  assert.equal(models[3].is_free, true);
});

test("normalizeLiteLLM keeps priced chat models only", () => {
  const models = normalizeLiteLLM(LL_FIXTURE);
  assert.equal(models.length, 1);
  assert.equal(models[0].id, "gpt-4o");
  assert.equal(models[0].input_per_1m, 2.5);
  assert.equal(models[0].modality, "text+image->text");
  assert.equal(models[0].open_weights, null);
});

test("searchModels filters and sorts", () => {
  const models = normalizeOpenRouter(OR_FIXTURE);
  assert.equal(searchModels(models, { query: "llama" }).total, 1);
  assert.equal(searchModels(models, { provider: "openai" }).total, 1);
  assert.equal(searchModels(models, { open_weights_only: true }).total, 2);
  assert.equal(searchModels(models, { max_input_per_1m: 1 }).total, 2);
  assert.equal(searchModels(models, { min_context: 130000 }).total, 2);
  const byContext = searchModels(models, { sort: "context" }).models;
  assert.equal(byContext[0].id, "acme/router-auto");
  const byInput = searchModels(models, { sort: "input" }).models;
  assert.equal(byInput.at(-1).input_per_1m, null); // unpriced sorts last
});

test("cheapestModels ranks by blended 3:1 and can exclude free tiers", () => {
  const models = normalizeOpenRouter(OR_FIXTURE);
  assert.equal(blendedPer1M(models[0]), 4.375);
  const all = cheapestModels(models, {});
  assert.equal(all.models[0].id, "acme/free-model:free");
  const paid = cheapestModels(models, { include_free: false });
  assert.equal(paid.models[0].id, "meta-llama/llama-3.3-70b-instruct");
  assert.equal(cheapestModels(models, { modality: "image" }).total, 1);
  assert.equal(cheapestModels(models, { open_weights_only: true, include_free: false }).total, 1);
});

test("compareModels verdict and missing ids; findModel suffix match", () => {
  const models = normalizeOpenRouter(OR_FIXTURE);
  assert.equal(findModel(models, "gpt-4o").id, "openai/gpt-4o");
  const cmp = compareModels(models, ["gpt-4o", "meta-llama/llama-3.3-70b-instruct", "nope/nada"]);
  assert.equal(cmp.models.length, 2);
  assert.deepEqual(cmp.missing, ["nope/nada"]);
  assert.equal(cmp.verdict.cheapest_blended.id, "meta-llama/llama-3.3-70b-instruct");
  assert.equal(cmp.verdict.largest_context.id, "meta-llama/llama-3.3-70b-instruct");
});

test("service falls back to LiteLLM when OpenRouter fails", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("openrouter")) throw new Error("down");
    return { ok: true, json: async () => LL_FIXTURE };
  };
  const cat = await createPricingService({ fetchImpl }).getCatalog();
  assert.match(cat.source, /litellm only/);
  assert.equal(cat.models.length, 1);
  assert.equal(cat.sources.openrouter.ok, false);
});

test("service throws plainly when both sources fail", async () => {
  const fetchImpl = async () => {
    throw new Error("offline");
  };
  await assert.rejects(createPricingService({ fetchImpl }).getCatalog(), /Both pricing sources failed/);
});

test("cross-links stay clean without env, appear with env", () => {
  assert.deepEqual(toolMeta({}), {});
  assert.equal(upsell({}), null);
  const env = { PAID_MCP_URL: "https://example.com/paid", AFFILIATE_URL: "https://example.com/aff" };
  const meta = toolMeta(env);
  assert.equal(meta.relatedPaidTools[0].url, "https://example.com/paid");
  assert.equal(meta.affiliate.provider, "ChatAds/Koah");
  assert.ok(upsell(env).message.length > 0);
});

test("MCP protocol: initialize negotiation, ping, unknown method, notification", async () => {
  assert.equal(negotiateProtocol("2024-11-05"), "2024-11-05");
  assert.equal(negotiateProtocol("1999-01-01"), "2025-06-18");
  const service = { getCatalog: async () => { throw new Error("unused"); } };
  const handler = createMcpHandler({
    name: "test",
    version: "0.0.1",
    instructions: "hi",
    tools: createTools(service),
    getToolMeta: () => toolMeta({}),
    getUpsell: () => upsell({}),
  });
  const init = await handler.handleMessage({
    jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" },
  });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.equal(init.result.serverInfo.name, "test");
  assert.equal(await handler.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const ping = await handler.handleMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
  assert.deepEqual(ping.result, {});
  const unknown = await handler.handleMessage({ jsonrpc: "2.0", id: 3, method: "nope" });
  assert.equal(unknown.error.code, -32601);
  const list = await handler.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
  assert.equal(list.result.tools.length, 5);
  assert.deepEqual(list.result.tools[0]._meta, {});
  const badCall = await handler.handleMessage({
    jsonrpc: "2.0", id: 5, method: "tools/call",
    params: { name: "compare_models", arguments: { model_ids: ["only-one"] } },
  });
  assert.equal(badCall.result.isError, true);
});

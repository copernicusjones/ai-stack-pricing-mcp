// Live LLM pricing from two keyless public sources, normalized to USD per
// 1M tokens. OpenRouter is the primary catalog (clean ids, modality, open
// weights); LiteLLM cross-checks single models and serves as the full
// fallback catalog if OpenRouter is down. Cached in memory for 1 hour.

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/models";
export const LITELLM_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

const round6 = (x) => Math.round(x * 1e6) / 1e6;

// Per-token price (string or number) -> USD per 1M tokens. Negative values
// (OpenRouter uses -1 for variable-priced routers) and junk become null.
export function per1M(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return round6(n * 1e6);
}

export function normalizeOpenRouter(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.map((m) => {
    const input = per1M(m.pricing?.prompt);
    const output = per1M(m.pricing?.completion);
    return {
      id: m.id,
      name: m.name || m.id,
      provider: String(m.id).split("/")[0].replace(/^~/, ""),
      input_per_1m: input,
      output_per_1m: output,
      cache_read_per_1m: per1M(m.pricing?.input_cache_read),
      context_length: m.context_length ?? m.top_provider?.context_length ?? null,
      modality: m.architecture?.modality || "text->text",
      open_weights:
        typeof m.is_open_weight === "boolean" ? m.is_open_weight : Boolean(m.hugging_face_id),
      hugging_face_id: m.hugging_face_id || null,
      is_free: input === 0 && output === 0,
      source: "openrouter",
    };
  });
}

const LITELLM_MODES = new Set(["chat", "completion", "responses"]);

export function normalizeLiteLLM(payload) {
  if (!payload || typeof payload !== "object") return [];
  const out = [];
  for (const [id, m] of Object.entries(payload)) {
    if (!m || typeof m !== "object" || id === "sample_spec") continue;
    if (!LITELLM_MODES.has(m.mode)) continue;
    const input = per1M(m.input_cost_per_token);
    const output = per1M(m.output_cost_per_token);
    if (input === null && output === null) continue;
    out.push({
      id,
      name: id,
      provider: m.litellm_provider || String(id).split("/")[0],
      input_per_1m: input,
      output_per_1m: output,
      cache_read_per_1m: per1M(m.cache_read_input_token_cost),
      context_length: m.max_input_tokens ?? m.max_tokens ?? null,
      modality: Array.isArray(m.supported_modalities)
        ? m.supported_modalities.join("+") + "->text"
        : "text->text",
      open_weights: null, // LiteLLM does not publish this; unknown, not false
      hugging_face_id: null,
      is_free: input === 0 && output === 0,
      source: "litellm",
    });
  }
  return out;
}

// Blended price at a 3:1 input:output token ratio (typical chat workload).
export function blendedPer1M(model) {
  if (model.input_per_1m === null || model.output_per_1m === null) return null;
  return round6((3 * model.input_per_1m + model.output_per_1m) / 4);
}

export function withBlended(model) {
  return { ...model, blended_per_1m: blendedPer1M(model) };
}

const clampLimit = (limit, fallback = 20) =>
  Math.min(100, Math.max(1, Math.floor(Number(limit)) || fallback));

export function searchModels(models, opts = {}) {
  const {
    query,
    provider,
    open_weights_only = false,
    max_input_per_1m,
    min_context,
    sort = "input",
    limit,
  } = opts;
  let rows = models.filter((m) => {
    if (query) {
      const q = String(query).toLowerCase();
      if (!m.id.toLowerCase().includes(q) && !m.name.toLowerCase().includes(q)) return false;
    }
    if (provider && m.provider.toLowerCase() !== String(provider).toLowerCase()) return false;
    if (open_weights_only && m.open_weights !== true) return false;
    if (max_input_per_1m !== undefined && max_input_per_1m !== null) {
      if (m.input_per_1m === null || m.input_per_1m > Number(max_input_per_1m)) return false;
    }
    if (min_context !== undefined && min_context !== null) {
      if (!m.context_length || m.context_length < Number(min_context)) return false;
    }
    return true;
  });
  const key = {
    input: (m) => m.input_per_1m,
    output: (m) => m.output_per_1m,
    context: (m) => (m.context_length ? -m.context_length : null),
    blended: (m) => blendedPer1M(m),
  }[sort] || ((m) => m.input_per_1m);
  rows = rows
    .map((m) => ({ m, k: key(m) }))
    .sort((a, b) => (a.k === null) - (b.k === null) || (a.k ?? 0) - (b.k ?? 0))
    .map(({ m }) => m);
  return { total: rows.length, models: rows.slice(0, clampLimit(limit)).map(withBlended) };
}

export function cheapestModels(models, opts = {}) {
  const { min_context, modality, open_weights_only = false, include_free = true, limit } = opts;
  const rows = models
    .filter((m) => blendedPer1M(m) !== null)
    .filter((m) => include_free || !m.is_free)
    .filter((m) => !open_weights_only || m.open_weights === true)
    .filter((m) => !min_context || (m.context_length && m.context_length >= Number(min_context)))
    .filter(
      (m) => !modality || m.modality.toLowerCase().includes(String(modality).toLowerCase())
    )
    .sort((a, b) => blendedPer1M(a) - blendedPer1M(b));
  return {
    ranked_by: "blended price per 1M tokens (3:1 input:output)",
    total: rows.length,
    models: rows.slice(0, clampLimit(limit)).map(withBlended),
  };
}

// Exact id, then case-insensitive, then suffix ("gpt-4o" -> "openai/gpt-4o").
export function findModel(models, id) {
  if (!id) return null;
  const wanted = String(id).trim();
  return (
    models.find((m) => m.id === wanted) ||
    models.find((m) => m.id.toLowerCase() === wanted.toLowerCase()) ||
    models.find((m) => m.id.toLowerCase().endsWith("/" + wanted.toLowerCase())) ||
    null
  );
}

export function compareModels(models, ids) {
  const found = [];
  const missing = [];
  for (const id of ids) {
    const m = findModel(models, id);
    if (m) found.push(withBlended(m));
    else missing.push(id);
  }
  const pick = (fn, dir = 1) => {
    const priced = found.filter((m) => fn(m) !== null && fn(m) !== undefined);
    if (!priced.length) return null;
    const best = priced.reduce((a, b) => (dir * fn(a) <= dir * fn(b) ? a : b));
    return { id: best.id, value: fn(best) };
  };
  return {
    models: found,
    missing,
    verdict: {
      cheapest_input: pick((m) => m.input_per_1m),
      cheapest_output: pick((m) => m.output_per_1m),
      cheapest_blended: pick((m) => m.blended_per_1m),
      largest_context: pick((m) => m.context_length, -1),
    },
  };
}

export function createPricingService({
  fetchImpl = fetch,
  now = Date.now,
  ttlMs = 60 * 60 * 1000,
} = {}) {
  let cache = null; // { at, value }

  async function fetchJson(url) {
    const res = await fetchImpl(url, {
      headers: { "user-agent": "mcp-ai-stack-pricing/0.1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return res.json();
  }

  async function load() {
    const [or, ll] = await Promise.allSettled([
      fetchJson(OPENROUTER_URL).then(normalizeOpenRouter),
      fetchJson(LITELLM_URL).then(normalizeLiteLLM),
    ]);
    const openrouterModels = or.status === "fulfilled" ? or.value : [];
    const litellmModels = ll.status === "fulfilled" ? ll.value : [];
    if (!openrouterModels.length && !litellmModels.length) {
      throw new Error(
        `Both pricing sources failed. OpenRouter: ${or.reason?.message}. LiteLLM: ${ll.reason?.message}.`
      );
    }
    const useOpenRouter = openrouterModels.length > 0;
    return {
      models: useOpenRouter ? openrouterModels : litellmModels,
      openrouterModels,
      litellmModels,
      source: useOpenRouter
        ? litellmModels.length
          ? "openrouter (catalog) + litellm (cross-check)"
          : "openrouter only (litellm unavailable)"
        : "litellm only (openrouter unavailable)",
      fetched_at: new Date(now()).toISOString(),
      sources: {
        openrouter: {
          url: OPENROUTER_URL,
          ok: or.status === "fulfilled",
          model_count: openrouterModels.length,
          error: or.status === "rejected" ? String(or.reason?.message || or.reason) : null,
        },
        litellm: {
          url: LITELLM_URL,
          ok: ll.status === "fulfilled",
          model_count: litellmModels.length,
          error: ll.status === "rejected" ? String(ll.reason?.message || ll.reason) : null,
        },
      },
    };
  }

  async function getCatalog() {
    if (cache && now() - cache.at < ttlMs) return cache.value;
    try {
      const value = await load();
      cache = { at: now(), value };
      return value;
    } catch (err) {
      if (cache) return { ...cache.value, stale: true, stale_reason: err.message };
      throw err;
    }
  }

  return { getCatalog };
}

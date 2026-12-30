import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");

// Live test: spawn the real server, speak MCP over stdio, call real tools
// against the real OpenRouter/LiteLLM endpoints. Fails plainly if a source
// is down — that is the point.
test("live stdio session: initialize, tools/list, pricing_sources, search_models", async () => {
  const proc = spawn(process.execPath, [entry], { stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map();
  let buffer = "";
  proc.stdout.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 1;
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 60000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  try {
    const init = await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "live-test", version: "0" },
    });
    assert.equal(init.result.serverInfo.name, "mcp-ai-stack-pricing");
    assert.equal(init.result.protocolVersion, "2025-06-18");
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

    const list = await request("tools/list");
    assert.deepEqual(
      list.result.tools.map((t) => t.name).sort(),
      ["cheapest_models", "compare_models", "model_details", "pricing_sources", "search_models"]
    );

    const sources = await request("tools/call", { name: "pricing_sources", arguments: {} });
    assert.notEqual(sources.result.isError, true, sources.result.content?.[0]?.text);
    const sc = sources.result.structuredContent;
    assert.ok(sc.catalog_model_count > 100, `catalog too small: ${sc.catalog_model_count}`);
    assert.ok(sc.sources.openrouter.ok || sc.sources.litellm.ok, "at least one source must be up");
    console.log(
      `live sources: openrouter=${sc.sources.openrouter.model_count} litellm=${sc.sources.litellm.model_count} source="${sc.source}"`
    );

    const search = await request("tools/call", {
      name: "search_models",
      arguments: { query: "gpt", limit: 3 },
    });
    assert.notEqual(search.result.isError, true, search.result.content?.[0]?.text);
    assert.ok(search.result.structuredContent.models.length > 0);
    assert.ok(search.result.structuredContent.models[0].input_per_1m !== undefined);
  } finally {
    proc.kill();
  }
});

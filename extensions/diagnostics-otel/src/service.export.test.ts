import http from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { expect, test, vi } from "vitest";

import { emitDiagnosticEvent } from "crocbot/plugin-sdk";
import { getLogger } from "../../../src/logging/logger.js";
import { createDiagnosticsOtelService } from "./service.js";

test("exports a diagnostic event and log to a local collector", async () => {
  const requests = new Map<string, string>();
  const collector = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.set(req.url ?? "", Buffer.concat(chunks).toString());
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  collector.listen(0, "127.0.0.1");
  await once(collector, "listening");
  const address = collector.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener");

  const service = createDiagnosticsOtelService();
  const ctx = {
    config: {
      diagnostics: {
        enabled: true,
        otel: { enabled: true, endpoint: `http://127.0.0.1:${address.port}`, logs: true },
      },
    },
    stateDir: tmpdir(),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
  try {
    try {
      await service.start(ctx);
      emitDiagnosticEvent({
        type: "webhook.processed",
        channel: "telegram",
        updateType: "message",
        durationMs: 10,
      });
      getLogger().info("local telemetry test");
    } finally {
      await service.stop?.(ctx);
    }
    expect(requests.get("/v1/logs")).toContain("local telemetry test");
    expect(requests.get("/v1/metrics")).toContain("crocbot.webhook.duration_ms");
    expect(requests.get("/v1/traces")).toContain("crocbot.webhook.processed");
  } finally {
    await new Promise<void>((resolve) => collector.close(() => resolve()));
  }
});

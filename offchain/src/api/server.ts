import "dotenv/config";
import { loadEnv } from "../config/env.js";
import { createProvider } from "../config/provider.js";
import { EnactBpmnContract } from "../contract/builder.js";
import { InMemoryCaseStore } from "../ports/caseStore.js";
import { EnactmentService } from "../service/enactmentService.js";
import { createApp } from "./app.js";

export function startServer() {
  const env = loadEnv();
  const provider = createProvider({
    network: env.network,
    ...(env.provider ? { provider: env.provider } : {}),
    ...(env.koiosApiKey ? { koiosApiKey: env.koiosApiKey } : {}),
    ...(env.blockfrostApiKey ? { blockfrostApiKey: env.blockfrostApiKey } : {}),
  });

  const submitter =
    provider && typeof provider.submitTx === "function"
      ? { submitTx: provider.submitTx.bind(provider) }
      : undefined;

  const contract = new EnactBpmnContract({
    network: env.network,
    ...(provider ? { provider } : {}),
    ...(submitter ? { submitter } : {}),
  });

  const caseStore = new InMemoryCaseStore(
    env.caseStorePath ? { filePath: env.caseStorePath } : undefined,
  );

  const service = new EnactmentService({
    contract,
    caseStore,
    ...(provider ? { provider } : {}),
    ...(submitter ? { submitter } : {}),
  });

  const app = createApp(service);
  const server = app.listen(env.port, () => {
    const health = service.getHealth();
    console.log(
      `[enact-bpmn-api] listening on http://localhost:${env.port} ` +
        `(network=${health.network}, policyId=${health.policyId}, providerConfigured=${health.providerConfigured})`,
    );
  });

  return { app, server, service };
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isDirectEntry) {
  startServer();
}

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { SafetyStrategy } from "./runCodexExec";
import { checkOutput } from "./checkOutput";

const MODEL_PROVIDER = "codex-action-responses-proxy";

export async function writeProxyConfig(
  codexHome: string,
  port: number,
  safetyStrategy: SafetyStrategy,
  codexUser: string | null
): Promise<void> {
  const configPath = path.join(codexHome, "config.toml");
  const header = `# Added by codex-action.
model_provider = "${MODEL_PROVIDER}"


`;
  const table = `

# Added by codex-action.
[model_providers.${MODEL_PROVIDER}]
name = "Codex Action Responses Proxy"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
`;

  if (safetyStrategy === "unprivileged-user") {
    if (codexUser == null) {
      throw new Error(
        "codex-user must be specified for the unprivileged-user safety strategy"
      );
    }

    // Read and replace the config as the account that owns the Codex home.
    await checkOutput([
      "sudo",
      "-n",
      "-u",
      codexUser,
      "--",
      "/usr/bin/env",
      "-i",
      process.execPath,
      "--disable-sigusr1",
      path.join(__dirname, "../scripts/writeUnprivilegedProxyConfig.mjs"),
      path.resolve(configPath),
      header,
      table,
      String(0o666 & ~process.umask()),
    ]);
    return;
  }

  let existing = "";
  try {
    existing = await fs.readFile(configPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  await fs.mkdir(codexHome, { recursive: true });
  await fs.writeFile(configPath, `${header}${existing}${table}`, "utf8");
}

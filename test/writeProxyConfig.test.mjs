import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const actionPath = fileURLToPath(new URL("../action.yml", import.meta.url));
const mainPath = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const username = userInfo().username;
const canRunAsCurrentUser =
  process.platform !== "win32" &&
  process.getuid?.() !== 0 &&
  spawnSync("sudo", ["-n", "-u", username, "--", "true"], {
    stdio: "ignore",
  }).status === 0;
const canTestRootOwned =
  canRunAsCurrentUser &&
  spawnSync("sudo", ["-n", "--", "true"], { stdio: "ignore" }).status === 0;

const originalConfig = `model = "synthetic-model"
approval_policy = "never"

[history]
persistence = "none"
`;

function createCase(t, name) {
  const root = mkdtempSync(path.join(tmpdir(), `codex-proxy-config-${name}-`));
  const home = path.join(root, "codex-home");
  const config = path.join(home, "config.toml");
  mkdirSync(home, { mode: 0o755 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { home, config };
}

function writeConfig(home) {
  const result = spawnSync(
    process.execPath,
    [
      mainPath,
      "write-proxy-config",
      "--codex-home",
      home,
      "--port",
      "12345",
      "--safety-strategy",
      "unprivileged-user",
      "--codex-user",
      username,
    ],
    { encoding: "utf8", timeout: 10_000 }
  );
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function assertProxyConfig(contents) {
  assert.match(contents, /model_provider = "codex-action-responses-proxy"/);
  assert.match(contents, /base_url = "http:\/\/127\.0\.0\.1:12345\/v1"/);
  assert.match(contents, /wire_api = "responses"/);
}

function assertNoTempArtifacts(home) {
  assert.deepEqual(
    readdirSync(home).filter((entry) => entry.startsWith(".codex-config-")),
    []
  );
}

test("Write Codex proxy config forwards codex-user", () => {
  const action = readFileSync(actionPath, "utf8");
  const start = action.indexOf("    - name: Write Codex proxy config\n");
  const end = action.indexOf("\n    - name: ", start + 1);
  assert.notEqual(start, -1);
  const step = action.slice(start, end);
  assert.match(step, /CODEX_USER: \$\{\{ inputs\['codex-user'\] \}\}/);
  assert.match(step, /--codex-user "\$CODEX_USER"/);
});

test(
  "unprivileged writer creates a missing config as codex-user",
  { skip: !canRunAsCurrentUser },
  (t) => {
    const { home, config } = createCase(t, "missing");
    const result = writeConfig(home);
    assert.equal(result.status, 0, result.stderr);

    const stat = lstatSync(config);
    assert.equal(stat.uid, process.getuid());
    assert.equal(stat.gid, process.getgid());
    assert.equal(stat.mode & 0o7777, 0o666 & ~process.umask());
    assertProxyConfig(readFileSync(config, "utf8"));
    assertNoTempArtifacts(home);
  }
);

test(
  "unprivileged writer preserves a codex-user-owned 0600 config",
  { skip: !canRunAsCurrentUser },
  (t) => {
    const { home, config } = createCase(t, "owned");
    writeFileSync(config, originalConfig, { mode: 0o600 });
    chmodSync(config, 0o600);
    const before = lstatSync(config);

    const result = writeConfig(home);
    assert.equal(result.status, 0, result.stderr);

    const after = lstatSync(config);
    const contents = readFileSync(config, "utf8");
    assert.equal(after.uid, before.uid);
    assert.equal(after.gid, before.gid);
    assert.equal(after.mode & 0o7777, 0o600);
    assert.notEqual(after.ino, before.ino);
    assert.match(contents, /model = "synthetic-model"/);
    assert.match(contents, /approval_policy = "never"/);
    assert.match(contents, /\[history\]\npersistence = "none"/);
    assertProxyConfig(contents);
    assertNoTempArtifacts(home);
  }
);

test(
  "unprivileged writer leaves a root-owned 0600 config unchanged",
  { skip: !canTestRootOwned },
  (t) => {
    const { home, config } = createCase(t, "root-owned");
    writeFileSync(config, originalConfig, { mode: 0o600 });
    chmodSync(config, 0o600);
    const chown = spawnSync("sudo", ["-n", "--", "chown", "0:0", config], {
      encoding: "utf8",
    });
    assert.equal(chown.status, 0, chown.stderr);
    const before = lstatSync(config);

    const result = writeConfig(home);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /EACCES[\s\S]*config\.toml/);

    const after = lstatSync(config);
    assert.equal(after.uid, before.uid);
    assert.equal(after.gid, before.gid);
    assert.equal(after.mode, before.mode);
    assert.equal(after.ino, before.ino);
    assert.equal(after.size, before.size);
    const read = spawnSync("sudo", ["-n", "--", "cat", config], {
      encoding: "utf8",
    });
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.stdout, originalConfig);
    assertNoTempArtifacts(home);
  }
);

import { constants } from "node:fs";
import { mkdtemp, open, rename, rm, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";

async function readExistingConfig(configPath) {
  let file;
  try {
    file = await open(
      configPath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }

  try {
    const stat = await file.stat();
    if (!stat.isFile()) {
      throw new Error("Existing config.toml must be a regular file");
    }

    return {
      bytes: await file.readFile(),
      uid: stat.uid,
      gid: stat.gid,
      mode: stat.mode & 0o7777,
    };
  } finally {
    await file.close();
  }
}

const [configPath, header, table, defaultMode] = process.argv.slice(2);
const original = await readExistingConfig(configPath);
const { bytes, uid, gid, mode } = original ?? {
  bytes: Buffer.alloc(0),
  uid: process.getuid(),
  gid: process.getgid(),
  mode: Number(defaultMode),
};

const tempDir = await mkdtemp(join(dirname(configPath), ".codex-config-"));
const tempConfig = join(tempDir, "config.toml");
try {
  const file = await open(tempConfig, "wx", 0o600);
  try {
    await file.writeFile(
      Buffer.concat([Buffer.from(header), bytes, Buffer.from(table)])
    );
    const tempStat = await file.stat();
    if (tempStat.uid !== uid || tempStat.gid !== gid) {
      await file.chown(uid, gid);
    }
    await file.chmod(mode);
    await file.sync();
  } finally {
    await file.close();
  }

  await rename(tempConfig, configPath);
} finally {
  await rm(tempConfig, { force: true });
  await rmdir(tempDir);
}

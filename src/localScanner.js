const crypto = require("crypto");
const { createReadStream } = require("fs");
const fs = require("fs/promises");
const path = require("path");

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectFiles(dir, baseDir = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const absolutePath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...await collectFiles(absolutePath, baseDir));
      continue;
    }

    if (!entry.isFile()) continue;

    files.push({
      absolutePath,
      relativePath: path.relative(baseDir, absolutePath).replace(/\\/g, "/"),
    });
  }

  return files;
}

async function md5File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("md5");
    const stream = createReadStream(filePath);

    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function scanLocalMods(modsDir) {
  if (!await fileExists(modsDir)) {
    throw new Error(`Pasta de mods nao encontrada: ${modsDir}`);
  }

  const files = await collectFiles(modsDir);

  return Promise.all(files.map(async (file) => {
    const stat = await fs.stat(file.absolutePath);

    return {
      path: file.relativePath,
      size: stat.size,
      md5: await md5File(file.absolutePath),
      modifiedAt: stat.mtime.toISOString(),
      absolutePath: file.absolutePath,
    };
  }));
}

module.exports = {
  scanLocalMods,
};

const path = require("path");

const { r2, local } = require("./config");
const { downloadFile, uploadFile, uploadLargeFile } = require("./r2");
const {
  createManifest,
  diffManifests,
  parseManifest,
} = require("./manifest");
const { scanLocalMods } = require("./localScanner");

function toRemotePath(filePath) {
  return [r2.remoteRootPath, filePath]
    .filter(Boolean)
    .join("/");
}

async function readRemoteManifest() {
  try {
    const manifestPath = toRemotePath(r2.manifestFileName);
    const rawManifest = await downloadFile(manifestPath);

    return parseManifest(rawManifest);
  } catch (error) {
    // Bucket vazio ou manifest inexistente
    return {
      generatedAt: null,
      files: [],
    };
  }
}

async function publishMods() {
  const localFiles = await scanLocalMods(local.modsDir);
  const remoteManifest = await readRemoteManifest();

  const diff = diffManifests(localFiles, remoteManifest);

  let uploaded = 0;

  for (const file of diff.changed) {
    const fileName = path.basename(file.path);

    if (local.uploadExcludeFiles.includes(fileName)) {
      console.log(`⏭ Ignorando ${fileName} (UPLOAD_EXCLUDE_FILES)`);
      continue;
    }

    console.log(`⬆ Enviando ${file.path}`);

    await uploadLargeFile(
      toRemotePath(file.path),
      file.absolutePath
    );

    uploaded++;
  }

  const manifest = createManifest(localFiles);

  await uploadFile(
    toRemotePath(r2.manifestFileName),
    Buffer.from(JSON.stringify(manifest, null, 2))
  );

  return {
    localDir: local.modsDir,
    remoteRootPath: r2.remoteRootPath,
    total: localFiles.length,
    uploaded,
    unchanged: diff.unchanged.length,
    removed: diff.removed,
    manifestPath: toRemotePath(r2.manifestFileName),
  };
}

module.exports = {
  publishMods,
};

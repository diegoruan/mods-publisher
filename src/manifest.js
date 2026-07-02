function createManifest(files) {
  const manifestFiles = files
    .map(({ path, size, md5, modifiedAt }) => ({ path, size, md5, modifiedAt }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    files: manifestFiles,
  };
}

function parseManifest(rawManifest) {
  if (!rawManifest) {
    return { version: 1, generatedAt: null, files: [] };
  }

  if (typeof rawManifest === "string") {
    return JSON.parse(rawManifest);
  }

  if (Buffer.isBuffer(rawManifest)) {
    return JSON.parse(rawManifest.toString("utf8"));
  }

  return rawManifest;
}

function indexManifest(manifest) {
  return new Map((manifest.files || []).map((file) => [file.path, file]));
}

function diffManifests(localFiles, remoteManifest) {
  const remoteFiles = indexManifest(remoteManifest);
  const localPaths = new Set(localFiles.map((file) => file.path));

  const changed = localFiles.filter((file) => {
    const remoteFile = remoteFiles.get(file.path);
    return !remoteFile || remoteFile.md5 !== file.md5 || remoteFile.size !== file.size;
  });

  const removed = (remoteManifest.files || [])
    .filter((file) => !localPaths.has(file.path));

  return {
    changed,
    removed,
    unchanged: localFiles.length - changed.length,
  };
}

function diffForUpdate(localFiles, remoteManifest) {
  const localFilesMap = new Map(localFiles.map((f) => [f.path, f]));
  const remoteFiles = remoteManifest.files || [];

  const toDownload = [];
  const unchanged = [];

  for (const remoteFile of remoteFiles) {
    const localFile = localFilesMap.get(remoteFile.path);
    if (!localFile || localFile.md5 !== remoteFile.md5 || localFile.size !== remoteFile.size) {
      toDownload.push(remoteFile);
    } else {
      unchanged.push(remoteFile);
    }
  }

  const remotePaths = new Set(remoteFiles.map((f) => f.path));
  const toDelete = localFiles.filter((localFile) => {
    return localFile.path !== "manifest.json" && !remotePaths.has(localFile.path);
  });

  return {
    toDownload,
    toDelete,
    unchanged: unchanged.length,
  };
}

module.exports = {
  createManifest,
  diffManifests,
  diffForUpdate,
  parseManifest,
};

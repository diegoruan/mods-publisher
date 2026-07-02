const { local } = require("./config");

function normalizePath(filePath) {
  return filePath.replace(/\\/g, "/");
}

// ========================
// IGNORE ENGINE (usa config diretamente)
// ========================

function shouldIgnore(filePath) {
  const ignorePatterns = local.uploadExcludeFiles || [];
  const normalized = normalizePath(filePath);

  return ignorePatterns.some((pattern) => {
    if (!pattern) return false;

    const p = normalizePath(pattern);

    // pasta
    if (p.endsWith("/")) {
      return normalized.startsWith(p);
    }

    // pasta/*
    if (p.endsWith("/*")) {
      const base = p.slice(0, -2);
      return normalized.startsWith(base + "/");
    }

    // *.ext
    if (p.startsWith("*.")) {
      const ext = p.slice(1);
      return normalized.endsWith(ext);
    }

    // fallback
    return normalized.includes(p);
  });
}

// ========================
// CREATE MANIFEST
// ========================

function createManifest(files) {
  const manifestFiles = files
    .filter((f) => !shouldIgnore(f.path))
    .map(({ path, size, md5, modifiedAt }) => ({
      path: normalizePath(path),
      size,
      md5,
      modifiedAt,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    files: manifestFiles,
  };
}

// ========================
// PARSE
// ========================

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

// ========================
// INDEX
// ========================

function indexManifest(manifest) {
  return new Map((manifest.files || []).map((f) => [f.path, f]));
}

// ========================
// DIFF LOCAL → REMOTE
// ========================

function diffManifests(localFiles, remoteManifest) {
  const remoteFiles = indexManifest(remoteManifest);

  const filteredLocal = localFiles.filter((f) => !shouldIgnore(f.path));

  const localPaths = new Set(filteredLocal.map((f) => f.path));

  const changed = filteredLocal.filter((file) => {
    const remoteFile = remoteFiles.get(file.path);

    return (
      !remoteFile ||
      remoteFile.md5 !== file.md5 ||
      remoteFile.size !== file.size
    );
  });

  const removed = (remoteManifest.files || []).filter(
    (f) => !localPaths.has(f.path)
  );

  return {
    changed,
    removed,
    unchanged: filteredLocal.length - changed.length,
  };
}

// ========================
// DIFF REMOTE → LOCAL
// ========================

function diffForUpdate(localFiles, remoteManifest) {
  const filteredLocal = localFiles.filter((f) => !shouldIgnore(f.path));

  const localFilesMap = new Map(filteredLocal.map((f) => [f.path, f]));

  const filteredRemote = (remoteManifest.files || []).filter(
    (f) => !shouldIgnore(f.path)
  );

  const toDownload = [];
  const unchanged = [];

  for (const remoteFile of filteredRemote) {
    const localFile = localFilesMap.get(remoteFile.path);

    if (
      !localFile ||
      localFile.md5 !== remoteFile.md5 ||
      localFile.size !== remoteFile.size
    ) {
      toDownload.push(remoteFile);
    } else {
      unchanged.push(remoteFile);
    }
  }

  const remotePaths = new Set(filteredRemote.map((f) => f.path));

  const toDelete = filteredLocal.filter((localFile) => {
    return (
      localFile.path !== "manifest.json" &&
      !remotePaths.has(localFile.path)
    );
  });

  return {
    toDownload,
    toDelete,
    unchanged: unchanged.length,
  };
}

module.exports = {
  createManifest,
  parseManifest,
  indexManifest,
  diffManifests,
  diffForUpdate,
  shouldIgnore,
};

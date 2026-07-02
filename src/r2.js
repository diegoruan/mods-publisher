const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { pipeline } = require("stream/promises");

const {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

const { Upload } = require("@aws-sdk/lib-storage");

const { r2 } = require("./config");

const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB

function requireConfig() {
  const missing = [
    "accountId",
    "accessKeyId",
    "secretAccessKey",
    "bucketName",
  ].filter((key) => !r2[key]);

  if (missing.length) {
    throw new Error(
      `Variáveis de ambiente do R2 não configuradas: ${missing.join(", ")}`
    );
  }
}

let client = null;

function getClient() {
  if (client) return client;

  requireConfig();

  client = new S3Client({
    region: "auto",
    endpoint: r2.endpoint,
    credentials: {
      accessKeyId: r2.accessKeyId,
      secretAccessKey: r2.secretAccessKey,
    },
  });

  return client;
}

function normalizeKey(remotePath = "") {
  return remotePath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isNotFoundError(error) {
  const code = error.name || error.Code || error.code;

  return (
    code === "NoSuchKey" ||
    code === "NotFound" ||
    error.$metadata?.httpStatusCode === 404
  );
}

function formatSize(bytes) {
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;

  if (bytes >= gb) {
    return `${(bytes / gb).toFixed(2)} GB`;
  }

  return `${(bytes / mb).toFixed(2)} MB`;
}

function createProgressBar(percent, width = 30) {
  const filled = Math.floor((percent / 100) * width);

  return (
    "█".repeat(filled) +
    "░".repeat(width - filled)
  );
}

async function listFiles(remotePath = r2.remoteRootPath) {
  const prefix = normalizeKey(remotePath ? `${remotePath}/` : "");

  const items = [];

  let continuationToken;

  do {
    const command = new ListObjectsV2Command({
      Bucket: r2.bucketName,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    });

    const response = await getClient().send(command);

    (response.Contents || []).forEach((object) => {
      items.push({
        name: object.Key.slice(prefix.length),
        key: object.Key,
        size: object.Size,
        lastModified: object.LastModified,
      });
    });

    continuationToken = response.IsTruncated
      ? response.NextContinuationToken
      : undefined;
  } while (continuationToken);

  return items;
}

async function downloadFile(remotePath) {
  try {
    const command = new GetObjectCommand({
      Bucket: r2.bucketName,
      Key: normalizeKey(remotePath),
    });

    const response = await getClient().send(command);

    const chunks = [];

    for await (const chunk of response.Body) {
      chunks.push(chunk);
    }

    return Buffer.concat(chunks);
  } catch (error) {
    if (isNotFoundError(error)) return null;

    throw error;
  }
}

async function downloadLargeFile(remotePath, localPath) {
  try {
    const command = new GetObjectCommand({
      Bucket: r2.bucketName,
      Key: normalizeKey(remotePath),
    });

    const response = await getClient().send(command);

    await fsp.mkdir(path.dirname(localPath), {
      recursive: true,
    });

    await pipeline(
      response.Body,
      fs.createWriteStream(localPath)
    );
  } catch (error) {
    if (isNotFoundError(error)) return null;

    throw error;
  }
}

async function uploadFile(remotePath, buffer) {
  const command = new PutObjectCommand({
    Bucket: r2.bucketName,
    Key: normalizeKey(remotePath),
    Body: buffer,
  });

  return getClient().send(command);
}

async function uploadLargeFile(remotePath, localPath) {
  const stat = await fsp.stat(localPath);

  if (stat.size < LARGE_FILE_THRESHOLD) {
    console.log(
      `📤 ${path.basename(localPath)} (${formatSize(stat.size)})`
    );

    const buffer = await fsp.readFile(localPath);

    await uploadFile(remotePath, buffer);

    console.log("   ✔ 100%");
    return;
  }

  console.log(
    `📤 ${path.basename(localPath)} (${formatSize(stat.size)})`
  );

  const upload = new Upload({
    client: getClient(),
    params: {
      Bucket: r2.bucketName,
      Key: normalizeKey(remotePath),
      Body: fs.createReadStream(localPath),
    },
    queueSize: 4,
    partSize: LARGE_FILE_THRESHOLD,
  });

  let lastPercent = -1;

  upload.on("httpUploadProgress", (progress) => {
    if (!progress.total) return;

    const percent = Math.floor(
      (progress.loaded / progress.total) * 100
    );

    if (percent === lastPercent) return;

    lastPercent = percent;

    const bar = createProgressBar(percent);

    process.stdout.write(
      `\r[${bar}] ${percent}% (${formatSize(
        progress.loaded
      )}/${formatSize(progress.total)})`
    );
  });

  await upload.done();

  process.stdout.write("\n");
}

async function deleteFile(remotePath) {
  const command = new DeleteObjectCommand({
    Bucket: r2.bucketName,
    Key: normalizeKey(remotePath),
  });

  return getClient().send(command);
}

module.exports = {
  listFiles,
  downloadFile,
  downloadLargeFile,
  uploadFile,
  uploadLargeFile,
  deleteFile,
};

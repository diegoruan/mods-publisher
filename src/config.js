const path = require("path");
const os = require("os");
require("dotenv").config();

const projectRoot = path.resolve(__dirname, "..");
const defaultModsDir = path.join(os.homedir(),"Documents","Euro Truck Simulator 2","mod");

module.exports = {
  projectRoot,
  r2: {
    accountId: process.env.R2_ACCOUNT_ID,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    bucketName: process.env.R2_BUCKET_NAME,
    endpoint: process.env.R2_ENDPOINT || (process.env.R2_ACCOUNT_ID
      ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : undefined),
    publicBaseUrl: process.env.R2_PUBLIC_BASE_URL || "",
    remoteRootPath: process.env.REMOTE_ROOT_PATH || "RBR-Mods",
    manifestFileName: process.env.MANIFEST_FILE_NAME || "manifest.json",
  },
  local: {
    modsDir: process.env.MODS_DIR || defaultModsDir,
    uploadExcludeFiles:(process.env.UPLOAD_EXCLUDE_FILES||"").split(",").map(f=>f.trim()).filter(Boolean),
  },
};

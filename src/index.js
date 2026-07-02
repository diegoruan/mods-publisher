const { listFiles } = require("./r2");
const { r2, local } = require("./config");
const { scanLocalMods } = require("./localScanner");
const { publishMods } = require("./sync");

async function runScan() {
  const files = await scanLocalMods(local.modsDir);

  console.log(`\nArquivos locais em "${local.modsDir}":`);
  files.forEach((file) => console.log("-", file.path, file.md5));
  console.log(`\nTotal: ${files.length}`);
}

async function runList() {
  const files = await listFiles(r2.remoteRootPath);

  console.log(
    `\nArquivos remotos em "${r2.remoteRootPath}" (bucket "${r2.bucketName}"):`
  );

  files.forEach((file) => console.log("-", file.name));
}

async function runPublish() {
  const result = await publishMods();

  console.log("\nPublish concluído");
  console.log("Pasta local:", result.localDir);
  console.log("Pasta remota:", result.remoteRootPath);
  console.log("Arquivos locais:", result.total);
  console.log("Uploads feitos:", result.uploaded);
  console.log("Sem mudanças:", result.unchanged);
  console.log("Manifest remoto:", result.manifestPath);

  if (result.removed.length > 0) {
    console.log("\nArquivos removidos do manifest local:");
    result.removed.forEach((file) => console.log("-", file.path));
  }
}

async function main() {
  const command = process.argv[2] || "publish";

  console.log("Iniciando Mods Publisher...\n");

  switch (command) {
    case "scan":
      await runScan();
      break;

    case "list":
      await runList();
      break;

    case "publish":
      await runPublish();
      break;

    default:
      throw new Error(
        `Comando desconhecido: ${command}. Use "publish", "list" ou "scan".`
      );
  }
}

main().catch((error) => {
  console.error("\nErro:", error.message);

  if (process.env.DEBUG === "true") {
    console.error(error.stack);
  }

  process.exit(1);
});

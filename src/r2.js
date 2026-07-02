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
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
} = require("@aws-sdk/client-s3");

const { r2 } = require("./config");

// ========================
// CONFIG OTIMIZADA
// ========================

const LARGE_FILE_THRESHOLD = 50 * 1024 * 1024;
const MULTIPART_CHUNK_SIZE = 64 * 1024 * 1024; // 64MB
const MAX_CONCURRENT_UPLOADS = 6; // Upload de 6 partes simultâneas
const MAX_RETRIES = 2;
const UPLOAD_TIMEOUT = 600000; // 10 minutos
const SMALL_FILE_TIMEOUT = 30000; // 30 segundos para arquivos pequenos

// ========================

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

  console.log('🔧 Configurando cliente S3 otimizado...');
  console.log('  Endpoint:', r2.endpoint);
  console.log('  Bucket:', r2.bucketName);

  client = new S3Client({
    region: "auto",
    endpoint: r2.endpoint,
    credentials: {
      accessKeyId: r2.accessKeyId,
      secretAccessKey: r2.secretAccessKey,
    },
    requestTimeout: UPLOAD_TIMEOUT,
    connectionTimeout: 30000,
    maxAttempts: 3,
    requestHandler: {
      connectionTimeout: 30000,
      socketTimeout: UPLOAD_TIMEOUT,
      maxSockets: 50,
    },
  });

  return client;
}

// ========================
// FUNÇÕES AUXILIARES
// ========================

function normalizeKey(remotePath = "") {
  return remotePath
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .join("/");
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
  if (!bytes || bytes === 0) return "0 MB";
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  return `${(bytes / mb).toFixed(2)} MB`;
}

function formatSpeed(bytesPerSecond) {
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(bytesPerSecond / 1024).toFixed(2)} KB/s`;
}

function createProgressBar(percent, width = 30) {
  const safe = Math.max(0, Math.min(100, percent));
  const filled = Math.floor((safe / 100) * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

// ========================
// LIST
// ========================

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

// ========================
// DOWNLOAD SMALL
// ========================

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

// ========================
// DOWNLOAD LARGE
// ========================

async function downloadLargeFile(remotePath, localPath) {
  try {
    const command = new GetObjectCommand({
      Bucket: r2.bucketName,
      Key: normalizeKey(remotePath),
    });

    const response = await getClient().send(command);
    await fsp.mkdir(path.dirname(localPath), { recursive: true });

    await pipeline(
      response.Body,
      fs.createWriteStream(localPath, {
        highWaterMark: MULTIPART_CHUNK_SIZE,
      })
    );

    return localPath;
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

// ========================
// UPLOAD SMALL (COM TIMEOUT)
// ========================

async function uploadFile(remotePath, buffer) {
  const command = new PutObjectCommand({
    Bucket: r2.bucketName,
    Key: normalizeKey(remotePath),
    Body: buffer,
  });

  // Adicionar timeout para arquivos pequenos também
  return Promise.race([
    getClient().send(command),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Timeout no upload simples')), SMALL_FILE_TIMEOUT)
    )
  ]);
}

// ========================
// UPLOAD LARGE - VERSÃO ULTRA RÁPIDA (COM TRATAMENTO DE ERRO)
// ========================

async function uploadLargeFile(remotePath, localPath) {
  let stat;
  
  // Verificar arquivo primeiro
  try {
    stat = await fsp.stat(localPath);
  } catch (error) {
    throw new Error(`Não foi possível acessar o arquivo: ${error.message}`);
  }

  const key = normalizeKey(remotePath);

  console.log(`\n📤 Upload: ${path.basename(localPath)}`);
  console.log(`   Tamanho: ${formatSize(stat.size)}`);
  console.log(`   Destino: ${key}`);
  
  // Verificar se o arquivo está vazio
  if (stat.size === 0) {
    console.log('   ⚠️  Arquivo vazio, pulando...');
    return;
  }

  // Arquivo pequeno → upload simples
  if (stat.size < LARGE_FILE_THRESHOLD) {
    console.log('   Modo: Upload simples (arquivo pequeno)');
    const startTime = Date.now();
    
    try {
      const buffer = await fsp.readFile(localPath);
      await uploadFile(remotePath, buffer);
      const elapsed = (Date.now() - startTime) / 1000;
      const speed = stat.size / elapsed;
      console.log(`   ✔ 100% concluído em ${elapsed.toFixed(1)}s (${formatSpeed(speed)})`);
      return;
    } catch (error) {
      console.error(`   ❌ Erro no upload simples: ${error.message}`);
      throw error;
    }
  }

  console.log(`   Chunks: ${formatSize(MULTIPART_CHUNK_SIZE)} | Paralelo: ${MAX_CONCURRENT_UPLOADS}x`);
  console.log('   Modo: Upload multipart otimizado');

  let uploadId = null;
  const startTime = Date.now();

  try {
    // 1. INICIAR UPLOAD MULTIPART
    console.log('   🔍 Iniciando upload multipart...');
    
    const createCommand = new CreateMultipartUploadCommand({
      Bucket: r2.bucketName,
      Key: key,
      ContentType: 'application/octet-stream',
    });

    try {
      const { UploadId } = await Promise.race([
        getClient().send(createCommand),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Timeout ao iniciar upload multipart')), 30000)
        )
      ]);
      uploadId = UploadId;
      console.log('   ✔ Upload multipart iniciado');
    } catch (error) {
      throw new Error(`Falha ao iniciar upload multipart: ${error.message}`);
    }

    // 2. ENVIAR PARTES EM PARALELO
    let fileHandle;
    try {
      fileHandle = await fsp.open(localPath, 'r');
    } catch (error) {
      throw new Error(`Não foi possível abrir o arquivo: ${error.message}`);
    }
    
    try {
      const partCount = Math.ceil(stat.size / MULTIPART_CHUNK_SIZE);
      const parts = new Array(partCount);
      let completedParts = 0;
      let totalUploadedBytes = 0;
      let lastLogTime = Date.now();
      let errors = [];
      
      console.log(`   Total de partes: ${partCount}\n`);
      
      // Função para upload de uma parte específica
      async function uploadPart(partNumber) {
        const start = (partNumber - 1) * MULTIPART_CHUNK_SIZE;
        const end = Math.min(start + MULTIPART_CHUNK_SIZE, stat.size);
        const chunkSize = end - start;
        
        // Ler chunk
        let buffer;
        try {
          buffer = Buffer.alloc(chunkSize);
          await fileHandle.read(buffer, 0, chunkSize, start);
        } catch (error) {
          throw new Error(`Erro ao ler parte ${partNumber}: ${error.message}`);
        }
        
        // Upload com retry
        let lastError = null;
        
        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
          try {
            const uploadPartCommand = new UploadPartCommand({
              Bucket: r2.bucketName,
              Key: key,
              PartNumber: partNumber,
              UploadId: uploadId,
              Body: buffer,
            });

            const response = await Promise.race([
              getClient().send(uploadPartCommand),
              new Promise((_, reject) => 
                setTimeout(() => reject(new Error(`Timeout na parte ${partNumber}`)), 120000)
              )
            ]);

            // Atualizar progresso
            completedParts++;
            totalUploadedBytes += chunkSize;
            
            const now = Date.now();
            if (now - lastLogTime > 1000 || completedParts === partCount) {
              const percent = Math.floor((totalUploadedBytes / stat.size) * 100);
              const bar = createProgressBar(percent);
              const elapsed = (now - startTime) / 1000;
              const speed = totalUploadedBytes / elapsed;
              const remaining = (stat.size - totalUploadedBytes) / speed;
              
              process.stdout.write(
                `\r   [${bar}] ${percent}% | ${formatSize(totalUploadedBytes)}/${formatSize(stat.size)} | ${formatSpeed(speed)} | ${Math.ceil(remaining)}s restantes | ${completedParts}/${partCount} partes`
              );
              
              lastLogTime = now;
            }
            
            return {
              PartNumber: partNumber,
              ETag: response.ETag,
            };
            
          } catch (error) {
            lastError = error;
            
            if (attempt < MAX_RETRIES) {
              const waitTime = Math.min(1000 * Math.pow(2, attempt), 5000);
              await new Promise(resolve => setTimeout(resolve, waitTime));
            }
          }
        }
        
        throw new Error(`Parte ${partNumber} falhou após ${MAX_RETRIES} tentativas: ${lastError?.message}`);
      }
      
      // Upload em paralelo com controle de concorrência melhorado
      const running = new Set();
      const queue = [];
      
      for (let i = 0; i < partCount; i++) {
        const partNumber = i + 1;
        
        const uploadPromise = uploadPart(partNumber)
          .then(result => {
            parts[partNumber - 1] = result;
            running.delete(uploadPromise);
          })
          .catch(error => {
            errors.push(error);
            running.delete(uploadPromise);
            throw error;
          });
        
        running.add(uploadPromise);
        queue.push(uploadPromise);
        
        // Controlar concorrência
        if (running.size >= MAX_CONCURRENT_UPLOADS) {
          try {
            await Promise.race([...running]);
          } catch (error) {
            // Continua mesmo se uma parte falhar
          }
        }
      }
      
      // Aguardar todas as partes terminarem
      try {
        await Promise.all(queue);
      } catch (error) {
        // Coletar todos os erros
        if (errors.length > 0) {
          throw new Error(`Falha em ${errors.length} partes: ${errors[0].message}`);
        }
        throw error;
      }
      
      process.stdout.write('\n');
      
      const uploadElapsed = (Date.now() - startTime) / 1000;
      const uploadSpeed = stat.size / uploadElapsed;
      console.log(`   ✔ Todas as partes enviadas em ${uploadElapsed.toFixed(1)}s (${formatSpeed(uploadSpeed)})`);

      // 3. COMPLETAR UPLOAD
      console.log('   🔧 Finalizando upload multipart...');
      
      const validParts = parts.filter(Boolean).sort((a, b) => a.PartNumber - b.PartNumber);
      
      if (validParts.length !== partCount) {
        throw new Error(`Nem todas as partes foram enviadas: ${validParts.length}/${partCount}`);
      }
      
      const completeCommand = new CompleteMultipartUploadCommand({
        Bucket: r2.bucketName,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: validParts,
        },
      });

      await Promise.race([
        getClient().send(completeCommand),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Timeout ao finalizar upload')), 60000)
        )
      ]);

      const totalElapsed = (Date.now() - startTime) / 1000;
      const totalSpeed = stat.size / totalElapsed;
      console.log(`   ✔ Upload concluído com sucesso! 🎉`);
      console.log(`   ⚡ Tempo total: ${totalElapsed.toFixed(1)}s | Velocidade média: ${formatSpeed(totalSpeed)}`);

    } finally {
      if (fileHandle) {
        await fileHandle.close().catch(() => {});
      }
    }

  } catch (error) {
    console.error('\n   ❌ Erro no upload:', error.message);
    
    // ABORTAR UPLOAD EM CASO DE ERRO
    if (uploadId) {
      try {
        console.log('   🧹 Abortando upload multipart...');
        await Promise.race([
          getClient().send(new AbortMultipartUploadCommand({
            Bucket: r2.bucketName,
            Key: key,
            UploadId: uploadId,
          })),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error('Timeout ao abortar')), 10000)
          )
        ]);
        console.log('   ✔ Upload abortado com sucesso');
      } catch (abortError) {
        console.error('   ⚠️  Erro ao abortar upload:', abortError.message);
      }
    }
    
    throw error;
  }
}

// ========================
// DELETE
// ========================

async function deleteFile(remotePath) {
  const command = new DeleteObjectCommand({
    Bucket: r2.bucketName,
    Key: normalizeKey(remotePath),
  });

  return getClient().send(command);
}

// ========================
// EXPORTS
// ========================

module.exports = {
  listFiles,
  downloadFile,
  downloadLargeFile,
  uploadFile,
  uploadLargeFile,
  deleteFile,
};

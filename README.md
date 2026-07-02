# Mods Publisher

![Node.js](https://img.shields.io/badge/Node.js-18+-green)
![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/github/package-json/v/diegoruan/mods-publisher)

Ferramenta em Node.js para publicar automaticamente mods do **Euro Truck Simulator 2** em um bucket compatível com S3.

O programa detecta automaticamente a pasta de mods do jogo, envia apenas os arquivos desejados e gera um manifesto com as informações dos mods publicados.

---

## Funcionalidades

- 📁 Detecta automaticamente a pasta:

```
Documentos/Euro Truck Simulator 2/mod
```

- ☁️ Upload para bucket S3 compatível
- 🚫 Exclusão de arquivos configurável pelo `.env`
- 📄 Geração automática de `manifest.json`
- ⚡ Interface simples via linha de comando

---

## Instalação

Clone o projeto:

```bash
git clone https://github.com/diegoruan/mods-publisher.git
cd mods-publisher
```

Instale as dependências:

```bash
npm install
```

Copie o arquivo de configuração:

```bash
cp .env.exemplo .env
```

Edite o `.env` com as informações do seu bucket.

---

## Configuração

Exemplo:

```env
# Pasta dos mods (opcional)
MODS_DIR=

# Bucket
BUCKET_NAME=
ENDPOINT=
ACCESS_KEY=
SECRET_KEY=
REGION=auto

# Arquivos que nunca devem ser enviados
UPLOAD_EXCLUDE_FILES=description.txt,desktop.ini
```

### MODS_DIR

Se não for informado, o programa utiliza automaticamente:

```
C:\Users\<Usuário>\Documents\Euro Truck Simulator 2\mod
```

---

## Exclusão de arquivos

É possível impedir que determinados arquivos sejam enviados.

Exemplo:

```env
UPLOAD_EXCLUDE_FILES=description.txt,desktop.ini
```

Esses arquivos serão ignorados durante o upload, independentemente de existirem ou não no bucket.

---

## Utilização

Publicar mods:

```bash
npm start
```

ou

```bash
node src/index.js publish
```

---

## Estrutura

```
src/
├── config.js
├── index.js
├── publisher.js
├── scanner.js
└── utils/
```

---

## Requisitos

- Node.js 18+
- Bucket compatível com Amazon S3

---

## Licença

MIT
# 🌐 Civvo API — Plataforma Social, Captação e Gestão para ONGs e Doadores

A **Civvo API** é o núcleo backend da plataforma **Civvo** (iniciativa vinculada ao projeto **Omoyari**), desenvolvida para conectar **Organizações Não Governamentais (ONGs)**, **doadores**, **voluntários** e **administradores**, com foco inicial nas instituições da Cidade Tiradentes e Zona Leste de São Paulo.

Além dos recursos de rede social (feed, campanhas, vagas de voluntariado, *Momentos*, seguidores, notificações e chat criptografado em tempo real), a API oferece validação cadastral de CNPJ na Receita Federal, gateway de pagamentos via Pix/Cartão e um painel interno de gestão para ONGs (demandas em Kanban, estoque de recursos, finanças e voluntários).

---

## 🛠️ Tecnologias e Stack

| Categoria | Tecnologias Utilizadas |
| :--- | :--- |
| **Runtime & Framework** | Node.js (ES Modules) + Express `^5.2.1` |
| **Banco de Dados** | MySQL (`mysql2/promise` com Connection Pool e SSL) |
| **Tempo Real** | Socket.IO `^4.8.4` (Chat, presença online, digitação e notificações) |
| **Segurança & Auth** | `jsonwebtoken`, `bcrypt`, `google-auth-library`, criptografia `AES-256-CBC` (`cryptoUtils.js`) |
| **Mídia & Uploads** | `multer` + `cloudinary` + `streamifier` |
| **E-mails Transacionais** | `@getbrevo/brevo` / `nodemailer` |
| **Pagamentos & CNPJ** | Integração Mercado Pago (Pix + Checkout Pro) com sandbox `mock` + BrasilAPI / Minha Receita |
| **Testes** | Jest `^30.5.2` (unitários e integração) + `node:test` (suítes de chat e Socket.IO) |

---

## 📐 Arquitetura (MVC + Services + Tempo Real)

```text
  Cliente (Web / Vite / PWA)
     ├── HTTP REST (JWT Bearer) ──▶ Routes ──▶ Middlewares ──▶ Controllers ──▶ Models ──▶ MySQL
     └── WebSocket (Socket.IO)  ──▶ chatSocket.js (JWT Handshake + AES-256-CBC + Presença)
```

- **Controllers (`src/controllers/`):** Validação de entrada, códigos HTTP e orquestração de regras.
- **Models (`src/models/`):** Consultas SQL parametrizadas, transações (`beginTransaction`/`commit`/`rollback`) e erros tipados de domínio.
- **Services (`src/services/`):** Integrações externas e rotinas de infraestrutura (`cnpjService.js`, `paymentGatewayService.js`, `mockSandboxService.js`, `emailService.js`, `chatSocket.js`, `chatPresence.js`, `chatPayload.js`, `chatAcoesSocket.js`, `cronService.js`).
- **Config & Middlewares (`src/config/`, `src/middlewares/`):** Pool MySQL (`conexao.js`), `getJwtSecret()` centralizado (`jwt.js`), autenticação por perfil (`authMiddleware.js`, `authOngMiddleware.js`, `authAdminMiddleware.js`), rate limit e upload.

---

## 📂 Estrutura de Pastas

```text
Civvo_API/
├── src/
│   ├── config/          # conexao.js, cloudinary.js, jwt.js
│   ├── controllers/     # Controladores por domínio (auth, ong, admin, posts, moments, donations, chat, finance, etc.)
│   ├── middlewares/     # authMiddleware, authOngMiddleware, authAdminMiddleware, rateLimitMiddleware, uploadMiddleware
│   ├── models/          # Abstração SQL e regras de domínio por tabela
│   ├── routes/          # 18 módulos de rotas REST sob /api/*
│   ├── services/        # Socket.IO, presença, pagamentos, CNPJ, e-mail e cron de expiração
│   └── utils/           # cryptoUtils.js (AES-256-CBC), envio de mídia e helpers SQL
├── tests/
│   ├── integration/     # Testes de controllers/rotas (auth, admin, posts, donations, kyb)
│   └── unit/            # Testes unitários de models, middlewares, utils e suítes chat (*.test.mjs)
├── document/postman/    # Coleção Postman para testes manuais das rotas
├── gerarAdmin.js        # CLI para cadastrar administrador inicial
├── migrarBanco.js       # Script idempotente de migração de colunas/enums administrativos
├── index.js             # Entry point Express + Socket.IO + Cron
└── package.json         # Scripts de execução e testes
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos
- **Node.js** v18+ (recomendado v20+)
- **MySQL** ativo (local ou cloud)

### 1. Instalar dependências
```bash
npm install
```

### 2. Configurar `.env`
Use `.env.example` como base:
```env
PORT=8080
DB_HOST=localhost
DB_USER=seu_usuario_mysql
DB_PASSWORD=sua_senha_mysql
DB_DATABASE=civvo_db
DB_PORT=3306

JWT_SECRET=sua_chave_secreta_jwt
# 64 caracteres hex (obrigatória em produção):
# node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
CHAT_SECRET_KEY=

# Pagamentos (em produção PAYMENT_PROVIDER=mock é bloqueado)
PAYMENT_PROVIDER=mock
NODE_ENV=development
MP_ACCESS_TOKEN=
MP_WEBHOOK_SECRET=
API_PUBLIC_URL=
FRONT_URL=http://localhost:5173
DONATION_PIX_EXPIRES_MIN=60
```

### 3. Preparar banco e administrador (quando necessário)
```bash
node migrarBanco.js
node gerarAdmin.js
```

### 4. Iniciar servidor e rodar testes
```bash
npm run dev      # Desenvolvimento com nodemon (http://localhost:8080)
npm start        # Produção
npm test         # Suíte completa (Jest + testes nativos node:test do chat)
```

---

## 📌 Módulos de Rotas (`/api`)

| Prefixo | Responsabilidade |
| :--- | :--- |
| `/api/auth` | Cadastro e login de Doador em 2 etapas por e-mail, recuperação de senha e Google OAuth |
| `/api/ong` | Cadastro de ONG com validação de CNPJ na Receita Federal, login, perfil e top doadores |
| `/api/admin` | Login admin, perfil `/me`, moderação de denúncias/usuários/comentários e publicação de Diálogos |
| `/api/posts` | Feed, publicações (post, campanha, voluntariado), curtidas, comentários, compartilhamentos, denúncias e históricos |
| `/api/moments` | Criação, upload, visualização e expiração de Momentos (stories) |
| `/api/donations` | Criação de doações (Pix/Cartão), webhook do gateway, retorno de checkout, comprovantes e simulação em dev |
| `/api/donor` | Atualização de perfil e desativação de conta do doador |
| `/api/perfil` | Perfil público/editável de ONGs e doadores e upload de avatar/banner |
| `/api/followers` | Seguir/deixar de seguir ONGs e doadores e contagens |
| `/api/parcerias` | Solicitações e respostas de parceria entre ONGs |
| `/api/chat` | Conversas, pedidos Doador↔Doador, mensagens criptografadas, upload de mídias e privacidade de presença |
| `/api/notificacoes` | Listagem e marcação de notificações lidas |
| `/api/comentarios` | Denúncia de comentários |
| `/api/buscar` | Busca unificada de ONGs e doadores |
| `/api/demands` | Kanban de demandas da ONG (`GET`, `POST`, `PUT`, `PUT /:id/mover`, `DELETE`) |
| `/api/resources` | Gestão de estoque/recursos da ONG e movimentações |
| `/api/finance` | Gestão financeira da ONG (resumo, série temporal, entradas, saídas e lançamentos) |
| `/api/volunteers` | Gestão de voluntários vinculados à ONG |

---

### 📝 Autoria
Desenvolvido por **Vinícius Martins de Paiva** como parte integrante da plataforma **Civvo** / **Omoyari**.

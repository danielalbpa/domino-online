# Dominó Online — PONTIPLAY (versão Render)

O mesmo jogo, rodando num servidor próprio no **Render grátis**, sem a
barrinha da plataforma em cima. Regras da mesa, salas com código, fila
online, mesas de fichas **fictícias** (sem dinheiro de verdade, sem compra,
sem saque, sem Pix), microfone só dentro da sala e a entrada animada com
o nome **PONTIPLAY** no cantinho — tudo igual.

Ao abrir, depois da entrada animada, quem não está logado cai primeiro na
**tela de login** — só depois de acessar aparecem as opções de jogar
(MULTIPLAYER, ONLINE, JOGAR APOSTANDO, CONTRA ROBÔS). Na tela: usuário e
senha pra quem tem conta, "Não tem conta? Cadastre-se" embaixo, **Entrar
com Google** quando a credencial do Google estiver configurada (passo a
passo abaixo) e a opção discreta **Entrar como visitante**. Quem já está
logado vai direto pro menu; sair da conta volta pra tela de login. O nome
na mesa é automático: logado, é o nome do cadastro/conta (ou do Google),
sem campo pra editar; visitante joga como "Visitante" + número curto do
aparelho. Nas abas de modo a pessoa escolhe a meta da partida
(100, **200** por padrão ou 300). No modo **Dupla 2×2**, a sala de espera
mostra as duas equipes lado a lado — **Equipe A verde** e **Equipe B
vermelha**, 2 vagas em cada — e cada jogador toca pra entrar/trocar de
equipe antes de a partida começar (parceiros sentam frente a frente;
equipe cheia é recusada pelo servidor; robôs que completam cadeiras se
rearrumam na troca). Dá pra trocar também antes da revanche. Dentro da
partida, o quadro de cada personagem leva a moldura e o selo na cor da
dupla, igual ao placar Time A × Time B. Todos contra todos e Sem pontos
não têm cor de equipe.
Logado, o nome na mesa e as fichas ficam ligados à **conta**, não ao aparelho —
entra em outro celular e continua de onde parou. **Visitante não guarda
fichas**: cada entrada nova como visitante começa com 100 fichas e o saldo
da visita anterior é descartado (recarregar no meio de uma sala não zera
nem perde a cadeira; logar/cadastrar na mesma sessão migra fichas e
cadeira pra conta). A senha é guardada só como hash forte com sal
(scrypt), nunca em texto puro.

## ⚠️ O servidor dorme (plano grátis)

No plano grátis do Render, se ninguém jogar por **15 minutos**, o servidor
dorme. O **primeiro que entrar depois disso espera uns 50 segundos** o jogo
"ligar" — a tela fica carregando e depois abre normal. Quem entrar em
seguida, com gente jogando, não espera nada.

Outro efeito do plano grátis: o disco do servidor é temporário. Quando ele
reinicia ou sai uma versão nova, **salas abertas e a fila podem cair** —
mas **conta, login e fichas de quem tem conta não somem**: elas ficam num
banco Postgres separado (Neon grátis), ligado pela variável `DATABASE_URL`
no Render. Sem essa variável, o jogo volta ao comportamento antigo (contas
no SQLite local, apagadas a cada deploy) — é o modo de teste local.

## Passo a passo pra colocar no ar (uma vez só)

Você precisa de duas contas gratuitas: **GitHub** (guarda o código) e
**Render** (roda o jogo). Nenhuma pede cartão no plano grátis.

### 1. Criar conta no GitHub e subir o código

1. Entra em <https://github.com> e cria a conta (Sign up), se ainda não tiver.
2. Clica no **+** no canto superior → **New repository**.
3. Nome do repositório: `domino-online`. Deixa **Public** ou **Private**,
   tanto faz (o Render lê os dois). Clica em **Create repository**.
4. Na página do repositório vazio, clica em **uploading an existing file**.
5. Descompacta o `domino-online-render.zip` no celular/computador e arrasta
   **o conteúdo da pasta** `domino-online-render/` (não a pasta em si) pra
   área de upload: `package.json`, `render.yaml`, `client/`, `server/`,
   `drizzle/`, `README.md` etc.
6. Clica em **Commit changes** e espera terminar de subir.

> Não suba a pasta `node_modules` nem arquivos `.db` — o ZIP já vem sem eles.

### 2. Criar conta no Render e fazer o deploy

1. Entra em <https://render.com> → **Get Started** → **GitHub** (entrar com
   a conta do GitHub facilita, porque ele já enxerga o repositório).
2. No painel, clica em **New +** → **Blueprint**.
3. Escolhe o repositório `domino-online` que você acabou de criar.
4. O Render lê o arquivo `render.yaml` daqui e já monta tudo sozinho:
   serviço web no plano **Free**, comando de build e de start certos.
   Confere que está **Free** e clica em **Apply** / **Deploy Blueprint**.
5. Espera o build terminar (alguns minutos na primeira vez). Quando ficar
   verde ("Live"), o endereço do jogo aparece no topo, algo como
   `https://domino-online-xxxx.onrender.com`.
6. Abre esse endereço no celular: tem que abrir direto no jogo, **sem a
   barrinha** em cima. Manda esse link pros parceiros.

Pronto. Daí pra frente, qualquer mudança que for enviada pro repositório no
GitHub o Render publica sozinho.

## Ligar o "Entrar com Google" (uma vez só)

O login com nome/senha já funciona sem fazer nada. O botão **Entrar com
Google** só aparece depois de criar uma credencial OAuth no Google e colar
dois valores no Render. É grátis e não pede cartão:

1. Entra em <https://console.cloud.google.com> com sua conta Google.
2. No topo, clica no seletor de projeto → **Novo projeto**. Nome:
   `domino-online` (ou outro qualquer). Clica em **Criar** e espera.
3. Com o projeto selecionado, abre o menu ☰ → **APIs e serviços** →
   **Tela de consentimento OAuth** (pode aparecer como "Google Auth
   Platform" / "Branding").
   - Tipo de usuário: **Externo** → **Criar**.
   - Nome do app: `Dominó Online`. E-mail de suporte: o seu.
   - Avança pelas telas sem mexer em escopos (só os básicos de perfil e
     e-mail) até salvar.
   - Em **Público-alvo / Audience**, clica em **Publicar app** (senão só
     e-mails de teste conseguem entrar). Como só usa nome, foto e e-mail,
     não precisa de verificação do Google.
4. Menu ☰ → **APIs e serviços** → **Credenciais** → **+ Criar credenciais**
   → **ID do cliente OAuth**.
   - Tipo de aplicativo: **Aplicativo da Web**.
   - Nome: `Dominó Online Render`.
   - Em **URIs de redirecionamento autorizados**, clica em **Adicionar URI**
     e cola exatamente:
     `https://domino-online-h5t1.onrender.com/auth/google/callback`
   - Clica em **Criar**. O Google mostra o **ID do cliente** e a
     **Chave secreta do cliente** — guarda os dois (a chave é segredo, não
     manda pra ninguém nem coloca no GitHub).
5. No Render: abre o serviço `domino-online` → **Environment** →
   **Add Environment Variable**, e cria as duas:
   - `GOOGLE_CLIENT_ID` = o ID do cliente do passo 4
   - `GOOGLE_CLIENT_SECRET` = a chave secreta do passo 4
   - (Opcional, já vem no `render.yaml`:
     `GOOGLE_REDIRECT_URI` = `https://domino-online-h5t1.onrender.com/auth/google/callback`.
     Se um dia o endereço do jogo mudar, troca aqui **e** no Google Cloud.)
6. Clica em **Save Changes** — o Render reinicia o serviço sozinho. Quando
   voltar, o botão **Entrar com Google** aparece na tela de login.

Quem entra com Google vira conta do jogo com nome e foto do perfil no
crachá. Se o e-mail do Google já tiver conta nome/senha aqui, o Google é
ligado **na mesma conta** (mesmas fichas, sem duplicar) e a senha continua
funcionando.

## Apontar o APK pra nova URL

O APK atual abre o link antigo. Pra ele abrir o endereço do Render:

1. No projeto do APK (`domino-online-apk/`), abre
   `app/src/main/java/com/multiplay/dominoonline/MainActivity.java`.
2. Troca a linha do `GAME_URL` pelo endereço novo do Render:

   ```java
   private static final String GAME_URL =
           "https://domino-online-xxxx.onrender.com";
   ```

3. Sobe a versão no `build.sh` (`--version-code 3 --version-name 1.2`) pra
   instalar por cima do APK anterior sem desinstalar.
4. Roda `./build.sh` (precisa do JDK 17 e do Android SDK, como na montagem
   anterior) e manda o `domino-online.apk` novo pros parceiros.

Importante: **todo mundo tem que entrar pelo mesmo endereço** (todos pelo
APK novo, ou todos pelo link do Render). Quem ficar no link antigo cai em
outras salas e não encontra a mesa.

## Rodar no computador (pra testar)

```bash
npm install
npm run build
npm start          # abre em http://localhost:3000
```

Variáveis de ambiente:

| Variável        | Pra quê                                            |
| --------------- | -------------------------------------------------- |
| `PORT`          | Porta do servidor (o Render define sozinho)        |
| `DATABASE_PATH` | Arquivo do banco SQLite (padrão: `server/domino-online.db`) |
| `DATABASE_URL`  | Connection string do Postgres durável de contas (Neon; segredo! Sem ela, contas ficam no SQLite local) |
| `GOOGLE_CLIENT_ID` | Credencial OAuth do Google (sem ela, sem botão do Google) |
| `GOOGLE_CLIENT_SECRET` | Chave secreta da credencial OAuth (segredo!) |
| `GOOGLE_REDIRECT_URI` | Volta do login Google (padrão: monta pelo endereço acessado) |

## Como o código está organizado

- `client/` — a tela do jogo (React), igualzinha à aprovada.
- `server/src/game.ts` — as regras da mesa.
- `server/src/actions.ts` — salas, fila, fichas e sinalização da voz.
- `server/src/auth.ts` — contas (cadastro/login com hash scrypt, sessões) e
  o fluxo OAuth do Google.
- `server/src/durable.ts` + `server/src/pg-schema.ts` — banco durável de
  contas no Postgres (Neon) via `DATABASE_URL`; sem a variável, fallback
  pro SQLite local. Salas/fila/voz/visitante são sempre locais.
- `server/src/index.ts` — servidor Node standalone: serve a tela e as
  ações em `POST /actions`, com `/healthz` pro Render conferir se tá vivo.
- `server/src/sdk.ts` e `client/src/sdk-shim.tsx` — substitutos locais do
  que antes vinha da plataforma (conta, barrinha, RPC).
- `drizzle/` — histórico das tabelas do banco.
- `render.yaml` — a receita do deploy no Render (Blueprint, plano free).

## Limitações honestas

- **Sono do plano grátis**: 15 min parado → primeiro a entrar espera ~50s.
- **Disco temporário do servidor**: restart/deploy pode derrubar salas
  abertas e a fila. Conta, login e fichas de conta ficam no Postgres
  durável (`DATABASE_URL`, Neon grátis) e **não** somem em atualização.
  Visitante continua sem guardar fichas, como combinado.
- **Microfone**: a voz vai direto de aparelho pra aparelho (WebRTC), o
  servidor só repassa a sinalização e nada fica gravado. Sem servidor de
  relay (TURN), algumas redes restritivas podem bloquear a voz — igual
  acontece hoje. Só dá pra confirmar testando com um parceiro na sala.
- **Google depende da credencial**: sem `GOOGLE_CLIENT_ID`/
  `GOOGLE_CLIENT_SECRET` no Render, o botão "Entrar com Google" não aparece
  (login/cadastro nome/senha funciona normalmente).

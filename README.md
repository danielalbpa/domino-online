# Dominó Online — Multiplay (versão Render)

O mesmo jogo, rodando num servidor próprio no **Render grátis**, sem a
barrinha da plataforma em cima. Regras da mesa, salas com código, fila
online, mesas de fichas **fictícias** (sem dinheiro de verdade, sem compra,
sem saque, sem Pix), microfone só dentro da sala e a entrada animada com
o nome **Multiplay** no cantinho — tudo igual.

Quem entra é visitante: escolhe o nome na mesa e o aparelho guarda um
token pra reconhecer a pessoa nas próximas visitas (igual ao link de hoje).
Não tem login do Google nesta etapa.

## ⚠️ O servidor dorme (plano grátis)

No plano grátis do Render, se ninguém jogar por **15 minutos**, o servidor
dorme. O **primeiro que entrar depois disso espera uns 50 segundos** o jogo
"ligar" — a tela fica carregando e depois abre normal. Quem entrar em
seguida, com gente jogando, não espera nada.

Outro efeito do plano grátis: o disco é temporário. Quando o servidor
reinicia ou sai uma versão nova, **salas abertas e saldos de fichas podem
zerar** (todo mundo volta pras 100 fichas iniciais). Pra mesa com os
parceiros isso não atrapalha; se um dia o jogo crescer, dá pra ligar um
banco Postgres de verdade (a variável `DATABASE_URL` já fica reservada pra
isso, mas exige trocar o schema SQLite por Postgres no código).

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
| `DATABASE_URL`  | Reservada pra um Postgres futuro (ainda não usada) |

## Como o código está organizado

- `client/` — a tela do jogo (React), igualzinha à aprovada.
- `server/src/game.ts` — as regras da mesa.
- `server/src/actions.ts` — salas, fila, fichas e sinalização da voz.
- `server/src/index.ts` — servidor Node standalone: serve a tela e as
  ações em `POST /actions`, com `/healthz` pro Render conferir se tá vivo.
- `server/src/sdk.ts` e `client/src/sdk-shim.tsx` — substitutos locais do
  que antes vinha da plataforma (conta, barrinha, RPC).
- `drizzle/` — histórico das tabelas do banco.
- `render.yaml` — a receita do deploy no Render (Blueprint, plano free).

## Limitações honestas

- **Sono do plano grátis**: 15 min parado → primeiro a entrar espera ~50s.
- **Disco temporário**: restart/deploy pode zerar salas e fichas.
- **Microfone**: a voz vai direto de aparelho pra aparelho (WebRTC), o
  servidor só repassa a sinalização e nada fica gravado. Sem servidor de
  relay (TURN), algumas redes restritivas podem bloquear a voz — igual
  acontece hoje. Só dá pra confirmar testando com um parceiro na sala.
- **Sem login Google** nesta etapa: visitante com nome editável na mesa.

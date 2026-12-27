// Página pública de Política de Privacidade e Termos de Uso do
// Dominó Online (PONTIPLAY), servida em /privacidade e /termos.
// O Google pede a URL da política pra publicar o app OAuth
// ("Entrar com Google") pra todo mundo, não só usuários de teste.
// Texto honesto, fiel ao que o jogo faz — sem promessa que ele não cumpre.

const UPDATED = "27 de dezembro de 2026";

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — Dominó Online (PONTIPLAY)</title>
<meta name="description" content="${title} do Dominó Online, jogo da PONTIPLAY.">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px 48px;
    background: #241708; color: #fdf3e0;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    line-height: 1.6;
  }
  main { max-width: 720px; margin: 0 auto; }
  .brand {
    font-size: 12px; font-weight: 800; letter-spacing: 0.22em;
    color: #e8b64c; text-transform: uppercase;
  }
  h1 { font-size: 28px; line-height: 1.2; margin: 8px 0 4px; color: #fff3d6; }
  h2 { font-size: 19px; margin: 28px 0 6px; color: #ffe9bd; }
  p, li { font-size: 16px; color: #f3e3c2; }
  ul { padding-left: 22px; }
  .updated { color: #d8bd93; font-size: 14px; margin-top: 0; }
  .card {
    background: #3a2410; border: 1px solid #6b4423; border-radius: 14px;
    padding: 4px 20px 16px; margin-top: 20px;
  }
  a { color: #35d05a; }
  footer {
    margin-top: 36px; padding-top: 16px; border-top: 1px solid #6b4423;
    font-size: 14px; color: #d8bd93;
  }
</style>
</head>
<body>
<main>
  <div class="brand">Dominó Online · PONTIPLAY</div>
  ${body}
  <footer>
    <a href="/privacidade">Política de Privacidade</a> ·
    <a href="/termos">Termos de Uso</a> ·
    <a href="/">Voltar pro jogo</a>
    <br>Dominó Online é um jogo da PONTIPLAY.
  </footer>
</main>
</body>
</html>`;
}

const PRIVACY_BODY = `
  <h1>Política de Privacidade</h1>
  <p class="updated">Última atualização: ${UPDATED}.</p>
  <p>Esta página explica, em português claro, quais dados o
  <strong>Dominó Online</strong> (jogo da <strong>PONTIPLAY</strong>) guarda,
  pra quê, e o que ele <strong>não</strong> faz com eles.</p>

  <div class="card">
  <h2>Resumo rápido</h2>
  <ul>
    <li>Sem conta, você joga como visitante: o jogo guarda só um código
    aleatório e o nome que você escolhe pra mesa, no seu aparelho.</li>
    <li>Com conta, guardamos seu nome de usuário, seu nome na mesa e suas
    fichas do jogo. A senha nunca é guardada em texto puro — só um código
    embaralhado dela (hash com sal).</li>
    <li>Entrando com o Google, recebemos seu nome, foto e e-mail do perfil
    Google. Nada além disso.</li>
    <li>As fichas são de brincadeira, dentro do jogo. Não há dinheiro de
    verdade, compra, saque nem prêmio em dinheiro.</li>
    <li>A voz na sala é ao vivo entre os jogadores e <strong>não é
    gravada</strong>.</li>
    <li>Não vendemos nem alugamos seus dados pra ninguém.</li>
  </ul>
  </div>

  <h2>Quais dados guardamos</h2>
  <p><strong>Visitante (sem conta):</strong> um identificador aleatório gerado
  no seu aparelho, o nome que você digita pra sentar na mesa e o saldo de
  fichas da visita atual. Visitante não guarda fichas: a cada entrada nova
  como visitante, o saldo recomeça em 100 fichas e o saldo anterior é
  descartado. Isso fica guardado no aparelho e no servidor do jogo.</p>
  <p><strong>Conta com nome e senha:</strong> nome de usuário, nome na mesa,
  saldo de fichas e a senha apenas como hash forte com sal (scrypt) — nem a
  PONTIPLAY consegue ver sua senha. A sessão de login fica guardada no seu
  aparelho como um código, e no servidor só o hash desse código.</p>
  <p><strong>Entrar com Google:</strong> quando você escolhe entrar com o
  Google, o Google nos passa seu nome, foto de perfil e endereço de e-mail,
  além de um identificador da sua conta Google. Usamos isso só pra criar e
  reconhecer sua conta no jogo e mostrar seu nome e foto no crachá da mesa.
  Não pedimos nem recebemos sua senha do Google, seus contatos, arquivos ou
  qualquer outra coisa da sua conta Google.</p>
  <p><strong>Durante o jogo:</strong> as salas que você cria ou entra, seu
  lugar na fila de jogadores, suas jogadas e o saldo de fichas. É o mínimo
  pra partida funcionar entre os aparelhos.</p>

  <h2>Microfone e voz na sala</h2>
  <p>Dentro de uma sala, você pode ligar o microfone pra conversar com quem
  está na mesma mesa. A voz vai ao vivo, direto de aparelho pra aparelho
  (WebRTC); o servidor só ajuda os aparelhos a se encontrarem. <strong>Nenhum
  áudio é gravado nem guardado.</strong> O microfone começa desligado, a
  permissão só é pedida quando você toca pra ligar, e fora da sala não há
  voz nenhuma.</p>

  <h2>Fichas do jogo</h2>
  <p>As fichas das mesas "Jogar Apostando" são fictícias, só valem dentro do
  jogo e não podem ser compradas, vendidas, sacadas ou trocadas por dinheiro
  ou qualquer bem. Todo mundo começa com 100 fichas de brincadeira.</p>

  <h2>Onde os dados ficam</h2>
  <p>O servidor do jogo fica hospedado no Render (render.com). Sua conta,
  sua sessão de login e suas fichas ficam guardadas num banco de dados
  separado (Neon, neon.com), justamente pra não sumirem quando o servidor
  reinicia ou uma versão nova do jogo sobe. Um aviso honesto: as salas
  abertas e a fila de jogadores ficam no servidor gratuito, cujo disco é
  temporário — se ele reiniciar no meio de uma partida, a sala pode cair.
  Sua conta e suas fichas, não.</p>

  <h2>O que não fazemos</h2>
  <ul>
    <li>Não vendemos, alugamos nem trocamos seus dados com terceiros.</li>
    <li>Não usamos seus dados pra propaganda direcionada.</li>
    <li>Não gravamos voz, nem lemos contatos, fotos ou arquivos do aparelho.</li>
    <li>Não pedimos dados de pagamento, porque o jogo não vende nada.</li>
  </ul>
  <p>Os únicos serviços envolvidos são o Google (só se você escolher entrar
  com ele, nos termos da política de privacidade do Google), o Render (a
  hospedagem do servidor) e o Neon (o banco onde conta e fichas ficam
  guardadas).</p>

  <h2>Apagar sua conta e seus dados</h2>
  <p>Você pode sair da conta a qualquer momento no menu do jogo; a conta
  continua guardada pra você voltar quando quiser. Pra pedir a exclusão dos
  seus dados ou tirar
  qualquer dúvida sobre esta política, fale com a responsável pelo jogo,
  <strong>PONTIPLAY</strong>, pelo repositório do projeto:
  <a href="https://github.com/danielalbpa/domino-online">github.com/danielalbpa/domino-online</a>.</p>

  <h2>Mudanças nesta política</h2>
  <p>Se o jogo passar a guardar algum dado novo, esta página é atualizada
  antes, com a data nova no topo.</p>
`;

const TERMS_BODY = `
  <h1>Termos de Uso</h1>
  <p class="updated">Última atualização: ${UPDATED}.</p>
  <p>Ao jogar o <strong>Dominó Online</strong> (jogo da
  <strong>PONTIPLAY</strong>), você concorda com o seguinte:</p>
  <ul>
    <li>O jogo é pra diversão. As fichas são fictícias, só valem dentro do
    jogo e não representam dinheiro, crédito ou prêmio de qualquer tipo.
    Não há compra, venda ou saque de fichas.</li>
    <li>Você é responsável pela sua conta e senha. Não use o nome de outra
    pessoa pra se passar por ela na mesa.</li>
    <li>Na voz da sala e nos nomes da mesa, nada de ofensa, assédio ou
    conteúdo ilegal. Quem abusar pode ser retirado do jogo.</li>
    <li>O jogo roda num servidor gratuito que pode dormir e reiniciar; uma
    sala aberta pode cair num reinício, mas sua conta e suas fichas ficam
    guardadas num banco separado. Ele é oferecido "como está", sem garantia
    de ficar no ar o tempo todo.</li>
    <li>Não tente trapacear, derrubar o servidor ou acessar a conta de outro
    jogador.</li>
  </ul>
  <p>Dúvidas sobre estes termos: fale com a <strong>PONTIPLAY</strong> pelo
  repositório do projeto:
  <a href="https://github.com/danielalbpa/domino-online">github.com/danielalbpa/domino-online</a>.
  Veja também a <a href="/privacidade">Política de Privacidade</a>.</p>
`;

export const privacyPage = page("Política de Privacidade", PRIVACY_BODY);
export const termsPage = page("Termos de Uso", TERMS_BODY);

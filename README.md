# TorBox Library — plugin do Nuvio

Plugin do Nuvio que reproduz **somente arquivos de vídeo que já estão na sua
biblioteca TorBox**. Ao abrir um filme ou episódio no Nuvio, ele procura esse
título entre os torrents que já existem na sua conta TorBox e devolve os
arquivos encontrados como streams.

## O que ele faz / não faz

**Faz**

- Lista os torrents da sua conta (`GET /torrents/mylist`, com paginação).
- Resolve título/título original/ano a partir do ID do TMDB que o Nuvio passa.
- Casa o arquivo pelo nome: título + ano (filmes) e título + `S01E02` ou
  `1x02` (séries/animes), ignorando acentos e pontuação.
- **Prioriza somente áudio PT-BR** (veja a regra abaixo).
- Pede a URL CDN temporária ao TorBox (`/torrents/requestdl`) dentro do
  provider e entrega só essa URL ao player — sua API key não vai na URL do
  stream.
- Ordena por áudio PT-BR explícito → dual → qualidade → tamanho.

**Não faz**

- Não busca torrents, indexadores, magnets novos nem nenhuma fonte externa
  de streams (nada de sites de streaming).
- Não adiciona nada à sua conta TorBox; é somente leitura da sua biblioteca.
- Nesta v1, só enxerga **torrents** da conta (não web downloads/usenet).
- Sem as duas chaves nas settings, retorna lista vazia.

## Regra do áudio PT-BR

Por padrão, o toggle **“Somente áudio PT-BR”** vem **ligado** e só aparecem
arquivos cujo **nome do arquivo ou do torrent** indique áudio em português
brasileiro:

- explícito: `pt-br`, `ptbr`, `pt_br`, `português`, `dublado`, `nacional`,
  `brazilian`, `áudio pt`;
- `dual` / `dual audio` também entra (release BR dual normalmente é
  inglês + português), mas fica **abaixo** do dublado/PT-BR explícito na
  lista.

Com o filtro ligado, ficam fora arquivos só legendados (`legendado`, `leg`,
`subbed`) sem áudio PT-BR e arquivos **sem nenhuma marcação de áudio**.

> ⚠️ O reconhecimento é só pelo nome do arquivo/torrent. Se o arquivo tem
> áudio PT-BR mas o nome não diz nada (ex.: `Filme.2021.1080p.mkv`), ele fica
> fora com o filtro ligado. Nesse caso, desligue o toggle nas settings do
> provider para ver todos os arquivos que casam com o título.

## Chaves necessárias

Você precisa de duas chaves, preenchidas **nas settings do provider dentro
do Nuvio** (elas ficam salvas só no aparelho; não coloque chave nenhuma
neste repositório/zip):

1. **TorBox API Key** — no painel da sua conta TorBox, nas configurações da
   conta/API, gere/copie a sua API key.
2. **TMDB API Key (v3)** — crie uma conta em themoviedb.org, vá em
   Configurações → API, crie um aplicativo e copie a **chave de API v3**
   (não é o token de leitura v4). Ela serve para o provider descobrir o
   título/ano a partir do ID que o Nuvio informa; sem ela, nada aparece.

## Como hospedar e adicionar no Nuvio

Plugins do Nuvio são instalados por uma **URL de repositório**
(`manifest.json`), então o caminho é publicar esta pasta em um repositório
público no GitHub (sem nenhuma chave dentro — o código não tem segredos):

1. Crie um repositório público no GitHub (ex.: `nuvio-torbox-plugin`) e suba
   `manifest.json`, `providers/torbox.js` e este `README.md` mantendo a
   estrutura de pastas. O `.zip` que acompanha o projeto serve justamente
   para isso: descompacte e suba o conteúdo.
2. A URL do repositório será:
   `https://raw.githubusercontent.com/<seu-usuario>/<repo>/main/manifest.json`
3. No Nuvio (**somente build sideloaded**; builds de loja não têm plugins):
   **Settings → Content & Discovery → Plugins → Add Repository**, cole a URL
   acima, atualize/refresh e ative **TorBox Library**.
4. Abra as settings do provider e preencha TorBox API Key, TMDB API Key (v3)
   e confira o toggle **Somente áudio PT-BR**.
5. Abra um filme/episódio que já esteja na sua biblioteca TorBox: os
   arquivos encontrados aparecem na lista de fontes.

## Segurança

- **Nunca compartilhe suas API keys** nem cole chave em arquivo do
  repositório. Quem tiver sua chave TorBox acessa a sua biblioteca.
- Os links CDN gerados são temporários, mas enquanto válidos qualquer pessoa
  com o link baixa o arquivo — não compartilhe os links de stream.
- Se uma chave vazar, gere outra no TorBox/TMDB e atualize as settings.

## Limitações conhecidas

- Matching é por nome de arquivo/torrent: nomes muito diferentes do título
  do TMDB (ex.: só em outro idioma, abreviações) podem não casar; filmes
  exigem o ano no nome.
- Séries/animes casam por `SxxExx`/`1x01`; numeração absoluta de anime
  (ex.: `- 102`) ainda não é reconhecida.
- Só torrents nesta v1; arquivos ainda baixando ou sem lista de arquivos
  podem não aparecer.
- Biblioteca muito grande: a listagem pagina até 2.000 torrents por busca.

## Testes

Testes offline com `fetch` mockado e dados inventados (nenhuma chave real):

```bash
node tests/run.js
```

Cobrem: filme dublado encontrado, dual depois do dublado, legendado e
sem-marcação fora com o filtro ligado (e dentro com ele desligado), episódio
`S01E02`/`1x02`, título diferente não casa, sem settings retorna `[]` e erro
da API retorna `[]`.

## Formato do plugin (referências)

O formato de repositório (`manifest.json` com `scrapers[]`, campos
`id/name/description/version/author/supportedTypes/filename/enabled/
hasSettings/formats/logo/contentLanguage`), o contrato
`getStreams(tmdbId, mediaType, season, episode)`, o objeto de stream
(`name/title/url/quality`) e as settings via `onSettings()` +
`globalThis.SCRAPER_SETTINGS` foram conferidos em repositórios públicos de
exemplo:

- https://github.com/maba72/nuvio-streamflix (manifest + provider em
  Promise chains/ES2016, export via `module.exports` com fallback global)
- https://github.com/yoruix/nuvio-providers (manifest com `hasSettings`,
  provider com `onSettings()`)
- https://git.agin.rocks/Tymek/nuvio-plugins/src/branch/master/docs/tvpvod-plugin.md
  (campo de settings `{ type: "text", isPassword: true }` e toggle)

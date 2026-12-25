# TorBox Library — Addon para Nuvio

Versão **addon** (protocolo Nuvio/Stremio) do TorBox Library. Ao abrir um
filme ou episódio no Nuvio, o addon procura esse título **somente entre os
arquivos que já estão na sua biblioteca TorBox** e devolve os que encontrar
para tocar no app.

- **Não** busca torrents, indexadores, magnets novos nem fontes externas.
- Por padrão, **somente áudio PT-BR**: entram arquivos cujo nome (ou nome do
  torrent) indique dublado, PT-BR, português, nacional ou similar; arquivos
  **dual** entram depois dos dublados explícitos. Arquivo só legendado ou sem
  marcação de áudio fica de fora. Dá para desligar na página de configuração.
- A URL entregue ao player é a URL CDN temporária do TorBox, sem a sua chave.

## Plugin ou addon: qual a diferença?

| | Plugin (pasta acima) | Addon (esta pasta) |
|---|---|---|
| Onde roda | No aparelho, dentro do Nuvio | Num servidor seu (Vercel) |
| Instalação no Nuvio | Settings → Content & Discovery → **Plugins** | Settings → Content & Discovery → **Addons** |
| Versão do Nuvio | Só build sideloaded | Qualquer build com suporte a addons |
| Suas chaves | Nas configurações do plugin, no aparelho | Codificadas na URL de instalação (veja o aviso abaixo) |

## Publicar na Vercel só pelo celular

1. Entre em [vercel.com](https://vercel.com) e crie a conta / faça login com
   o **GitHub** (a mesma conta do repositório `Meu-Torbox-`).
2. Toque em **Add New… → Project**.
3. Na lista de repositórios, escolha **`Meu-Torbox-`** e toque em **Import**.
4. Antes de publicar, em **Root Directory**, toque em **Edit** e selecione a
   pasta **`addon`**. Esse passo é o mais importante: sem ele, a Vercel tenta
   publicar o repositório inteiro e o addon não sobe.
5. Framework Preset pode ficar em **Other**. Não precisa preencher nenhuma
   variável de ambiente.
6. Toque em **Deploy** e aguarde terminar.
7. A Vercel mostra um domínio do tipo `https://meu-torbox-xxxx.vercel.app`.
   Abra esse domínio com `/configure` no final, por exemplo:
   `https://meu-torbox-xxxx.vercel.app/configure`

## Configurar e instalar no Nuvio

A página `/configure` é dividida em seções. Nenhuma opção fica salva no
servidor: tudo vai codificado na URL de instalação gerada no final.

### Conta e chaves

1. Cole sua **chave de API do TorBox** (fica nas configurações da sua conta
   em [torbox.app](https://torbox.app)) e toque em **Testar TorBox** — o
   teste mostra quantos itens (torrent, web e usenet) e arquivos de vídeo
   ele enxergou na sua biblioteca.
2. Cole sua **chave de API do TMDB v3** (fica em
   [themoviedb.org, em Configurações → API](https://www.themoviedb.org/settings/api))
   e toque em **Testar TMDB**. Ela serve para descobrir o título/ano a
   partir do ID que o Nuvio envia.
3. Os botões **Mostrar/Ocultar** ao lado de cada chave ajudam a conferir se
   a colagem veio inteira.
4. **Já tem uma URL de instalação?** Cole ela no campo de importação, no
   topo da seção, e toque em **Importar configuração**: todos os campos são
   preenchidos de volta, decodificando a URL só no seu aparelho — nada é
   enviado para o servidor. É o jeito de ajustar uma opção sem redigitar as
   chaves.

### Áudio e qualidade

- **Somente áudio PT-BR** (ligado por padrão): só arquivos cujo nome indique
  dublado, PT-BR, português ou dual. Só legendado ou sem marcação fica fora.
- **Qualidade mínima** (sem mínimo, 480p, 720p, 1080p ou 2160p): arquivos
  abaixo da resolução escolhida — ou sem resolução no nome — ficam de fora.
- **Qualidade máxima** (sem limite, até 720p, 1080p ou 2160p): útil para
  economizar internet ou se o aparelho não roda 4K bem. A mínima não pode
  ser maior que a máxima.
- **Excluir CAM/TS** (desligado por padrão): esconde gravações de cinema
  (CAMRip, HDCAM, TS, telesync), mesmo com resolução alta no nome.

### Biblioteca

- **Torrents**, **Web downloads** e **Usenet** (todos ligados por padrão):
  de quais partes da sua conta o addon pode puxar arquivos. Pelo menos uma
  precisa ficar ligada.
- **Ano rigoroso — filmes** (desligado por padrão): exige o ano exato do
  filme no nome do arquivo. Reduz nomes errados e remakes, mas pode
  esconder arquivos sem ano no nome.

### Resultados

- **Ordenar fontes por**: *Melhor qualidade primeiro* (padrão; resolução e
  fonte, Remux/BluRay/WEB antes de CAM), *Áudio PT-BR primeiro* (dublado
  explícito antes do dual, depois qualidade) ou *Maior arquivo primeiro*
  (depois qualidade).
- **Máximo de fontes por título**: de 1 a 30, padrão 20.

### Gerar instalação

1. Toque em **Gerar URL de instalação**. Se faltar alguma chave, se todas
   as origens estiverem desligadas ou se as qualidades se contradisserem, a
   página mostra o erro na hora, sem gerar URL quebrada.
2. Toque em **Copiar URL** e cole no Nuvio em
   **Settings → Content & Discovery → Addons** (a URL termina em
   `/manifest.json`). Ou toque em **Instalar no Stremio**, se ele estiver
   instalado no aparelho.
3. Mudou de ideia sobre alguma opção? Importe a URL atual, ajuste e gere
   uma URL nova — e troque a antiga no Nuvio. URLs geradas antes destas
   opções continuam funcionando, com os padrões acima.

Depois é só abrir um filme ou episódio que já esteja na sua biblioteca do
TorBox — ele aparece na lista de fontes.

> ⚠️ **Privacidade:** a URL de instalação gerada contém suas chaves
> **codificadas** (base64), o que **não é criptografia**. Quem tiver essa URL
> consegue usar suas chaves. Não compartilhe a URL com ninguém, não poste em
> print nem em grupo. Se ela vazar, troque suas chaves no TorBox e no TMDB e
> gere uma URL nova. As chaves não ficam salvas no servidor da Vercel nem no
> GitHub — elas só viajam dentro da URL que o seu Nuvio usa.

## Não encontrou nada?

Se o addon não mostrar nenhuma fonte para um título que você sabe que está
no TorBox, siga esta ordem:

1. **Teste as chaves.** Abra a página `/configure` do seu domínio da Vercel,
   cole as chaves e toque em **Testar TorBox** e **Testar TMDB**. O teste do
   TorBox também mostra quantos itens (torrent, web e usenet) e arquivos de vídeo ele
   enxergou na
   sua biblioteca — se vier zero, o problema é a chave ou a conta, não o
   título.
2. **Confira a marcação de áudio.** Com “Somente áudio PT-BR” ligado, só
   entram arquivos (ou torrents) cujo nome indique dublado, PT-BR, português
   ou dual. Arquivo sem marcação nenhuma fica de fora, mesmo sendo o filme
   certo. Para confirmar, gere uma URL com o filtro desligado e veja se o
   título aparece.
3. **Use o diagnóstico.** Pegue sua URL de instalação e troque o final
   `/manifest.json` por `/debug/stream/movie/<id>.json` (filme) ou
   `/debug/stream/series/<id>:<temporada>:<episódio>.json` (série/anime),
   usando o ID do IMDb do título. Exemplo de formato:
   `https://seu-dominio.vercel.app/<config>/debug/stream/movie/tt1234567.json`
   A resposta mostra o título e as variantes tentadas (português, inglês,
   original e traduções), quantos arquivos foram varridos, os candidatos
   mais próximos com o **motivo de exclusão** de cada um (áudio sem marcação
   PT-BR, episódio diferente, título não casou, ano diferente) e quais
   fontes seriam retornadas e a **configuração aplicada** (sem as chaves).
   ⚠️ Essa URL de diagnóstico também contém suas
   chaves codificadas — trate como secreta, igual à URL de instalação.
4. **Confira o nome do arquivo no TorBox.** O addon reconhece o título em
   português, inglês ou original, com ou sem ano no nome (ano igual sobe no
   ranking; ano bem diferente é tratado como outro filme). Episódio pode vir
   como `S01E02`, `1x02` ou numeração absoluta de anime (`Ep. 12`, `- 12`,
   `[12]`). Se o nome estiver muito diferente de qualquer variante do
   título, ele não casa.

## Rodar local (opcional)

```bash
cd addon
node server.js
# abrir http://localhost:7000/configure
```

Testes offline (sem chave real, com rede mockada):

```bash
cd addon
node tests/run.js
```

## Limitações conhecidas

- O reconhecimento é pelo **nome do arquivo/torrent**, comparando com as
  variantes de título do TMDB (pt-BR, en-US, original, alternativos e
  traduções). Filme sem ano no nome casa (ano igual ranqueia acima; ano bem
  diferente é excluído como outro filme). Episódio aceita `S01E02`, `1x02`
  e numeração absoluta de anime (`Ep. 12`, `- 12`, `[12]`), sem casar
  episódio errado quando há marcação explícita diferente.
- Arquivo sem marcação de áudio no nome fica fora enquanto o filtro
  “Somente áudio PT-BR” estiver ligado.
- Lê **todos os arquivos da conta**: torrents, web downloads e usenet
  (lista combinada do TorBox, com reserva para as listas por tipo), até
  2.000 itens por busca. Origens, qualidade mínima/máxima, exclusão de
  CAM/TS, ano rigoroso, ordenação e máximo de fontes (1 a 30, padrão 20)
  são configuráveis na página `/configure` e valem a partir da URL gerada;
  URLs antigas, sem essas opções, usam os padrões.
- Não foi testado na sua conta real nem no aparelho — só com testes offline.
  Se algum título seu não aparecer, confira como o arquivo está nomeado no
  TorBox.

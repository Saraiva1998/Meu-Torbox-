'use strict';

/*
 * TorBox Library - addon Nuvio/Stremio (servico web, sem dependencias).
 *
 * Escopo: encontra e reproduz SOMENTE arquivos de video que ja estejam na
 * biblioteca TorBox do proprio usuario: torrents, web downloads e
 * usenet (GET /downloads/mylist). Nao busca torrents, indexadores,
 * magnets novos nem qualquer fonte externa.
 *
 * Configuracao vai no path: /<config>/manifest.json e
 * /<config>/stream/... , onde <config> e base64url de JSON
 * {torboxKey, tmdbKey, qualities, includeCam, audioMode, fallback,
 * sources, sortBy, maxStreams, strictYear, showSize}. URLs antigas
 * (onlyPtBrAudio, minQuality/maxQuality, excludeCam) continuam valendo:
 * sao convertidas para as opcoes novas no decode.
 * Isso NAO e criptografia: quem tiver
 * a URL configurada tem acesso as chaves codificadas. Nunca compartilhe.
 * As chaves nunca sao logadas aqui.
 *
 * Filtro de audio (ligado por padrao): so arquivos cujo nome (ou nome do
 * torrent) indique audio PT-BR. Dual entra depois do PT-BR explicito.
 * Qualquer erro no fluxo de stream retorna {streams: []}.
 */

const ADDON_NAME = 'TorBox Library';
const TORBOX_BASE = 'https://api.torbox.app/v1/api';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const MAX_STREAMS = 20; // padrao; configuravel de 1 a 30
const DOWNLOAD_TYPES = {
  torrent: { path: 'torrents', idParam: 'torrent_id', label: 'Torrent' },
  usenet: { path: 'usenet', idParam: 'usenet_id', label: 'Usenet' },
  webdl: { path: 'webdl', idParam: 'web_id', label: 'Web' }
};
function normalizeDownloadType(raw) {
  const value = String(raw || 'torrent').toLowerCase();
  if (value.indexOf('usenet') >= 0) return 'usenet';
  if (value.indexOf('web') >= 0) return 'webdl';
  return 'torrent';
}
const VIDEO_EXTENSIONS = [
  'mkv', 'mp4', 'avi', 'mov', 'm4v', 'webm', 'ts', 'm2ts', 'wmv',
  'flv', 'mpg', 'mpeg'
];

// --- config ------------------------------------------------------------------

// Opcoes alem das chaves, com padroes. Qualquer valor invalido ou ausente
// (URLs antigas) volta para o padrao, sem quebrar a instalacao existente.
const QUALITY_BUCKETS = [2160, 1080, 720, 480];

function normalizeOptions(raw) {
  const input = (raw && typeof raw === 'object') ? raw : {};
  const sortBy = ['quality', 'audio', 'size'].indexOf(input.sortBy) >= 0
    ? input.sortBy : 'quality';

  // Qualidades selecionadas (chips). Retrocompat: minQuality/maxQuality
  // antigos viram a faixa de chips entre o minimo e o maximo.
  let qualities;
  if (Array.isArray(input.qualities)) {
    qualities = QUALITY_BUCKETS.filter(function (q) {
      return input.qualities.some(function (v) { return parseInt(v, 10) === q; });
    });
    if (!qualities.length) qualities = QUALITY_BUCKETS.slice();
  } else {
    const minQ = parseInt(input.minQuality, 10) || 0;
    let maxQ = parseInt(input.maxQuality, 10) || 0;
    if (maxQ > 0 && minQ > maxQ) maxQ = 0;
    qualities = QUALITY_BUCKETS.filter(function (q) {
      return q >= minQ && (maxQ === 0 || q <= maxQ);
    });
    if (!qualities.length) qualities = QUALITY_BUCKETS.slice();
  }

  // CAM/TS: pagina nova vem desmarcado (includeCam=false explicito), mas
  // URL antiga sem includeCam/excludeCam mantem CAM permitido, como antes.
  let includeCam;
  if (typeof input.includeCam === 'boolean') includeCam = input.includeCam;
  else if (typeof input.excludeCam === 'boolean') includeCam = !input.excludeCam;
  else includeCam = true;

  // Audio: dubbed = somente PT-BR; both = dublado+legendado;
  // subtitled = sem filtro PT-BR. Retrocompat: onlyPtBrAudio.
  let audioMode;
  if (['dubbed', 'both', 'subtitled'].indexOf(input.audioMode) >= 0) {
    audioMode = input.audioMode;
  } else if (input.onlyPtBrAudio === false) {
    audioMode = 'both';
  } else {
    audioMode = 'dubbed';
  }
  const fallback = typeof input.fallback === 'boolean'
    ? input.fallback : false;
  const includeUnmarkedAudio = input.includeUnmarkedAudio === true;

  const rawSources = (input.sources && typeof input.sources === 'object')
    ? input.sources : {};
  const sources = {
    torrent: rawSources.torrent !== false,
    webdl: rawSources.webdl !== false,
    usenet: rawSources.usenet !== false
  };
  if (!sources.torrent && !sources.webdl && !sources.usenet) {
    sources.torrent = sources.webdl = sources.usenet = true;
  }
  let maxStreams = parseInt(input.maxStreams, 10);
  if (!isFinite(maxStreams)) maxStreams = MAX_STREAMS;
  maxStreams = Math.min(30, Math.max(1, maxStreams));
  return {
    qualities,
    includeCam,
    audioMode,
    fallback,
    includeUnmarkedAudio,
    onlyPtBrAudio: audioMode === 'dubbed', // derivado, compatibilidade
    excludeCam: !includeCam, // derivado, compatibilidade
    minQuality: Math.min.apply(null, qualities), // derivado
    maxQuality: Math.max.apply(null, qualities), // derivado
    sortBy,
    sources,
    maxStreams,
    strictYear: input.strictYear === true,
    showSize: input.showSize !== false
  };
}

function encodeConfig(config) {
  const payload = Object.assign({
    torboxKey: String((config && config.torboxKey) || '').trim(),
    tmdbKey: String((config && config.tmdbKey) || '').trim()
  }, normalizeOptions(config));
  return Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeConfig(segment) {
  try {
    if (!segment || typeof segment !== 'string') return null;
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    const torboxKey = String(parsed.torboxKey || '').trim();
    const tmdbKey = String(parsed.tmdbKey || '').trim();
    if (!torboxKey || !tmdbKey) return null;
    return Object.assign({ torboxKey, tmdbKey }, normalizeOptions(parsed));
  } catch (e) {
    return null;
  }
}

// --- manifest / configure ----------------------------------------------------

function buildManifest(configured) {
  return {
    id: 'torbox-library-addon',
    name: ADDON_NAME,
    version: '1.6.4',
    description:
      'Reproduz no Nuvio apenas arquivos de vídeo que já estão na sua ' +
      'biblioteca TorBox (torrents, web downloads e usenet), somente ' +
      'com áudio PT-BR por padrão. Não busca ' +
      'torrents novos nem fontes externas.',
    logo: 'https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp',
    background: 'https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp',
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    resources: [
      { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }
    ],
    catalogs: [],
    behaviorHints: {
      configurable: true,
      configurationRequired: !configured
    }
  };
}

function configureHtml() {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Configurar TorBox Library</title>
<meta name="theme-color" content="#0b0f14">
<link rel="icon" href="https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp">
<style>
  :root{
    --bg:#0b0f14; --card:#121a22; --card2:#0f161e; --border:#1e2a36;
    --text:#f5f7fa; --muted:#9fb0c0; --orange:#ff7a1a; --orange2:#ff3d00;
    --orange-soft:rgba(255,122,26,.16);
  }
  *{box-sizing:border-box}
  body{margin:0;padding:26px 16px 44px;background:
    radial-gradient(640px 340px at 90% -80px,rgba(255,122,26,.20),transparent 65%),
    radial-gradient(560px 320px at -10% 0,rgba(255,61,0,.12),transparent 60%),
    var(--bg);color:var(--text);
    font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:620px;margin:0 auto}
  .eyebrow{display:flex;align-items:center;gap:10px;color:var(--orange);
    font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}
  .eyebrow::before{content:"";width:26px;height:2px;background:var(--orange);border-radius:2px}
  .brand{display:flex;align-items:center;gap:14px;margin-top:14px}
  .brand img{width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid #ff7a1a;box-shadow:0 8px 24px rgba(255,106,0,.35)}
  h1{font-size:34px;line-height:1.08;margin:0;letter-spacing:-.02em}
  h1 .accent{color:var(--orange)}
  .subtitle{color:var(--muted);line-height:1.55;margin:12px 0 0}
  .info-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
  .info-chip{padding:7px 12px;border:1px solid var(--border);border-radius:999px;
    background:var(--card);color:#d7e2ec;font-size:13px;font-weight:600}
  .card{background:var(--card);border:1px solid var(--border);border-radius:20px;
    padding:22px;margin-top:18px;box-shadow:0 18px 44px rgba(0,0,0,.35)}
  .card h2{font-size:21px;margin:0}
  .card-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
  .counter{color:var(--orange);font-weight:800;font-size:14px;white-space:nowrap}
  .section-title{font-size:16px;font-weight:800;margin:24px 0 4px;
    display:flex;align-items:center;gap:8px}
  .section-title .ico{color:var(--orange)}
  .hint{color:var(--muted);font-size:14px;line-height:1.5;margin:6px 0 0}
  .hint a{color:var(--orange)}
  label{display:block;margin:18px 0 7px;font-weight:700}
  input[type=password],input[type=text],input[type=number],select{
    width:100%;padding:13px 14px;font-size:16px;border-radius:14px;
    border:1px solid var(--border);background:var(--card2);color:var(--text);outline:none}
  input:focus,select:focus{border-color:var(--orange);
    box-shadow:0 0 0 3px rgba(255,122,26,.22)}
  input::placeholder{color:#64788c}
  .key-row{display:flex;gap:8px}
  .key-row input{flex:1;min-width:0}
  button{font:inherit;cursor:pointer}
  .small-btn{padding:0 16px;border-radius:14px;border:1px solid var(--border);
    background:var(--card2);color:#ffd9bd;font-weight:700}
  .test-btn{width:100%;padding:13px;margin-top:10px;border-radius:14px;
    border:1px solid rgba(255,122,26,.5);background:transparent;color:#ffb37a;font-weight:800}
  .chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
  .chip{display:inline-flex;align-items:center;gap:8px;padding:11px 16px;
    border-radius:999px;border:1px solid var(--border);background:var(--card2);
    color:#d7e2ec;font-size:15px;font-weight:700;transition:all .15s}
  .chip .check{display:none;color:var(--orange);font-weight:900}
  .chip[aria-pressed="true"]{background:var(--orange-soft);
    border-color:var(--orange);color:#fff}
  .chip[aria-pressed="true"] .check{display:inline}
  .chip:focus-visible,.small-btn:focus-visible,.test-btn:focus-visible,
  .primary:focus-visible,summary:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
  .toggle-row{display:flex;align-items:center;justify-content:space-between;gap:16px;
    margin-top:22px;padding:16px;border:1px solid var(--border);
    border-radius:16px;background:var(--card2)}
  .toggle-row .t{font-weight:800}
  .toggle-row .d{color:var(--muted);font-size:14px;line-height:1.45;margin-top:3px}
  .switch{position:relative;flex:0 0 auto;width:54px;height:30px}
  .switch input{opacity:0;width:100%;height:100%;margin:0;cursor:pointer;position:absolute;z-index:2}
  .switch .track{position:absolute;inset:0;border-radius:999px;background:#263645;transition:background .15s}
  .switch .track::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;
    border-radius:50%;background:#d7e2ec;transition:transform .15s,background .15s}
  .switch input:checked + .track{background:linear-gradient(90deg,#ff8a00,var(--orange2))}
  .switch input:checked + .track::after{transform:translateX(24px);background:#fff}
  .switch input:focus-visible + .track{outline:2px solid var(--orange);outline-offset:2px}
  details.card{padding:0;overflow:hidden}
  details.card summary{list-style:none;cursor:pointer;padding:20px 22px;
    display:flex;justify-content:space-between;align-items:center;gap:12px}
  details.card summary::-webkit-details-marker{display:none}
  details.card summary .t{font-size:18px;font-weight:800}
  details.card summary .d{color:var(--muted);font-size:14px;margin-top:3px}
  .chevron{color:var(--orange);font-size:20px;transition:transform .15s}
  details[open] .chevron{transform:rotate(180deg)}
  .details-body{padding:0 22px 22px}
  .summary-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  .summary-chip{padding:7px 12px;border-radius:999px;background:var(--orange-soft);
    border:1px solid rgba(255,122,26,.55);color:#ffd9bd;font-size:13px;font-weight:700}
  .link-label{margin-top:22px;font-size:12px;font-weight:800;letter-spacing:.14em;
    text-transform:uppercase;color:var(--muted)}
  .link-label .live{color:var(--orange)}
  .url-row{display:flex;gap:8px;margin-top:10px}
  .url-row input{flex:1;min-width:0;font-size:14px}
  .primary{display:block;width:100%;text-align:center;text-decoration:none;
    padding:17px;margin-top:16px;border:0;border-radius:16px;font-size:17px;
    font-weight:900;color:#fff;
    background:linear-gradient(90deg,#ff8a00,var(--orange2));
    box-shadow:0 14px 32px rgba(255,90,0,.30)}
  .primary[aria-disabled="true"]{opacity:.45;pointer-events:none}
  .manual{display:block;text-align:center;margin-top:14px;color:#ffb37a;font-weight:700}
  .warn{background:rgba(255,176,0,.08);border:1px solid rgba(255,176,0,.4);
    color:#f5d79a;padding:13px 14px;border-radius:14px;line-height:1.5;margin-top:18px}
  #formError{display:none;background:rgba(255,61,0,.12);
    border:1px solid rgba(255,61,0,.55);color:#ffc4b3;padding:12px 14px;
    border-radius:14px;margin-top:16px;line-height:1.5}
  .test-result{min-height:1.4em;color:#ffd9bd;font-weight:600}
  footer{margin-top:22px;color:#7d90a5;font-size:13px;line-height:1.55;text-align:center}
</style>
</head>
<body>
<main>
  <div class="eyebrow">TorBox Library · Addon não oficial</div>
  <div class="brand">
    <img class="addon-avatar" src="https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp" alt="Avatar do addon TorBox Library" width="64" height="64">
    <h1>Sua biblioteca,<br><span class="accent">do seu jeito.</span></h1>
  </div>
  <p class="subtitle">Reproduz no Nuvio somente arquivos que já estão na sua
    biblioteca TorBox — torrents, web downloads e usenet. Nada fica salvo no
    servidor: suas escolhas e chaves vão codificadas no seu link personalizado.</p>
  <div class="info-chips">
    <span class="info-chip">⚡ Configuração rápida</span>
    <span class="info-chip">🎛️ Tudo personalizado</span>
    <span class="info-chip">📺 Compatível com Nuvio/Stremio</span>
    <span class="info-chip">🗂️ Torrents • Web • Usenet</span>
  </div>

  <section class="card" aria-labelledby="contaTitulo">
    <h2 id="contaTitulo">Conta e chaves</h2>
    <p class="hint">Já tem um link de instalação? Importe para editar sem
      redigitar as chaves — a leitura acontece só no seu navegador.</p>
    <label for="importUrl">Importar configuração existente</label>
    <div class="key-row">
      <input id="importUrl" type="text" autocomplete="off"
             placeholder="Cole sua URL de instalação atual">
      <button id="importBtn" class="small-btn" type="button">Importar</button>
    </div>
    <p id="importResult" class="hint" role="status"></p>

    <label for="torboxKey">Chave de API do TorBox</label>
    <div class="key-row">
      <input id="torboxKey" type="password" autocomplete="off"
             placeholder="Cole sua TorBox API Key">
      <button class="small-btn toggle-key" type="button"
              data-target="torboxKey" aria-pressed="false">Mostrar</button>
    </div>
    <p class="hint">Fica nas configurações da sua conta em
      <a href="https://torbox.app" target="_blank" rel="noopener">torbox.app</a>.</p>
    <button id="testTorbox" class="test-btn" type="button">Testar TorBox</button>
    <p id="torboxResult" class="hint test-result" role="status"></p>

    <label for="tmdbKey">Chave de API do TMDB (v3)</label>
    <div class="key-row">
      <input id="tmdbKey" type="password" autocomplete="off"
             placeholder="Cole sua TMDB API Key">
      <button class="small-btn toggle-key" type="button"
              data-target="tmdbKey" aria-pressed="false">Mostrar</button>
    </div>
    <p class="hint">Fica em
      <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org, em Configurações → API</a>.
      Serve para descobrir título e ano do que você abre no Nuvio.</p>
    <button id="testTmdb" class="test-btn" type="button">Testar TMDB</button>
    <p id="tmdbResult" class="hint test-result" role="status"></p>
  </section>

  <section class="card" aria-labelledby="personalizeTitulo">
    <div class="card-head">
      <h2 id="personalizeTitulo">Personalize sua experiência</h2>
      <span class="counter" id="selectedCounter"></span>
    </div>

    <div class="section-title"><span class="ico">▣</span> Qualidade de vídeo</div>
    <p class="hint">Quais resoluções podem aparecer. Arquivo sem resolução
      no nome entra sempre.</p>
    <div class="chips" id="qualityChips">
      <button class="chip quality-chip" type="button" data-quality="2160" aria-pressed="true"><span class="check">✓</span>4K</button>
      <button class="chip quality-chip" type="button" data-quality="1080" aria-pressed="true"><span class="check">✓</span>1080p</button>
      <button class="chip quality-chip" type="button" data-quality="720" aria-pressed="true"><span class="check">✓</span>720p</button>
      <button class="chip quality-chip" type="button" data-quality="480" aria-pressed="true"><span class="check">✓</span>480p</button>
      <button class="chip" id="includeCam" type="button" aria-pressed="false"><span class="check">✓</span>CAM/TS</button>
    </div>

    <div class="section-title"><span class="ico">♪</span> Idioma e áudio</div>
    <p class="hint">Dublado é áudio PT-BR. Com os dois marcados, entram
      dublados e legendados.</p>
    <div class="chips">
      <button class="chip" id="audioDubbed" type="button" aria-pressed="true"><span class="check">✓</span>🇧🇷 Dublado</button>
      <button class="chip" id="audioSubtitled" type="button" aria-pressed="false"><span class="check">✓</span>Legendado</button>
    </div>

    <div class="toggle-row">
      <div>
        <div class="t">Fallback automático</div>
        <div class="d">Mostra alternativas se a sua preferência não estiver disponível.</div>
      </div>
      <span class="switch">
        <input id="fallback" type="checkbox" aria-label="Fallback automático">
        <span class="track"></span>
      </span>
    </div>

    <div class="toggle-row">
      <div>
        <div class="t">Incluir sem marcação de áudio</div>
        <div class="d">Mostra também arquivos cujo nome não diz
          dublado/PT-BR/dual/MULTi. Eles podem ter áudio PT-BR dentro,
          mas o nome não garante. Aparecem depois dos dublados.</div>
      </div>
      <span class="switch">
        <input id="includeUnmarked" type="checkbox"
               aria-label="Incluir sem marcação de áudio">
        <span class="track"></span>
      </span>
    </div>
  </section>

  <details class="card" open>
    <summary>
      <span><span class="t">Configurações da biblioteca</span>
      <span class="d" style="display:block">De quais partes da sua conta os arquivos podem vir.</span></span>
      <span class="chevron">⌄</span>
    </summary>
    <div class="details-body">
      <p class="hint" style="margin-top:0">Todos os conteúdos da sua
        biblioteca aparecem juntos nos resultados: <strong>torrents,
        web downloads e usenet</strong>. Cada cartão de fonte mostra a
        origem, por exemplo “WEB-DL • Torrent” ou “BLURAY REMUX •
        Usenet”. Desligue um tipo abaixo se não quiser ver aquele
        tipo de arquivo.</p>
      <div class="chips">
        <button class="chip source-chip" id="sourceTorrent" type="button" data-source="torrent" aria-pressed="true"><span class="check">✓</span>Torrents</button>
        <button class="chip source-chip" id="sourceWebdl" type="button" data-source="webdl" aria-pressed="true"><span class="check">✓</span>Web downloads</button>
        <button class="chip source-chip" id="sourceUsenet" type="button" data-source="usenet" aria-pressed="true"><span class="check">✓</span>Usenet</button>
      </div>
      <p class="hint">Pelo menos um tipo precisa ficar selecionado.</p>
    </div>
  </details>

  <details class="card">
    <summary>
      <span><span class="t">Configurações avançadas</span>
      <span class="d" style="display:block">Ordenação, limites e exibição das fontes.</span></span>
      <span class="chevron">⌄</span>
    </summary>
    <div class="details-body">
      <label for="sortBy">Ordenar fontes por</label>
      <select id="sortBy">
        <option value="quality" selected>Melhor qualidade primeiro</option>
        <option value="audio">Áudio PT-BR primeiro</option>
        <option value="size">Maior arquivo primeiro</option>
      </select>

      <label for="maxStreams">Máximo de fontes por título</label>
      <input id="maxStreams" type="number" min="1" max="30" step="1" value="20">
      <p class="hint">De 1 a 30 fontes por filme ou episódio.</p>

      <div class="toggle-row">
        <div>
          <div class="t">Ano rigoroso em filmes</div>
          <div class="d">Exige o ano exato do filme no nome do arquivo.</div>
        </div>
        <span class="switch">
          <input id="strictYear" type="checkbox" aria-label="Ano rigoroso em filmes">
          <span class="track"></span>
        </span>
      </div>

      <div class="toggle-row">
        <div>
          <div class="t">Mostrar tamanho do arquivo</div>
          <div class="d">Exibe o tamanho de cada fonte na lista do Nuvio.</div>
        </div>
        <span class="switch">
          <input id="showSize" type="checkbox" checked aria-label="Mostrar tamanho do arquivo">
          <span class="track"></span>
        </span>
      </div>
    </div>
  </details>

  <section class="card" aria-labelledby="prontoTitulo">
    <h2 id="prontoTitulo">Tudo pronto para começar.</h2>
    <div class="summary-chips">
      <span class="summary-chip" id="summaryQualities"></span>
      <span class="summary-chip" id="summaryAudios"></span>
      <span class="summary-chip" id="summarySources"></span>
    </div>

    <div class="link-label">Link personalizado · <span class="live">Atualizado em tempo real</span></div>
    <div class="url-row">
      <input id="installUrl" type="text" readonly
             placeholder="Cole suas chaves acima para gerar seu link">
      <button id="copy" class="small-btn" type="button">Copiar</button>
    </div>
    <p id="formError" role="alert"></p>

    <a id="installStremio" class="primary" href="#" aria-disabled="true">Instalar no Stremio →</a>
    <a id="copyManual" class="manual" href="#">Copiar link manualmente</a>
    <button id="saveConfig" class="test-btn" type="button">
      💾 Salvar configurações</button>
    <p id="saveResult" class="hint test-result" role="status"
       style="text-align:center"></p>
    <a id="resetPrefs" class="manual" href="#">Restaurar opções padrão</a>
    <a id="clearKeys" class="manual" href="#">Apagar chaves salvas</a>
    <p class="hint" style="text-align:center">Suas opções e suas chaves
      ficam salvas somente neste navegador, para já virem preenchidas
      nas próximas configurações. Quem tiver acesso a este aparelho
      pode vê-las — use “Apagar chaves salvas” se quiser removê-las.</p>
    <p class="hint" style="text-align:center">Suas escolhas são aplicadas
      automaticamente ao link. No Nuvio, cole o link em
      Settings → Content &amp; Discovery → Addons.</p>

    <p class="warn">⚠️ O link gerado contém suas chaves codificadas (não é
      criptografia). Não compartilhe esse link com ninguém. Se ele vazar,
      troque suas chaves no TorBox e no TMDB.</p>
  </section>

  <footer>Feito por você, para a sua biblioteca. Este addon não é do TorBox
    nem é endossado por ele — ele apenas usa a sua conta, com as suas
    chaves, para tocar no Nuvio o que já está nela.</footer>
</main>
<script>
  function $(id) { return document.getElementById(id); }
  function pressed(el) { return el.getAttribute('aria-pressed') === 'true'; }
  function setPressed(el, value) {
    el.setAttribute('aria-pressed', value ? 'true' : 'false');
  }
  function base64UrlEncode(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    bytes.forEach(function (b) { binary += String.fromCharCode(b); });
    return btoa(binary).replace(/\\+/g, '-').replace(/\\\//g, '_')
      .replace(/=+$/, '');
  }
  function base64UrlDecode(segment) {
    var base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) base64 += '=';
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function currentConfig() {
    var qualities = [];
    document.querySelectorAll('.quality-chip').forEach(function (chip) {
      if (pressed(chip)) qualities.push(parseInt(chip.dataset.quality, 10));
    });
    var dubbed = pressed($('audioDubbed'));
    var subtitled = pressed($('audioSubtitled'));
    var sources = {};
    document.querySelectorAll('.source-chip').forEach(function (chip) {
      sources[chip.dataset.source] = pressed(chip);
    });
    return {
      torboxKey: $('torboxKey').value.trim(),
      tmdbKey: $('tmdbKey').value.trim(),
      qualities: qualities,
      includeCam: pressed($('includeCam')),
      audioMode: dubbed && subtitled ? 'both'
        : subtitled ? 'subtitled' : 'dubbed',
      audioSelected: dubbed || subtitled,
      fallback: $('fallback').checked,
      includeUnmarkedAudio: $('includeUnmarked').checked,
      sources: sources,
      sortBy: $('sortBy').value,
      maxStreams: parseInt($('maxStreams').value, 10),
      strictYear: $('strictYear').checked,
      showSize: $('showSize').checked
    };
  }

  function validationError(config) {
    if (!config.torboxKey || !config.tmdbKey) {
      return 'Cole suas chaves do TorBox e do TMDB para gerar o link.';
    }
    if (!config.qualities.length) {
      return 'Selecione pelo menos uma qualidade de vídeo.';
    }
    if (!config.audioSelected) {
      return 'Selecione Dublado, Legendado ou os dois.';
    }
    if (!config.sources.torrent && !config.sources.webdl &&
        !config.sources.usenet) {
      return 'Selecione pelo menos um tipo (Torrents, Web ou Usenet).';
    }
    if (!config.maxStreams || config.maxStreams < 1 || config.maxStreams > 30) {
      return 'O máximo de fontes precisa ficar entre 1 e 30.';
    }
    return '';
  }

  var PREFS_KEY = 'torbox-library-prefs';
  var KEYS_KEY = 'torbox-library-keys';
  function saveKeys(config) {
    try {
      if (config.torboxKey || config.tmdbKey) {
        localStorage.setItem(KEYS_KEY, JSON.stringify({
          torboxKey: config.torboxKey, tmdbKey: config.tmdbKey
        }));
      } else {
        localStorage.removeItem(KEYS_KEY);
      }
    } catch (e) { /* navegador sem armazenamento: segue sem salvar */ }
  }
  function loadKeys() {
    try {
      var raw = localStorage.getItem(KEYS_KEY);
      if (!raw) return;
      var keys = JSON.parse(raw);
      if (keys.torboxKey) $('torboxKey').value = keys.torboxKey;
      if (keys.tmdbKey) $('tmdbKey').value = keys.tmdbKey;
    } catch (e) { /* chaves invalidas: ignora */ }
  }
  function savePrefs(config) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        qualities: config.qualities,
        includeCam: config.includeCam,
        audioMode: config.audioMode,
        fallback: config.fallback,
        includeUnmarkedAudio: config.includeUnmarkedAudio,
        sources: config.sources,
        sortBy: config.sortBy,
        maxStreams: config.maxStreams,
        strictYear: config.strictYear,
        showSize: config.showSize
      }));
    } catch (e) { /* navegador sem armazenamento: segue sem salvar */ }
  }
  function applyPrefs(config) {
    var qualities = Array.isArray(config.qualities)
      ? config.qualities : [2160, 1080, 720, 480];
    document.querySelectorAll('.quality-chip').forEach(function (chip) {
      setPressed(chip,
        qualities.indexOf(parseInt(chip.dataset.quality, 10)) >= 0);
    });
    setPressed($('includeCam'), config.includeCam === true);
    var audioMode = config.audioMode || 'dubbed';
    setPressed($('audioDubbed'), audioMode !== 'subtitled');
    setPressed($('audioSubtitled'), audioMode !== 'dubbed');
    $('fallback').checked = config.fallback === true;
    $('includeUnmarked').checked = config.includeUnmarkedAudio === true;
    var sources = config.sources || {};
    document.querySelectorAll('.source-chip').forEach(function (chip) {
      setPressed(chip, sources[chip.dataset.source] !== false);
    });
    $('sortBy').value = ['quality', 'audio', 'size'].indexOf(config.sortBy) >= 0
      ? config.sortBy : 'quality';
    $('maxStreams').value = config.maxStreams || 20;
    $('strictYear').checked = config.strictYear === true;
    $('showSize').checked = config.showSize !== false;
  }
  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (raw) applyPrefs(JSON.parse(raw));
    } catch (e) { /* preferencias invalidas: usa os padroes */ }
  }

  function update() {
    var config = currentConfig();
    savePrefs(config);
    saveKeys(config);
    var qualityCount = config.qualities.length + (config.includeCam ? 1 : 0);
    var audioCount = (pressed($('audioDubbed')) ? 1 : 0) +
      (pressed($('audioSubtitled')) ? 1 : 0);
    var sourceCount = Object.keys(config.sources).filter(function (k) {
      return config.sources[k];
    }).length;
    $('selectedCounter').textContent =
      (qualityCount + audioCount) + ' itens selecionados';
    $('summaryQualities').textContent = qualityCount +
      (qualityCount === 1 ? ' qualidade' : ' qualidades');
    $('summaryAudios').textContent = audioCount +
      (audioCount === 1 ? ' áudio' : ' áudios');
    $('summarySources').textContent = sourceCount +
      (sourceCount === 1 ? ' tipo de arquivo' : ' tipos de arquivo');

    var error = validationError(config);
    var install = $('installStremio');
    if (error) {
      $('installUrl').value = '';
      install.setAttribute('aria-disabled', 'true');
      install.removeAttribute('href');
      return '';
    }
    var payload = {
      torboxKey: config.torboxKey,
      tmdbKey: config.tmdbKey,
      qualities: config.qualities,
      includeCam: config.includeCam,
      audioMode: config.audioMode,
      fallback: config.fallback,
      includeUnmarkedAudio: config.includeUnmarkedAudio,
      sources: config.sources,
      sortBy: config.sortBy,
      maxStreams: config.maxStreams,
      strictYear: config.strictYear,
      showSize: config.showSize
    };
    var url = window.location.origin + '/' +
      base64UrlEncode(JSON.stringify(payload)) + '/manifest.json';
    $('installUrl').value = url;
    install.setAttribute('aria-disabled', 'false');
    install.href = 'stremio://' + url.replace(/^https?:\\/\\//, '');
    return url;
  }

  function showError(message) {
    var box = $('formError');
    box.textContent = message;
    box.style.display = message ? 'block' : 'none';
  }
  function requireValid() {
    var error = validationError(currentConfig());
    showError(error);
    if (error) {
      if (!$('torboxKey').value.trim()) $('torboxKey').focus();
      else if (!$('tmdbKey').value.trim()) $('tmdbKey').focus();
      return false;
    }
    return true;
  }
  function copyLink() {
    if (!requireValid()) return;
    var url = update();
    var done = function () {
      $('copy').textContent = 'Copiado ✓';
      setTimeout(function () { $('copy').textContent = 'Copiar'; }, 2000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () {
        $('installUrl').select();
        document.execCommand('copy');
        done();
      });
    } else {
      $('installUrl').select();
      document.execCommand('copy');
      done();
    }
  }

  document.querySelectorAll('.chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      setPressed(chip, !pressed(chip));
      showError('');
      update();
    });
  });
  ['torboxKey', 'tmdbKey', 'fallback', 'includeUnmarked', 'sortBy', 'maxStreams',
   'strictYear', 'showSize'].forEach(function (id) {
    $(id).addEventListener('input', update);
    $(id).addEventListener('change', update);
  });
  $('copy').addEventListener('click', copyLink);
  $('copyManual').addEventListener('click', function (event) {
    event.preventDefault();
    copyLink();
  });
  $('installStremio').addEventListener('click', function (event) {
    if (!requireValid()) event.preventDefault();
  });

  document.querySelectorAll('.toggle-key').forEach(function (button) {
    button.addEventListener('click', function () {
      var input = $(button.dataset.target);
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? 'Ocultar' : 'Mostrar';
      button.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  });

  function testConnection(kind, inputId, label) {
    var key = $(inputId).value.trim();
    var out = $(kind === 'torbox' ? 'torboxResult' : 'tmdbResult');
    if (!key) { out.textContent = 'Cole a chave do ' + label + ' primeiro.'; return; }
    out.textContent = 'Testando ' + label + '...';
    var button = $(kind === 'torbox' ? 'testTorbox' : 'testTmdb');
    var originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Testando...';
    var body = {};
    body[kind === 'torbox' ? 'torboxKey' : 'tmdbKey'] = key;
    fetch('/test/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (data) {
      if (data.ok && kind === 'torbox') {
        var byType = data.byType || {};
        out.textContent = 'TorBox OK: ' + data.downloads + ' item(ns) (' +
          (byType.torrent || 0) + ' torrent, ' + (byType.webdl || 0) +
          ' web, ' + (byType.usenet || 0) + ' usenet), ' +
          data.videoFiles + ' arquivo(s) de vídeo na sua biblioteca.';
      } else if (data.ok) {
        out.textContent = label + ' OK: chave aceita.';
      } else {
        out.textContent = label + ' recusou a chave ou não respondeu. ' +
          'Confira se copiou a chave inteira.';
      }
    }).catch(function () {
      out.textContent = 'Não consegui testar o ' + label + ' agora. ' +
        'Confira sua conexão e tente de novo.';
    }).then(function () {
      button.disabled = false;
      button.textContent = originalText;
    });
  }
  $('testTorbox').addEventListener('click', function () {
    testConnection('torbox', 'torboxKey', 'TorBox');
  });
  $('testTmdb').addEventListener('click', function () {
    testConnection('tmdb', 'tmdbKey', 'TMDB');
  });

  $('importBtn').addEventListener('click', function () {
    var raw = $('importUrl').value.trim();
    var out = $('importResult');
    try {
      var segment = raw;
      var match = raw.match(/\\/([A-Za-z0-9_-]+)\\/manifest\\.json/);
      if (match) segment = match[1];
      var config = JSON.parse(base64UrlDecode(segment));
      if (!config.torboxKey || !config.tmdbKey) throw new Error('sem chaves');
      $('torboxKey').value = config.torboxKey;
      $('tmdbKey').value = config.tmdbKey;

      var qualities = config.qualities;
      if (!Array.isArray(qualities)) {
        var minQ = parseInt(config.minQuality, 10) || 0;
        var maxQ = parseInt(config.maxQuality, 10) || 0;
        if (maxQ > 0 && minQ > maxQ) maxQ = 0;
        qualities = [2160, 1080, 720, 480].filter(function (q) {
          return q >= minQ && (maxQ === 0 || q <= maxQ);
        });
      }
      applyPrefs({
        qualities: qualities,
        includeCam: typeof config.includeCam === 'boolean'
          ? config.includeCam
          : typeof config.excludeCam === 'boolean' ? !config.excludeCam : true,
        audioMode: config.audioMode ||
          (config.onlyPtBrAudio === false ? 'both' : 'dubbed'),
        fallback: config.fallback,
        includeUnmarkedAudio: config.includeUnmarkedAudio,
        sources: config.sources,
        sortBy: config.sortBy,
        maxStreams: config.maxStreams,
        strictYear: config.strictYear,
        showSize: config.showSize
      });
      out.textContent = 'Configuração importada. Ajuste o que quiser: o ' +
        'link abaixo já foi atualizado.';
      showError('');
      update();
    } catch (e) {
      out.textContent = 'Não consegui ler essa URL. Confira se colou o ' +
        'link de instalação completo, terminando em /manifest.json.';
    }
  });

  $('saveConfig').addEventListener('click', function () {
    var config = currentConfig();
    savePrefs(config);
    saveKeys(config);
    var now = new Date();
    var hora = ('0' + now.getHours()).slice(-2) + ':' +
      ('0' + now.getMinutes()).slice(-2);
    $('saveResult').textContent = 'Configurações salvas neste navegador às ' +
      hora + '. Ao reabrir esta página, tudo volta do jeito que está. ' +
      'Para aplicar opções novas no Nuvio, copie o link acima e troque ' +
      'o link do addon lá — não precisa desinstalar nem reconfigurar ' +
      'do zero.';
  });

  $('resetPrefs').addEventListener('click', function (event) {
    event.preventDefault();
    try { localStorage.removeItem(PREFS_KEY); } catch (e) { /* ignora */ }
    applyPrefs({
      qualities: [2160, 1080, 720, 480], includeCam: false,
      audioMode: 'dubbed', fallback: false, includeUnmarkedAudio: false,
      sources: { torrent: true, webdl: true, usenet: true },
      sortBy: 'quality', maxStreams: 20, strictYear: false, showSize: true
    });
    showError('');
    update();
  });

  $('clearKeys').addEventListener('click', function (event) {
    event.preventDefault();
    try { localStorage.removeItem(KEYS_KEY); } catch (e) { /* ignora */ }
    $('torboxKey').value = '';
    $('tmdbKey').value = '';
    showError('');
    update();
  });

  loadKeys();
  loadPrefs();
  update();
</script>
</body>
</html>`;
}

// --- normalizacao / matching (reaproveitado do plugin) -----------------------

function stripAccents(text) {
  let s = String(text || '');
  try {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch (e) { /* mantem original */ }
  return s;
}

function normalize(text) {
  return stripAccents(text)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function padded(text) {
  return ' ' + normalize(text) + ' ';
}

function containsPhrase(haystack, phrase) {
  const p = normalize(phrase);
  if (!p) return false;
  return padded(haystack).indexOf(' ' + p + ' ') >= 0;
}

function isVideoFile(name) {
  const match = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return !!match && VIDEO_EXTENSIONS.indexOf(match[1]) >= 0;
}

function parseQuality(text) {
  const s = String(text || '').toLowerCase();
  // Qualidade da fonte desempata dentro da mesma resolucao:
  // remux > bluray > web > hdrip/dvdrip > desconhecida > cam/ts.
  let sourceRank = 1;
  if (/\bremux\b/.test(s)) sourceRank = 5;
  else if (/\b(bluray|blu[ ._-]?ray|bdrip|brrip)\b/.test(s)) sourceRank = 4;
  else if (/\b(web[ ._-]?dl|webrip|web)\b/.test(s)) sourceRank = 3;
  else if (/\b(hdrip|dvdrip|dvd)\b/.test(s)) sourceRank = 2;
  else if (/\b(camrip|hdcam|hdts|cam|ts|telesync|telecine)\b/.test(s)) {
    sourceRank = 0;
  }
  let label = 'Auto';
  let rank = 0;
  if (/\b(2160p|4k|uhd)\b/.test(s)) { label = '2160p'; rank = 2160; }
  else if (/\b(1080p|fhd|full[ ._-]?hd)\b/.test(s)) {
    label = '1080p'; rank = 1080;
  } else if (/\b720p\b/.test(s)) { label = '720p'; rank = 720; }
  else if (/\b(480p|sd)\b/.test(s)) { label = '480p'; rank = 480; }
  else {
    const generic = s.match(/\b(\d{3,4})p\b/);
    if (generic) {
      label = generic[1] + 'p';
      rank = parseInt(generic[1], 10) || 0;
    }
  }
  return { label, rank, sourceRank };
}

function formatSize(bytes) {
  let n = Number(bytes) || 0;
  if (!n) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const value = i === 0 ? String(Math.round(n)) : n.toFixed(n >= 10 ? 1 : 2);
  return value.replace(/\.0+$/, '') + ' ' + units[i];
}

// 2 = audio PT-BR explicito, 1 = dual (EN+PT em releases BR), 0 = sem indicacao
function audioPtBrScore(text) {
  const s = ' ' + stripAccents(text).toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ') + ' ';
  const explicit = [
    ' pt br ', ' ptbr ', ' portugues ', ' dublado ', ' dublada ',
    ' nacional ', ' brazilian ', ' audio pt ', ' pt audio ',
    ' audio portugues ', ' portugues brasileiro '
  ];
  for (const marker of explicit) {
    if (s.indexOf(marker) >= 0) return 2;
  }
  if (s.indexOf(' dual ') >= 0) return 1;
  // MULTi/multi-audio: varias faixas de audio, em releases da biblioteca
  // costuma incluir PT-BR mesmo sem dizer "dublado" no nome.
  if (s.indexOf(' multi ') >= 0 || s.indexOf(' multiaudio ') >= 0 ||
      s.indexOf(' multi audio ') >= 0) return 1;
  return 0;
}

function audioTier(text) {
  const s = ' ' + stripAccents(text).toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ') + ' ';
  if (audioPtBrScore(text) === 2) return 3;
  if (s.indexOf(' dual ') >= 0) return 2;
  if (s.indexOf(' multi ') >= 0 || s.indexOf(' multiaudio ') >= 0 ||
      s.indexOf(' multi audio ') >= 0) return 1;
  return 0;
}

function episodeMatches(text, season, episode) {
  const s = String(text || '').toLowerCase();
  const seasonNum = parseInt(season, 10);
  const episodeNum = parseInt(episode, 10);
  if (!seasonNum || !episodeNum) return false;
  const patterns = [
    new RegExp('\\bs0?' + seasonNum + '[ ._-]*e0?' + episodeNum + '\\b', 'i'),
    new RegExp('\\b' + seasonNum + 'x0?' + episodeNum + '\\b', 'i'),
    new RegExp(
      '\\bseason[ ._-]*0?' + seasonNum + '[ ._-]*episode[ ._-]*0?' +
      episodeNum + '\\b', 'i'),
    new RegExp(
      '\\btemporada[ ._-]*0?' + seasonNum + '[ ._-]*episodio[ ._-]*0?' +
      episodeNum + '\\b', 'i')
  ];
  return patterns.some((pattern) => pattern.test(s));
}

const RELEASE_TOKENS = new Set([
  '2160p', '1080p', '720p', '480p', '4k', 'uhd', 'fhd', 'hd', 'sd',
  'bluray', 'blu', 'ray', 'web', 'webdl', 'webrip', 'hdrip', 'dvdrip',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'aac', 'ac3', 'dts',
  'remux', 'proper', 'repack', 'extended', 'uncut', 'amzn', 'nf',
  'dublado', 'dublada', 'legendado', 'legendada', 'dual', 'audio',
  'pt', 'br', 'ptbr', 'portugues', 'nacional', 'brazilian', 'leg',
  'subbed', 'subtitled', 'multi', 'complete', 'completo', 'pack'
]);

function cleanTokens(text) {
  return normalize(text).split(' ').filter(function (token) {
    return token && !RELEASE_TOKENS.has(token);
  });
}

// Variantes em alfabetos nao latinos (cirilico, arabe, chines...) perdem as
// letras na normalizacao e sobra so o numero: "Дюна 3" vira "3", que casava
// com qualquer arquivo com "3" no nome (Season 3, V.3...). Uma variante so
// vale se tiver alguma palavra de verdade, fora termos genericos de parte/
// temporada.
const GENERIC_TITLE_TOKENS = new Set([
  'part', 'parte', 'season', 'temporada', 'episode', 'episodio', 'chapter',
  'capitulo', 'volume', 'vol', 'the', 'and', 'of', 'de', 'do', 'da', 'dos',
  'das', 'e', 'a', 'o', 'um', 'uma', 'one', 'two', 'three', 'four', 'five',
  'um', 'dois', 'tres', 'quatro', 'cinco', 'ii', 'iii', 'iv', 'v'
]);
function isMeaningfulTitle(title) {
  return cleanTokens(title).some(function (token) {
    return /[a-z]{2,}/.test(token) && !GENERIC_TITLE_TOKENS.has(token);
  });
}

// Pontua o titulo: 100 = frase em sequencia, 85 = todos os tokens presentes,
// abaixo disso = fracao de tokens presentes (so para diagnostico).
function titleScore(combinedName, titles) {
  const haystack = cleanTokens(combinedName);
  const haystackSet = new Set(haystack);
  let best = { score: 0, matchedTitle: '' };
  (titles || []).forEach(function (title) {
    if (!isMeaningfulTitle(title)) return;
    const tokens = cleanTokens(title);
    if (!tokens.length) return;
    let contiguous = false;
    for (let i = 0; i + tokens.length <= haystack.length && !contiguous; i++) {
      contiguous = tokens.every(function (token, j) {
        return haystack[i + j] === token;
      });
    }
    const present = tokens.filter(function (token) {
      return haystackSet.has(token);
    }).length;
    let score = 0;
    if (contiguous) score = 100;
    else if (present === tokens.length) score = 85;
    else score = Math.round((present / tokens.length) * 50);
    if (score > best.score) best = { score: score, matchedTitle: title };
  });
  return best;
}

function titleMatches(combinedName, titles) {
  return titleScore(combinedName, titles).score >= 85;
}

function explicitEpisodes(text) {
  const s = String(text || '').toLowerCase();
  const found = [];
  const patterns = [
    /\bs0?(\d{1,2})[ ._-]*e0?(\d{1,4})\b/g,
    /\b(\d{1,2})x0?(\d{1,4})\b/g,
    /\b(?:season|temporada)[ ._-]*0?(\d{1,2})[ ._-]*(?:episode|episodio)[ ._-]*0?(\d{1,4})\b/g
  ];
  patterns.forEach(function (pattern) {
    let m;
    while ((m = pattern.exec(s)) !== null) {
      found.push({ season: parseInt(m[1], 10), episode: parseInt(m[2], 10) });
    }
  });
  return found;
}

function absoluteEpisodes(text) {
  const s = String(text || '');
  const found = [];
  const patterns = [
    /\b(?:ep|eps|episodio|episódio|episode)[ ._-]*0?(\d{1,4})\b/gi,
    /\[\s*0?(\d{1,4})\s*\]/g,
    /\s-\s*0?(\d{1,4})(?=\s*(?:\[|\(|\.|$))/g,
    /(?:^|[\s._-])e0?(\d{1,4})(?=[\s._\-\[]|$)/gi
  ];
  patterns.forEach(function (pattern) {
    let m;
    while ((m = pattern.exec(s)) !== null) {
      const n = parseInt(m[1], 10);
      // ignora ano (1900-2099) e qualidade disfarcada
      if (n && !(n >= 1900 && n <= 2099)) found.push(n);
    }
  });
  return found;
}

const ROMAN_SEASONS = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };

function seasonMarkers(combinedName, titles) {
  const s = ' ' + normalize(combinedName) + ' ';
  const markers = new Set();
  let m;
  const patterns = [
    /\b(?:season|temporada) 0?(\d{1,2})\b/g,
    /\b0?(\d{1,2})(?:st|nd|rd|th) season\b/g,
    /\bs0?(\d{1,2})\b(?!\s*e\d)/g
  ];
  patterns.forEach(function (pattern) {
    while ((m = pattern.exec(s)) !== null) markers.add(parseInt(m[1], 10));
  });
  // numeral romano de temporada (II, III...), se nao fizer parte do titulo
  const titleTokens = new Set();
  (titles || []).forEach(function (title) {
    normalize(title).split(' ').forEach(function (t) { titleTokens.add(t); });
  });
  s.trim().split(' ').forEach(function (token) {
    if (ROMAN_SEASONS[token] && !titleTokens.has(token)) {
      markers.add(ROMAN_SEASONS[token]);
    }
  });
  return markers;
}

// Avalia um arquivo: incluido ou nao, com motivos legiveis p/ diagnostico.
// O ultimo parametro aceita boolean (so o filtro PT-BR, compatibilidade)
// ou o objeto de opcoes normalizado da configuracao.
function evaluateCandidate(candidate, meta, type, season, episode, options) {
  const opts = typeof options === 'boolean'
    ? normalizeOptions({ onlyPtBrAudio: options })
    : normalizeOptions(options);
  const combined = candidate.torrentName + ' ' + candidate.fileName;
  const reasons = [];
  const title = titleScore(combined, meta.titles);
  candidate.titleScore = title.score;
  candidate.matchedTitle = title.matchedTitle;
  candidate.audioScore = audioPtBrScore(combined);
  candidate.audioTier = audioTier(combined);
  candidate.isWebDl = /\b(web[ ._-]?dl|webdl)\b/i.test(combined);
  const quality = parseQuality(combined);
  candidate.qualityRank = quality.rank;
  candidate.sourceRank = quality.sourceRank;
  candidate.yearScore = 1;

  if (!isVideoFile(candidate.fileName)) {
    reasons.push('não é arquivo de vídeo');
  }
  if (title.score < 85) {
    reasons.push('título não casou com nenhuma variante');
  }

  const downloadType = normalizeDownloadType(candidate.downloadType);
  if (!opts.sources[downloadType]) {
    reasons.push('origem desativada nas configurações (' +
      DOWNLOAD_TYPES[downloadType].label + ')');
  }
  // Resolucao cai numa faixa (1440p conta como faixa 1080p, 576p como
  // 480p). Sem resolucao no nome (Auto) entra sempre: nao da para saber.
  if (candidate.qualityRank > 0) {
    const bucket = QUALITY_BUCKETS.find(function (q) {
      return candidate.qualityRank >= q;
    }) || 480;
    candidate.qualityBucket = bucket;
    if (opts.qualities.indexOf(bucket) < 0) {
      reasons.push('qualidade ' + bucket + 'p não selecionada nas configurações');
    }
  }
  if (!opts.includeCam && candidate.sourceRank === 0) {
    reasons.push('fonte CAM/TS não selecionada nas configurações');
  }

  if (type === 'series' || type === 'tv') {
    const seasonNum = parseInt(season, 10);
    const episodeNum = parseInt(episode, 10);
    const explicit = explicitEpisodes(combined);
    if (explicit.length) {
      const hit = explicit.some(function (e) {
        return e.season === seasonNum && e.episode === episodeNum;
      });
      if (!hit) reasons.push('episódio diferente do pedido');
    } else if (absoluteEpisodes(candidate.fileName).indexOf(episodeNum) >= 0 ||
               absoluteEpisodes(candidate.torrentName).indexOf(episodeNum) >= 0) {
      const markers = seasonMarkers(combined, meta.titles);
      if (markers.size && !markers.has(seasonNum)) {
        reasons.push('temporada diferente da pedida');
      }
    } else {
      reasons.push('episódio não encontrado no nome do arquivo');
    }
  } else if (meta.year) {
    const years = (normalize(combined).match(/\b(19|20)\d{2}\b/g) || [])
      .map(function (y) { return parseInt(y, 10); });
    const metaYear = parseInt(meta.year, 10);
    if (years.indexOf(metaYear) >= 0) {
      candidate.yearScore = 2;
    } else if (opts.strictYear) {
      candidate.yearScore = 0;
      reasons.push('ano exato (' + metaYear +
        ') não encontrado no nome (ano rigoroso ligado)');
    } else if (!years.length) {
      candidate.yearScore = 1; // sem ano no nome: casa, ranqueia abaixo
    } else if (years.some(function (y) { return Math.abs(y - metaYear) === 1; })) {
      candidate.yearScore = 1;
    } else {
      candidate.yearScore = 0;
      reasons.push('ano diferente no nome (provável outro filme)');
    }
  }

  candidate.audioFallback = false;
  if (opts.audioMode === 'dubbed' && candidate.audioScore === 0) {
    if (opts.includeUnmarkedAudio) {
      // Sem marcacao no nome: entra, mas ranqueia depois dos dublados.
    } else if (opts.fallback) {
      // Alternativa: so aparece se nenhuma fonte PT-BR casar (analyze).
      candidate.audioFallback = true;
    } else {
      reasons.push('áudio sem marcação PT-BR (dublado/PT-BR/dual) no nome');
    }
  }

  candidate.reasons = reasons;
  candidate.included = reasons.length === 0;
  return candidate;
}

function fileMatches(candidate, meta, type, season, episode) {
  return evaluateCandidate(candidate, meta, type, season, episode, false)
    .included;
}

function collectCandidates(downloads) {
  const candidates = [];
  (downloads || []).forEach((item) => {
    if (!item) return;
    const downloadType = normalizeDownloadType(item.download_type);
    const sourceName = String(item.name || item.title || '');
    const files = Array.isArray(item.files) ? item.files : [];
    files.forEach((file) => {
      if (!file) return;
      const fileName = String(file.name || file.short_name || file.path || '');
      candidates.push({
        downloadType,
        sourceId: item.id,
        torrentId: item.id, // compatibilidade interna
        fileId: file.id,
        sourceName,
        torrentName: sourceName, // compatibilidade interna
        fileName: fileName.split('/').pop(),
        size: Number(file.size) || 0
      });
    });
  });
  return candidates;
}

function countByType(downloads) {
  const counts = { torrent: 0, usenet: 0, webdl: 0 };
  (downloads || []).forEach(function (item) {
    if (item) counts[normalizeDownloadType(item.download_type)]++;
  });
  return counts;
}

// --- HTTP / fluxo de stream ----------------------------------------------------

function makeFetchJson(fetchImpl) {
  return async function fetchJson(url, headers) {
    const options = { headers: headers || {} };
    if (typeof AbortSignal !== 'undefined' &&
        typeof AbortSignal.timeout === 'function') {
      try {
        options.signal = AbortSignal.timeout(20000);
      } catch (e) { /* sem timeout */ }
    }
    const response = await fetchImpl(url, options);
    if (!response || !response.ok) {
      throw new Error('HTTP ' + (response ? response.status : '?'));
    }
    return response.json();
  };
}

async function tmdbFind(fetchJson, imdbId, apiKey, language) {
  const url = TMDB_BASE + '/find/' + encodeURIComponent(imdbId) +
    '?api_key=' + encodeURIComponent(apiKey) +
    '&external_source=imdb_id&language=' + language;
  return fetchJson(url, { Accept: 'application/json' });
}

function pickTmdbResult(data, isSeries) {
  if (!data) return null;
  const primary = isSeries ? data.tv_results : data.movie_results;
  const secondary = isSeries ? data.movie_results : data.tv_results;
  return (primary && primary[0]) || (secondary && secondary[0]) || null;
}

function addTitle(titles, seen, raw) {
  const title = String(raw || '').trim();
  if (title.length < 2 || !isMeaningfulTitle(title)) return;
  const key = normalize(title);
  if (!key || seen.has(key)) return;
  seen.add(key);
  if (titles.length < 30) titles.push(title);
}

async function resolveTmdbByImdb(fetchJson, imdbId, type, apiKey) {
  const isSeries = type === 'series' || type === 'tv';
  const kind = isSeries ? 'tv' : 'movie';
  const found = await Promise.all([
    tmdbFind(fetchJson, imdbId, apiKey, 'pt-BR'),
    tmdbFind(fetchJson, imdbId, apiKey, 'en-US').catch(function () { return null; })
  ]);
  const ptResult = pickTmdbResult(found[0], isSeries);
  const enResult = pickTmdbResult(found[1], isSeries);
  const first = ptResult || enResult;
  if (!first) throw new Error('TMDB sem resultado');

  const titles = [];
  const seen = new Set();
  [ptResult, enResult].forEach(function (result) {
    if (!result) return;
    addTitle(titles, seen, result.title);
    addTitle(titles, seen, result.name);
    addTitle(titles, seen, result.original_title);
    addTitle(titles, seen, result.original_name);
  });

  // variantes extras (best effort): titulos alternativos e traducoes
  if (first.id) {
    const extraUrls = [
      TMDB_BASE + '/' + kind + '/' + first.id + '/alternative_titles?api_key=' +
        encodeURIComponent(apiKey),
      TMDB_BASE + '/' + kind + '/' + first.id + '/translations?api_key=' +
        encodeURIComponent(apiKey)
    ];
    const extras = await Promise.all(extraUrls.map(function (url) {
      return fetchJson(url, { Accept: 'application/json' })
        .catch(function () { return null; });
    }));
    const alt = extras[0];
    const altList = (alt && (alt.results || alt.titles)) || [];
    altList.forEach(function (item) { addTitle(titles, seen, item && item.title); });
    const translations = (extras[1] && extras[1].translations) || [];
    translations.forEach(function (item) {
      const data = (item && item.data) || {};
      addTitle(titles, seen, data.title);
      addTitle(titles, seen, data.name);
    });
  }

  const date = first.release_date || first.first_air_date || '';
  const yearMatch = String(date).match(/^(\d{4})/);
  if (!titles.length) throw new Error('TMDB sem titulo');
  return { titles: titles, year: yearMatch ? yearMatch[1] : '' };
}

async function listTorBoxPage(fetchJson, apiKey, path, offset) {
  const url = TORBOX_BASE + path + '?offset=' + offset +
    '&limit=' + PAGE_LIMIT + '&files=true';
  const body = await fetchJson(url, {
    Accept: 'application/json',
    Authorization: 'Bearer ' + apiKey
  });
  if (body && Array.isArray(body.data)) return body.data;
  if (Array.isArray(body)) return body;
  return [];
}

async function listTorBoxByType(fetchJson, apiKey) {
  const perType = await Promise.all(
    Object.keys(DOWNLOAD_TYPES).map(async function (type) {
      const collected = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const items = await listTorBoxPage(
          fetchJson, apiKey, '/' + DOWNLOAD_TYPES[type].path + '/mylist',
          page * PAGE_LIMIT);
        items.forEach(function (item) {
          collected.push(Object.assign({}, item, { download_type: type }));
        });
        if (items.length < PAGE_LIMIT) break;
      }
      return collected;
    }));
  return perType[0].concat(perType[1], perType[2]);
}

async function listTorBox(fetchJson, apiKey) {
  // Lista combinada oficial: torrents + usenet + web downloads.
  try {
    const collected = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const items = await listTorBoxPage(
        fetchJson, apiKey, '/downloads/mylist', page * PAGE_LIMIT);
      collected.push.apply(collected, items);
      if (items.length < PAGE_LIMIT) break;
    }
    const hasFiles = collected.some(function (item) {
      return item && Array.isArray(item.files);
    });
    if (!collected.length || hasFiles) return collected;
    // Sem arquivos na resposta combinada: cai para as listas por tipo.
  } catch (e) {
    // Conta/versao sem a lista combinada: cai para as listas por tipo.
  }
  return listTorBoxByType(fetchJson, apiKey);
}

// Extrai detalhes de exibicao do nome do arquivo/download, sem inventar
// o que nao estiver no nome e sem duplicar tokens (HDR10+ nao vira HDR10,
// DD+ nao vira DD, DTS-HD MA nao vira DTS).
function parseStreamDetails(text) {
  const s = ' ' + String(text || '').toLowerCase()
    .replace(/_/g, ' ') + ' ';
  let resolution = 'Auto';
  if (/\b(2160p|4k|uhd)\b/.test(s)) resolution = '4K';
  else {
    const generic = s.match(/\b(\d{3,4})p\b/);
    if (generic) resolution = generic[1] + 'p';
    else if (/\b(fhd|full[ ._-]?hd)\b/.test(s)) resolution = '1080p';
    else if (/\bsd\b/.test(s)) resolution = '480p';
  }

  let sourceType = '';
  const remux = /\bremux\b/.test(s);
  const bluray = /\b(bluray|blu[ ._-]?ray|bdrip|brrip)\b/.test(s);
  if (remux && bluray) sourceType = 'BLURAY REMUX';
  else if (remux) sourceType = 'REMUX';
  else if (bluray) sourceType = 'BLURAY';
  else if (/\b(web[ ._-]?dl|webdl)\b/.test(s)) sourceType = 'WEB-DL';
  else if (/\bwebrip\b/.test(s)) sourceType = 'WEBRIP';
  else if (/\bhdtv\b/.test(s)) sourceType = 'HDTV';
  else if (/\bhdrip\b/.test(s)) sourceType = 'HDRIP';
  else if (/\b(dvdrip|dvd)\b/.test(s)) sourceType = 'DVDRIP';
  else if (/\b(camrip|hdcam|cam)\b/.test(s)) sourceType = 'CAM';
  else if (/\b(hdts|telesync|telecine|ts)\b/.test(s)) sourceType = 'TS';
  else if (/\bweb\b/.test(s)) sourceType = 'WEB';

  const video = [];
  if (/\b(dv|dovi|dolby[ ._-]?vision)\b/.test(s)) video.push('Dolby Vision');
  if (/hdr10\+|hdr10plus/.test(s)) video.push('HDR10+');
  else if (/\bhdr10\b/.test(s)) video.push('HDR10');
  else if (/\bhdr\b/.test(s)) video.push('HDR');
  if (/\b10[ ._-]?bit\b/.test(s)) video.push('10bit');
  if (/\bimax\b/.test(s)) video.push('IMAX');

  const audio = [];
  if (/\batmos\b/.test(s)) audio.push('Atmos');
  if (/\btrue[ ._-]?hd\b/.test(s)) audio.push('TrueHD');
  if (/dts[ ._-]?hd[ ._-]?ma|dtshdma/.test(s)) audio.push('DTS-HD MA');
  else if (/dts[ ._-]?hd/.test(s)) audio.push('DTS-HD');
  else if (/\bdts\b/.test(s)) audio.push('DTS');
  if (/dd\+|ddp(?=[ ._-]?\d|\b)|\beac3\b|dolby digital plus/.test(s)) audio.push('DD+');
  else if (/\bdd\b|\bac3\b/.test(s)) audio.push('DD');
  if (/\baac\b/.test(s)) audio.push('AAC');
  if (/\bflac\b/.test(s)) audio.push('FLAC');
  const channels = s.match(/(?<![0-9])(7\.1|5\.1|2\.0)(?![0-9])/);
  if (channels) audio.push(channels[1]);

  return { resolution, sourceType, video, audio };
}

function languageLine(combined, audioScore) {
  const s = ' ' + stripAccents(combined).toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ') + ' ';
  const legendado = / (legendado|legendada|subtitled|subbed) /.test(s);
  if (audioScore === 2) return '🗣️ 🇧🇷 Dublado';
  if (audioScore === 1) {
    if (/ (multi|multiaudio) /.test(s) && s.indexOf(' dual ') < 0) {
      return '🗣️ 🌐 Multi-áudio';
    }
    return '🗣️ 🇧🇷 Dublado 💬 Legendado';
  }
  if (legendado) return '💬 Legendado';
  if (/ (original|eng|english) /.test(s)) return '🌐 Original';
  return '';
}

async function requestStream(fetchJson, apiKey, candidate, showSize) {
  try {
    const kind = DOWNLOAD_TYPES[normalizeDownloadType(candidate.downloadType)];
    const url = TORBOX_BASE + '/' + kind.path + '/requestdl?token=' +
      encodeURIComponent(apiKey) +
      '&' + kind.idParam + '=' +
      encodeURIComponent(String(candidate.sourceId)) +
      '&file_id=' + encodeURIComponent(String(candidate.fileId));
    const body = await fetchJson(url, { Accept: 'application/json' });
    const cdnUrl = body && typeof body.data === 'string' ? body.data : '';
    if (!cdnUrl || cdnUrl.indexOf('http') !== 0) return null;
    const combined = candidate.torrentName + ' ' + candidate.fileName;
    const quality = parseQuality(combined);
    const details = parseStreamDetails(combined);
    const size = showSize === false ? '' : formatSize(candidate.size);
    const lines = [];
    lines.push(details.sourceType
      ? details.sourceType + ' • ' + kind.label
      : kind.label);
    const detailParts = [];
    if (details.video.length) {
      detailParts.push('☀️ ' + details.video.join(' • '));
    }
    if (details.audio.length) {
      detailParts.push('🔊 ' + details.audio.join(' • '));
    }
    if (detailParts.length) lines.push(detailParts.join(' '));
    if (size) lines.push('📦 ' + size);
    const language = languageLine(combined, candidate.audioScore);
    if (language) lines.push(language);
    const title = lines.join('\n');
    const audioLabel = candidate.audioScore === 2 ? 'PT-BR'
      : candidate.audioScore === 1 ? 'Dual' : '';
    return {
      name: '🌸 ' + details.resolution,
      title,
      description: title,
      url: cdnUrl,
      behaviorHints: {
        filename: candidate.fileName,
        videoSize: showSize === false ? undefined : (candidate.size || undefined),
        bingeGroup: 'torbox-library-' + quality.label.toLowerCase() +
          (audioLabel ? '-' + audioLabel.toLowerCase() : '')
      }
    };
  } catch (e) {
    return null;
  }
}

// Ordenacoes configuraveis. Padrao (quality): da melhor qualidade para a
// pior - resolucao, fonte (remux/bluray/web/cam), audio PT-BR explicito
// antes do dual, arquivo maior. audio: PT-BR explicito primeiro, depois
// qualidade. size: maior arquivo primeiro, depois qualidade.
function sortMatches(a, b, sortBy) {
  const byQuality = function () {
    if (b.qualityRank !== a.qualityRank) return b.qualityRank - a.qualityRank;
    if ((b.sourceRank || 0) !== (a.sourceRank || 0)) {
      return (b.sourceRank || 0) - (a.sourceRank || 0);
    }
    return 0;
  };
  const tier = function (c) {
    return typeof c.audioTier === 'number' ? c.audioTier
      : c.audioScore === 2 ? 3 : c.audioScore === 1 ? 2 : 0;
  };
  const group = function (c) {
    const t = tier(c);
    return t >= 2 ? 2 : t;
  };
  const multiWebDl = function () {
    if (tier(a) === 1 && tier(b) === 1 &&
        !!a.isWebDl !== !!b.isWebDl) {
      return a.isWebDl ? -1 : 1;
    }
    return 0;
  };
  if (sortBy === 'audio') {
    if (tier(b) !== tier(a)) return tier(b) - tier(a);
    const mw = multiWebDl();
    if (mw) return mw;
    const q = byQuality();
    if (q) return q;
  } else if (sortBy === 'size') {
    if (b.size !== a.size) return b.size - a.size;
    const q = byQuality();
    if (q) return q;
    if (tier(b) !== tier(a)) return tier(b) - tier(a);
  } else {
    if (group(b) !== group(a)) return group(b) - group(a);
    const mw = multiWebDl();
    if (mw) return mw;
    const q = byQuality();
    if (q) return q;
    if (tier(b) !== tier(a)) return tier(b) - tier(a);
    if (b.size !== a.size) return b.size - a.size;
  }
  if (b.size !== a.size) return b.size - a.size;
  if (b.yearScore !== a.yearScore) return b.yearScore - a.yearScore;
  return b.titleScore - a.titleScore;
}

// Cache em memoria da instancia quente: titulos TMDB por 6h e lista da
// biblioteca TorBox por 45s. Nada e persistido; some ao reiniciar.
const CACHE_BY_FETCH = new WeakMap();
function cacheFor(fetchImpl) {
  let cache = CACHE_BY_FETCH.get(fetchImpl);
  if (!cache) {
    cache = { tmdb: new Map(), torbox: new Map() };
    CACHE_BY_FETCH.set(fetchImpl, cache);
  }
  return cache;
}
function cachedPromise(map, key, ttlMs, load) {
  const now = Date.now();
  const hit = map.get(key);
  if (hit && hit.expires > now) return hit.promise;
  const promise = load();
  map.set(key, { promise: promise, expires: now + ttlMs });
  promise.catch(function () {
    const current = map.get(key);
    if (current && current.promise === promise) map.delete(key);
  });
  return promise;
}

async function analyze(fetchImpl, config, type, videoId) {
  const fetchJson = makeFetchJson(fetchImpl);
  const parts = String(videoId || '').split(':');
  const imdbId = parts[0];
  const season = parts[1];
  const episode = parts[2];
  if (!/^tt\d+$/.test(imdbId)) throw new Error('videoId invalido');
  if ((type === 'series' || type === 'tv') && (!season || !episode)) {
    throw new Error('episodio ausente no videoId');
  }

  const opts = normalizeOptions(config);
  const cache = cacheFor(fetchImpl);
  // TMDB e TorBox em paralelo (antes era um depois do outro).
  const both = await Promise.all([
    cachedPromise(cache.tmdb, type + ':' + imdbId, 6 * 60 * 60 * 1000,
      function () {
        return resolveTmdbByImdb(fetchJson, imdbId, type, config.tmdbKey);
      }),
    cachedPromise(cache.torbox, String(config.torboxKey || ''), 45 * 1000,
      function () { return listTorBox(fetchJson, config.torboxKey); })
  ]);
  const meta = both[0];
  const downloads = both[1];
  const candidates = collectCandidates(downloads);
  const evaluated = candidates
    .filter(function (candidate) {
      return candidate.sourceId !== undefined && candidate.sourceId !== null &&
        candidate.fileId !== undefined && candidate.fileId !== null;
    })
    .map(function (candidate) {
      return evaluateCandidate(
        candidate, meta, type, season, episode, opts);
    });

  const included = evaluated.filter(function (c) { return c.included; });
  const preferred = included.filter(function (c) { return !c.audioFallback; });
  const pool = preferred.length ? preferred : included;
  const seenFiles = new Set();
  const matches = pool
    .sort(function (a, b) { return sortMatches(a, b, opts.sortBy); })
    .filter(function (c) {
      // Mesmo arquivo repetido (ex.: torrent e web) aparece uma vez so.
      const key = normalize(c.fileName) + '|' + c.size;
      if (seenFiles.has(key)) return false;
      seenFiles.add(key);
      return true;
    })
    .slice(0, opts.maxStreams);

  const near = evaluated.slice().sort(function (a, b) {
    if (b.titleScore !== a.titleScore) return b.titleScore - a.titleScore;
    if (b.audioScore !== a.audioScore) return b.audioScore - a.audioScore;
    return b.size - a.size;
  }).slice(0, 20);

  return {
    meta: meta,
    type: type,
    videoId: videoId,
    totalDownloads: downloads.length,
    totalTorrents: downloads.length,
    byType: countByType(downloads),
    options: opts,
    totalFiles: candidates.length,
    totalVideos: candidates.filter(function (c) {
      return isVideoFile(c.fileName);
    }).length,
    matches: matches,
    near: near
  };
}

async function getStreams(fetchImpl, config, type, videoId) {
  const fetchJson = makeFetchJson(fetchImpl);
  const result = await analyze(fetchImpl, config, type, videoId);
  const streams = await Promise.all(result.matches.map(function (candidate) {
    return requestStream(fetchJson, config.torboxKey, candidate, result.options.showSize);
  }));
  return streams.filter(Boolean);
}

function audioLabel(score) {
  return score === 2 ? 'PT-BR explícito' : score === 1 ? 'dual' : 'sem marcação';
}

async function debugStream(fetchImpl, config, type, videoId) {
  const result = await analyze(fetchImpl, config, type, videoId);
  return {
    ok: true,
    tipo: type,
    videoId: videoId,
    tituloResolvido: result.meta.titles[0] || '',
    ano: result.meta.year || null,
    variantesTentadas: result.meta.titles,
    filtroSomentePtBrAudio: !!config.onlyPtBrAudio,
    configAplicada: result.options,
    totalDownloads: result.totalDownloads,
    totalPorTipo: result.byType,
    totalArquivos: result.totalFiles,
    totalVideos: result.totalVideos,
    candidatosProximos: result.near.map(function (c) {
      return {
        arquivo: c.fileName,
        origem: DOWNLOAD_TYPES[normalizeDownloadType(c.downloadType)].label,
        download: c.sourceName,
        audioPtBr: audioLabel(c.audioScore),
        varianteQueCasou: c.matchedTitle || null,
        incluido: c.included,
        motivos: c.included ? [c.audioFallback ? 'incluído como alternativa (fallback de áudio)' : 'incluído'] : c.reasons
      };
    }),
    streamsQueSeriamRetornados: result.matches.map(function (c) {
      const quality = parseQuality(c.torrentName + ' ' + c.fileName);
      return {
        nome: ADDON_NAME + ' | ' + quality.label,
        qualidade: quality.label,
        audioPtBr: audioLabel(c.audioScore),
        arquivo: c.fileName,
        tamanho: formatSize(c.size) || null
      };
    })
  };
}

async function testTorbox(fetchImpl, apiKey) {
  const fetchJson = makeFetchJson(fetchImpl);
  const downloads = await listTorBox(fetchJson, apiKey);
  const candidates = collectCandidates(downloads);
  return {
    ok: true,
    downloads: downloads.length,
    torrents: downloads.length, // compatibilidade com a pagina antiga
    byType: countByType(downloads),
    videoFiles: candidates.filter(function (c) {
      return isVideoFile(c.fileName);
    }).length
  };
}

async function testTmdb(fetchImpl, apiKey) {
  const fetchJson = makeFetchJson(fetchImpl);
  await fetchJson(
    TMDB_BASE + '/configuration?api_key=' + encodeURIComponent(apiKey),
    { Accept: 'application/json' });
  return { ok: true };
}

// --- handler -------------------------------------------------------------------

function send(res, status, contentType, body) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === 'string') {
    try { return Promise.resolve(JSON.parse(req.body)); }
    catch (e) { return Promise.resolve({}); }
  }
  return new Promise(function (resolve) {
    let data = '';
    req.on('data', function (chunk) {
      data += chunk;
      if (data.length > 65536) req.destroy();
    });
    req.on('end', function () {
      try { resolve(JSON.parse(data || '{}')); }
      catch (e) { resolve({}); }
    });
    req.on('error', function () { resolve({}); });
  });
}

function requestPathname(req) {
  // Na Vercel, o rewrite para /api/index.js pode trocar req.url pelo
  // destino; o caminho original vai no parametro __path (vercel.json).
  const parsed = new URL(req.url || '/', 'http://localhost');
  const forwarded = parsed.searchParams.get('__path');
  if (forwarded !== null) {
    return '/' + forwarded.replace(/^\/+/, '');
  }
  if ((parsed.pathname === '/api/index.js' || parsed.pathname === '/api') &&
      req.headers) {
    const original = req.headers['x-vercel-original-url'] ||
      req.headers['x-original-url'];
    if (original) {
      try {
        return new URL(original, 'http://localhost').pathname;
      } catch (e) { /* usa o pathname abaixo */ }
    }
  }
  return parsed.pathname;
}

function createHandler(options) {
  const fetchImpl = (options && options.fetchImpl) ||
    (typeof fetch !== 'undefined' ? fetch : null);

  return async function handler(req, res) {
    try {
      if (req.method === 'OPTIONS') {
        send(res, 204, 'text/plain; charset=utf-8', '');
        return;
      }
      const pathname0 = requestPathname(req);
      if (req.method === 'POST' &&
          (pathname0 === '/test/torbox' || pathname0 === '/test/tmdb')) {
        if (!fetchImpl) {
          sendJson(res, 200, { ok: false, error: 'indisponível' });
          return;
        }
        const body = await readJsonBody(req);
        try {
          if (pathname0 === '/test/torbox') {
            const key = String(body.torboxKey || '').trim();
            if (!key) throw new Error('sem chave');
            sendJson(res, 200, await testTorbox(fetchImpl, key));
          } else {
            const key = String(body.tmdbKey || '').trim();
            if (!key) throw new Error('sem chave');
            sendJson(res, 200, await testTmdb(fetchImpl, key));
          }
        } catch (e) {
          sendJson(res, 200, {
            ok: false,
            error: 'chave recusada ou serviço não respondeu'
          });
        }
        return;
      }
      if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }

      const pathname = requestPathname(req);
      const segments = pathname.split('/').filter(Boolean).map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch (e) {
          return segment;
        }
      });

      // / e /manifest.json e /configure (sem config)
      if (segments.length === 0 || segments[0] === 'manifest.json') {
        sendJson(res, 200, buildManifest(false));
        return;
      }
      if (segments.length === 1 && segments[0] === 'configure') {
        send(res, 200, 'text/html; charset=utf-8', configureHtml());
        return;
      }
      if (segments.length === 3 && segments[0] === 'stream') {
        // stream sem config: nada a entregar, sem erro para o Nuvio
        sendJson(res, 200, { streams: [] });
        return;
      }

      // rotas configuradas: /<config>/...
      const config = decodeConfig(segments[0]);
      if (segments.length === 2 && segments[1] === 'manifest.json') {
        sendJson(res, 200, buildManifest(!!config));
        return;
      }
      if (segments.length === 2 && segments[1] === 'configure') {
        send(res, 200, 'text/html; charset=utf-8', configureHtml());
        return;
      }
      if (segments.length === 5 && segments[1] === 'debug' &&
          segments[2] === 'stream') {
        const debugType = segments[3];
        const debugVideoId = segments[4].replace(/\.json$/i, '');
        if (!config || !fetchImpl ||
            (debugType !== 'movie' && debugType !== 'series')) {
          sendJson(res, 200, {
            ok: false,
            error: 'configuração inválida ou tipo não suportado'
          });
          return;
        }
        try {
          sendJson(res, 200,
            await debugStream(fetchImpl, config, debugType, debugVideoId));
        } catch (e) {
          sendJson(res, 200, {
            ok: false,
            error: 'não consegui consultar TMDB/TorBox; ' +
              'confira as chaves nos botões de teste do /configure'
          });
        }
        return;
      }
      if (segments.length === 4 && segments[1] === 'stream') {
        const type = segments[2];
        const videoId = segments[3].replace(/\.json$/i, '');
        if (!config || !fetchImpl ||
            (type !== 'movie' && type !== 'series')) {
          sendJson(res, 200, { streams: [] });
          return;
        }
        let streams = [];
        try {
          streams = await getStreams(fetchImpl, config, type, videoId);
        } catch (e) {
          streams = [];
        }
        sendJson(res, 200, { streams });
        return;
      }

      sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      // nunca 500 para o Nuvio nas rotas de stream/manifest
      try {
        sendJson(res, 200, { streams: [] });
      } catch (ignored) { /* resposta ja enviada */ }
    }
  };
}

module.exports = {
  createHandler,
  buildManifest,
  configureHtml,
  encodeConfig,
  decodeConfig,
  getStreams,
  analyze,
  debugStream,
  testTorbox,
  testTmdb,
  _internals: {
    titleScore,
    explicitEpisodes,
    absoluteEpisodes,
    seasonMarkers,
    evaluateCandidate,
    normalize,
    parseQuality,
    formatSize,
    audioPtBrScore,
    audioTier,
    episodeMatches,
    collectCandidates,
    parseStreamDetails,
    normalizeOptions,
    sortMatches
  }
};

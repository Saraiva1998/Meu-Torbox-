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
 * {torboxKey, tmdbKey, onlyPtBrAudio, sortBy, minQuality, maxQuality,
 * sources, excludeCam, maxStreams, strictYear}. URLs antigas, so com as
 * chaves e onlyPtBrAudio, continuam valendo (o resto usa os padroes).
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
function normalizeOptions(raw) {
  const input = (raw && typeof raw === 'object') ? raw : {};
  const sortBy = ['quality', 'audio', 'size'].indexOf(input.sortBy) >= 0
    ? input.sortBy : 'quality';
  function qualityOption(value, allowed) {
    const n = parseInt(value, 10);
    return allowed.indexOf(n) >= 0 ? n : 0;
  }
  const minQuality = qualityOption(input.minQuality, [0, 480, 720, 1080, 2160]);
  let maxQuality = qualityOption(input.maxQuality, [0, 720, 1080, 2160]);
  if (maxQuality > 0 && minQuality > maxQuality) maxQuality = 0;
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
    onlyPtBrAudio: input.onlyPtBrAudio !== false,
    sortBy,
    minQuality,
    maxQuality,
    sources,
    excludeCam: input.excludeCam === true,
    maxStreams,
    strictYear: input.strictYear === true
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
    version: '1.4.0',
    description:
      'Reproduz no Nuvio apenas arquivos de vídeo que já estão na sua ' +
      'biblioteca TorBox (torrents, web downloads e usenet), somente ' +
      'com áudio PT-BR por padrão. Não busca ' +
      'torrents novos nem fontes externas.',
    logo: 'https://www.google.com/s2/favicons?domain=torbox.app&sz=128',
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
<title>Configurar ${ADDON_NAME}</title>
<meta name="theme-color" content="#050d08">
<link rel="icon" href="https://torbox.app/brand-kit/torbox-symbol.svg">
<style>
  :root {
    --bg: #050d08; --surface: #0a1710; --surface-2: #0e2016;
    --border: #24503a; --text: #f2f7f3; --muted: #b9ccbd;
    --green: #00e676; --green-2: #00c853; --teal: #00bfa5;
    --danger: #ffb4a2;
  }
  * { box-sizing: border-box; }
  body {
    font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
    margin: 0; padding: 28px 16px 40px; color: var(--text);
    background:
      radial-gradient(560px 320px at 85% -60px, rgba(0,191,165,.28), transparent 65%),
      radial-gradient(640px 380px at -10% 0, rgba(0,230,118,.20), transparent 60%),
      linear-gradient(160deg, #07130c 0%, var(--bg) 55%, #04140f 100%);
    background-color: var(--bg); min-height: 100vh;
  }
  body::before {
    content: ""; position: fixed; inset: 0; pointer-events: none; opacity: .35;
    background-image: radial-gradient(rgba(0,230,118,.16) 1px, transparent 1.4px);
    background-size: 22px 22px;
    mask-image: linear-gradient(180deg, #000 0%, transparent 55%);
    -webkit-mask-image: linear-gradient(180deg, #000 0%, transparent 55%);
  }
  main {
    position: relative; max-width: 560px; margin: 0 auto;
    background: linear-gradient(180deg, rgba(20,44,30,.92), rgba(10,23,16,.96));
    border: 1px solid var(--border); border-radius: 22px;
    padding: 26px 22px 28px;
    box-shadow: 0 24px 60px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.05);
  }
  .brand { display: flex; align-items: center; gap: 14px; margin-bottom: 6px; }
  .brand img { width: 48px; height: 48px; flex: 0 0 auto; }
  h1 { font-size: 26px; line-height: 1.1; margin: 0; letter-spacing: -.02em; }
  h1 .accent { color: var(--green); }
  .badge {
    display: inline-block; margin-top: 8px; padding: 4px 10px;
    font-size: 12px; font-weight: 700; letter-spacing: .04em;
    text-transform: uppercase; color: #8ff5bd;
    background: rgba(0,230,118,.10); border: 1px solid rgba(0,230,118,.35);
    border-radius: 999px;
  }
  p { line-height: 1.55; color: var(--muted); }
  fieldset {
    border: 1px solid var(--border); border-radius: 16px;
    margin: 22px 0 0; padding: 6px 16px 18px; background: rgba(7,19,12,.45);
  }
  legend {
    padding: 0 8px; font-size: 13px; font-weight: 800;
    letter-spacing: .06em; text-transform: uppercase; color: #8ff5bd;
  }
  label.field { display: block; margin: 16px 0 7px; font-weight: 700; }
  input[type="password"], input[type="text"], input[type="number"], select {
    width: 100%; padding: 13px 14px; font-size: 16px; border-radius: 12px;
    border: 1px solid var(--border); background: #07130c; color: var(--text);
    outline: none; transition: border-color .15s, box-shadow .15s;
  }
  select { appearance: auto; }
  input:focus, select:focus, button:focus-visible, a:focus-visible {
    border-color: var(--green);
    box-shadow: 0 0 0 3px rgba(0,230,118,.28);
    outline: 2px solid rgba(0,230,118,.55); outline-offset: 1px;
  }
  input::placeholder { color: #7e937f; }
  .key-row { display: flex; gap: 8px; }
  .key-row input { flex: 1 1 auto; min-width: 0; }
  .key-row button {
    width: auto; flex: 0 0 auto; margin-top: 0; padding: 0 16px;
    font-size: 14px;
  }
  .toggle {
    display: flex; align-items: flex-start; gap: 12px; margin-top: 16px;
    padding: 14px; border: 1px solid var(--border); border-radius: 14px;
    background: var(--surface-2); font-weight: 700; cursor: pointer;
  }
  .toggle input {
    width: 24px; height: 24px; flex: 0 0 auto; margin-top: 1px;
    accent-color: var(--green-2);
  }
  .toggle small {
    display: block; margin-top: 3px; font-weight: 400;
    color: var(--muted); line-height: 1.45;
  }
  button, a.button {
    display: block; width: 100%; padding: 15px; margin-top: 14px;
    font-size: 16px; font-weight: 800; text-align: center;
    text-decoration: none; border: 0; border-radius: 12px; cursor: pointer;
    background: linear-gradient(90deg, var(--green), var(--teal));
    color: #03130a; box-shadow: 0 10px 26px rgba(0,230,118,.25);
    transition: transform .1s, filter .15s;
  }
  button:active, a.button:active { transform: translateY(1px); filter: brightness(1.05); }
  button.secondary, a.button.secondary {
    background: transparent; color: #c9f7da;
    border: 1px solid rgba(0,230,118,.45); box-shadow: none;
  }
  .warn {
    background: rgba(255,176,0,.08); border: 1px solid rgba(255,176,0,.4);
    color: #f5d79a; padding: 13px 14px; border-radius: 14px;
  }
  .error {
    display: none; background: rgba(255,90,60,.10);
    border: 1px solid rgba(255,120,90,.55); color: var(--danger);
    padding: 12px 14px; border-radius: 14px; font-weight: 600;
  }
  #result { display: none; }
  #installUrl { word-break: break-all; }
  .hint { font-size: 14px; margin-top: 7px; }
  .hint a { color: var(--green); }
  #testResult, #importResult, #copyFeedback {
    min-height: 1.4em; color: #c9f7da; font-weight: 600;
  }
  footer {
    margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border);
    font-size: 13px; color: #93ab98; line-height: 1.5;
  }
</style>
</head>
<body>
<main>
  <div class="brand">
    <img src="https://torbox.app/brand-kit/torbox-symbol.svg"
         alt="Símbolo do TorBox" width="48" height="48">
    <div>
      <h1>TorBox <span class="accent">Library</span></h1>
      <span class="badge">Addon não oficial · funciona com TorBox</span>
    </div>
  </div>
  <p>Este addon reproduz no Nuvio somente arquivos que já estão na sua
     biblioteca TorBox — torrents, web downloads e usenet. Configure as
     opções abaixo e gere sua URL de instalação. Nada fica salvo no
     servidor: as opções e chaves vão codificadas na própria URL.</p>

  <fieldset>
    <legend>Conta e chaves</legend>

    <label class="field" for="importUrl">Já tem uma URL de instalação?</label>
    <input id="importUrl" type="text" autocomplete="off"
           placeholder="Cole sua URL atual para importar a configuração"
           aria-describedby="importHint">
    <p class="hint" id="importHint">A importação acontece só neste aparelho,
       decodificando a URL no navegador — nada é enviado para o servidor.</p>
    <button id="importConfig" class="secondary" type="button">Importar configuração</button>
    <p id="importResult" class="hint" role="status"></p>

    <label class="field" for="torboxKey">Chave de API do TorBox</label>
    <div class="key-row">
      <input id="torboxKey" type="password" autocomplete="off"
             placeholder="Cole sua TorBox API Key"
             aria-describedby="torboxKeyHint">
      <button id="toggleTorboxKey" class="secondary" type="button"
              aria-pressed="false">Mostrar</button>
    </div>
    <p class="hint" id="torboxKeyHint">Fica nas configurações da sua conta em
       <a href="https://torbox.app" target="_blank" rel="noopener noreferrer">torbox.app</a>.</p>
    <button id="testTorbox" class="secondary" type="button">Testar TorBox</button>

    <label class="field" for="tmdbKey">Chave de API do TMDB (v3)</label>
    <div class="key-row">
      <input id="tmdbKey" type="password" autocomplete="off"
             placeholder="Cole sua TMDB API Key"
             aria-describedby="tmdbKeyHint">
      <button id="toggleTmdbKey" class="secondary" type="button"
              aria-pressed="false">Mostrar</button>
    </div>
    <p class="hint" id="tmdbKeyHint">Fica em
       <a href="https://www.themoviedb.org/settings/api" target="_blank"
          rel="noopener noreferrer">themoviedb.org, em Configurações → API</a>.
       Serve para descobrir título e ano a partir do ID que o Nuvio envia.</p>
    <button id="testTmdb" class="secondary" type="button">Testar TMDB</button>
    <p id="testResult" class="hint" role="status"></p>
  </fieldset>

  <fieldset>
    <legend>Áudio e qualidade</legend>

    <label class="toggle" for="onlyPtBrAudio">
      <input id="onlyPtBrAudio" type="checkbox" checked>
      <span>Somente áudio PT-BR
        <small>Mostra apenas arquivos cujo nome indique áudio em português
        brasileiro (dublado, PT-BR, dual...). Arquivos só legendados ou sem
        marcação de áudio ficam de fora.</small></span>
    </label>

    <label class="field" for="minQuality">Qualidade mínima</label>
    <select id="minQuality" aria-describedby="minQualityHint">
      <option value="0" selected>Sem mínimo</option>
      <option value="480">480p ou melhor</option>
      <option value="720">720p ou melhor</option>
      <option value="1080">1080p ou melhor</option>
      <option value="2160">2160p (4K) somente</option>
    </select>
    <p class="hint" id="minQualityHint">Arquivos abaixo dessa resolução — ou
       sem resolução no nome — ficam de fora.</p>

    <label class="field" for="maxQuality">Qualidade máxima</label>
    <select id="maxQuality" aria-describedby="maxQualityHint">
      <option value="0" selected>Sem limite</option>
      <option value="720">Até 720p</option>
      <option value="1080">Até 1080p</option>
      <option value="2160">Até 2160p (4K)</option>
    </select>
    <p class="hint" id="maxQualityHint">Útil para economizar internet ou se o
       aparelho não roda 4K bem.</p>

    <label class="toggle" for="excludeCam">
      <input id="excludeCam" type="checkbox">
      <span>Excluir CAM/TS
        <small>Esconde gravações de cinema (CAMRip, HDCAM, TS, telesync),
        mesmo que a resolução pareça alta.</small></span>
    </label>
  </fieldset>

  <fieldset>
    <legend>Biblioteca</legend>
    <p class="hint">De quais partes da sua conta TorBox o addon pode puxar
       arquivos. Pelo menos uma precisa ficar ligada.</p>

    <label class="toggle" for="sourceTorrent">
      <input id="sourceTorrent" type="checkbox" checked>
      <span>Torrents
        <small>Downloads de torrent já presentes na sua biblioteca.</small></span>
    </label>
    <label class="toggle" for="sourceWebdl">
      <input id="sourceWebdl" type="checkbox" checked>
      <span>Web downloads
        <small>Arquivos baixados de links/hospedeiros (webdl).</small></span>
    </label>
    <label class="toggle" for="sourceUsenet">
      <input id="sourceUsenet" type="checkbox" checked>
      <span>Usenet
        <small>Downloads de usenet já presentes na sua biblioteca.</small></span>
    </label>

    <label class="toggle" for="strictYear">
      <input id="strictYear" type="checkbox">
      <span>Ano rigoroso (filmes)
        <small>Exige o ano exato do filme no nome do arquivo. Reduz nomes
        errados e remakes, mas pode esconder arquivos sem ano no nome.</small></span>
    </label>
  </fieldset>

  <fieldset>
    <legend>Resultados</legend>

    <label class="field" for="sortBy">Ordenar fontes por</label>
    <select id="sortBy" aria-describedby="sortByHint">
      <option value="quality" selected>Melhor qualidade primeiro</option>
      <option value="audio">Áudio PT-BR primeiro</option>
      <option value="size">Maior arquivo primeiro</option>
    </select>
    <p class="hint" id="sortByHint">Qualidade considera resolução e fonte
       (Remux/BluRay/WEB antes de CAM). Áudio põe dublado explícito antes do
       dual. Tamanho ordena pelo peso do arquivo.</p>

    <label class="field" for="maxStreams">Máximo de fontes por título</label>
    <input id="maxStreams" type="number" min="1" max="30" step="1" value="20"
           inputmode="numeric" aria-describedby="maxStreamsHint">
    <p class="hint" id="maxStreamsHint">Entre 1 e 30. O padrão é 20.</p>
  </fieldset>

  <fieldset>
    <legend>Gerar instalação</legend>
    <p class="warn">⚠️ A URL gerada contém suas chaves codificadas (não é
       criptografia). Não compartilhe essa URL com ninguém. Se ela vazar,
       troque suas chaves no TorBox e no TMDB.</p>
    <p id="formError" class="error" role="alert"></p>
    <button id="generate" type="button">Gerar URL de instalação</button>

    <div id="result">
      <label class="field" for="installUrl">Sua URL de instalação</label>
      <input id="installUrl" type="text" readonly>
      <button id="copy" class="secondary" type="button">Copiar URL</button>
      <p id="copyFeedback" class="hint" role="status"></p>
      <a id="installStremio" class="button secondary" href="#">Instalar no Stremio</a>
      <p class="hint">No Nuvio, cole a URL copiada em
         Settings → Content &amp; Discovery → Addons. O botão acima abre o
         Stremio, se ele estiver instalado neste aparelho.</p>
    </div>
  </fieldset>

  <footer>Feito por você, para a sua biblioteca. Este addon não é do
     TorBox nem é endossado por ele — ele apenas usa a sua conta, com as
     suas chaves, para tocar no Nuvio o que já está nela.</footer>
</main>
<script>
  function base64UrlEncode(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    bytes.forEach(function (b) { binary += String.fromCharCode(b); });
    return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_')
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
  function el(id) { return document.getElementById(id); }
  function showError(message, focusId) {
    var box = el('formError');
    box.textContent = message;
    box.style.display = message ? 'block' : 'none';
    if (message && focusId) el(focusId).focus();
  }
  function toggleKeyVisibility(inputId, buttonId) {
    var input = el(inputId);
    var button = el(buttonId);
    var showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    button.textContent = showing ? 'Mostrar' : 'Ocultar';
    button.setAttribute('aria-pressed', showing ? 'false' : 'true');
  }
  el('toggleTorboxKey').addEventListener('click', function () {
    toggleKeyVisibility('torboxKey', 'toggleTorboxKey');
  });
  el('toggleTmdbKey').addEventListener('click', function () {
    toggleKeyVisibility('tmdbKey', 'toggleTmdbKey');
  });
  function testConnection(kind, inputId, label) {
    var key = el(inputId).value.trim();
    var out = el('testResult');
    if (!key) { out.textContent = 'Cole a chave do ' + label + ' primeiro.'; return; }
    out.textContent = 'Testando ' + label + '...';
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
      out.textContent = 'Não consegui testar o ' + label + ' agora.';
    });
  }
  el('testTorbox').addEventListener('click', function () {
    testConnection('torbox', 'torboxKey', 'TorBox');
  });
  el('testTmdb').addEventListener('click', function () {
    testConnection('tmdb', 'tmdbKey', 'TMDB');
  });
  function collectConfig() {
    return {
      torboxKey: el('torboxKey').value.trim(),
      tmdbKey: el('tmdbKey').value.trim(),
      onlyPtBrAudio: el('onlyPtBrAudio').checked,
      sortBy: el('sortBy').value,
      minQuality: parseInt(el('minQuality').value, 10) || 0,
      maxQuality: parseInt(el('maxQuality').value, 10) || 0,
      sources: {
        torrent: el('sourceTorrent').checked,
        webdl: el('sourceWebdl').checked,
        usenet: el('sourceUsenet').checked
      },
      excludeCam: el('excludeCam').checked,
      maxStreams: parseInt(el('maxStreams').value, 10),
      strictYear: el('strictYear').checked
    };
  }
  function validate(config) {
    if (!config.torboxKey) {
      return { message: 'Cole sua chave de API do TorBox.', focus: 'torboxKey' };
    }
    if (!config.tmdbKey) {
      return { message: 'Cole sua chave de API do TMDB (v3).', focus: 'tmdbKey' };
    }
    if (!config.sources.torrent && !config.sources.webdl &&
        !config.sources.usenet) {
      return { message: 'Ligue pelo menos uma origem da biblioteca ' +
        '(torrents, web downloads ou usenet).', focus: 'sourceTorrent' };
    }
    if (config.maxQuality > 0 && config.minQuality > config.maxQuality) {
      return { message: 'A qualidade mínima não pode ser maior que a ' +
        'qualidade máxima.', focus: 'minQuality' };
    }
    if (!isFinite(config.maxStreams) || config.maxStreams < 1 ||
        config.maxStreams > 30) {
      return { message: 'O máximo de fontes precisa ser um número entre ' +
        '1 e 30.', focus: 'maxStreams' };
    }
    return null;
  }
  el('generate').addEventListener('click', function () {
    var config = collectConfig();
    var problem = validate(config);
    if (problem) { showError(problem.message, problem.focus); return; }
    showError('');
    var encoded = base64UrlEncode(JSON.stringify(config));
    var url = window.location.origin + '/' + encoded + '/manifest.json';
    el('installUrl').value = url;
    el('installStremio').href =
      'stremio://' + url.replace(/^https?:\\/\\//, '');
    el('copyFeedback').textContent = '';
    el('result').style.display = 'block';
    el('installUrl').focus();
    el('installUrl').select();
  });
  el('copy').addEventListener('click', function () {
    var input = el('installUrl');
    var button = el('copy');
    function done() {
      button.textContent = 'Copiado ✓';
      el('copyFeedback').textContent = 'Copiado. Agora cole no Nuvio em ' +
        'Settings → Content & Discovery → Addons.';
      setTimeout(function () { button.textContent = 'Copiar URL'; }, 2500);
    }
    input.select();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(done).catch(function () {
        document.execCommand('copy');
        done();
      });
    } else {
      document.execCommand('copy');
      done();
    }
  });
  function applyImported(config) {
    var sources = config.sources || {};
    el('torboxKey').value = config.torboxKey || '';
    el('tmdbKey').value = config.tmdbKey || '';
    el('onlyPtBrAudio').checked = config.onlyPtBrAudio !== false;
    el('sortBy').value = ['quality', 'audio', 'size'].indexOf(config.sortBy) >= 0
      ? config.sortBy : 'quality';
    el('minQuality').value = String(config.minQuality || 0);
    el('maxQuality').value = String(config.maxQuality || 0);
    el('sourceTorrent').checked = sources.torrent !== false;
    el('sourceWebdl').checked = sources.webdl !== false;
    el('sourceUsenet').checked = sources.usenet !== false;
    el('excludeCam').checked = config.excludeCam === true;
    el('maxStreams').value = String(
      Math.min(30, Math.max(1, parseInt(config.maxStreams, 10) || 20)));
    el('strictYear').checked = config.strictYear === true;
  }
  el('importConfig').addEventListener('click', function () {
    var out = el('importResult');
    var raw = el('importUrl').value.trim();
    if (!raw) {
      out.textContent = 'Cole sua URL de instalação atual primeiro.';
      el('importUrl').focus();
      return;
    }
    try {
      var segment = raw;
      if (raw.indexOf('://') >= 0) {
        var parts = new URL(raw).pathname.split('/').filter(Boolean);
        var manifestAt = parts.indexOf('manifest.json');
        segment = manifestAt > 0 ? parts[manifestAt - 1] : parts[0];
      }
      var config = JSON.parse(base64UrlDecode(segment));
      if (!config || typeof config !== 'object') throw new Error('invalida');
      applyImported(config);
      showError('');
      out.textContent = 'Configuração importada. Confira as opções e gere ' +
        'uma URL nova quando quiser.';
    } catch (e) {
      out.textContent = 'Não consegui ler essa URL. Confira se colou a URL ' +
        'de instalação completa, terminada em /manifest.json.';
    }
  });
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
  if (opts.minQuality > 0 && candidate.qualityRank < opts.minQuality) {
    reasons.push('qualidade abaixo do mínimo configurado (' +
      opts.minQuality + 'p)');
  }
  if (opts.maxQuality > 0 && candidate.qualityRank > opts.maxQuality) {
    reasons.push('qualidade acima do máximo configurado (' +
      opts.maxQuality + 'p)');
  }
  if (opts.excludeCam && candidate.sourceRank === 0) {
    reasons.push('fonte CAM/TS excluída nas configurações');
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

  if (opts.onlyPtBrAudio && candidate.audioScore === 0) {
    reasons.push('áudio sem marcação PT-BR (dublado/PT-BR/dual) no nome');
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

async function requestStream(fetchJson, apiKey, candidate) {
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
    const quality = parseQuality(candidate.torrentName + ' ' + candidate.fileName);
    const size = formatSize(candidate.size);
    const audioLabel = candidate.audioScore === 2 ? 'PT-BR'
      : candidate.audioScore === 1 ? 'Dual' : '';
    const details = [quality.label, audioLabel, kind.label, size].filter(Boolean);
    return {
      name: ADDON_NAME + ' | ' + quality.label,
      title: ADDON_NAME + '\n' + details.join(' • ') + '\n' + candidate.fileName,
      description: candidate.fileName + (size ? ' (' + size + ')' : ''),
      url: cdnUrl,
      behaviorHints: {
        filename: candidate.fileName,
        videoSize: candidate.size || undefined,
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
  if (sortBy === 'audio') {
    if (b.audioScore !== a.audioScore) return b.audioScore - a.audioScore;
    const q = byQuality();
    if (q) return q;
  } else if (sortBy === 'size') {
    if (b.size !== a.size) return b.size - a.size;
    const q = byQuality();
    if (q) return q;
    if (b.audioScore !== a.audioScore) return b.audioScore - a.audioScore;
  } else {
    const q = byQuality();
    if (q) return q;
    if (b.audioScore !== a.audioScore) return b.audioScore - a.audioScore;
    if (b.size !== a.size) return b.size - a.size;
  }
  if (b.size !== a.size) return b.size - a.size;
  if (b.yearScore !== a.yearScore) return b.yearScore - a.yearScore;
  return b.titleScore - a.titleScore;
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
  const meta = await resolveTmdbByImdb(fetchJson, imdbId, type, config.tmdbKey);
  const downloads = await listTorBox(fetchJson, config.torboxKey);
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

  const matches = evaluated.filter(function (c) { return c.included; })
    .sort(function (a, b) { return sortMatches(a, b, opts.sortBy); })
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
    return requestStream(fetchJson, config.torboxKey, candidate);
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
        motivos: c.included ? ['incluído'] : c.reasons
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
    episodeMatches,
    collectCandidates,
    normalizeOptions,
    sortMatches
  }
};

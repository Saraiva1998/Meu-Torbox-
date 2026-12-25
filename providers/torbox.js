/*
 * TorBox Library - provider do Nuvio (plugin no aparelho, sem servidor).
 *
 * Escopo: encontra e reproduz SOMENTE arquivos de video que ja estejam na
 * biblioteca TorBox do proprio usuario (GET /torrents/mylist). Nao busca
 * torrents, indexadores, magnets novos nem qualquer fonte externa.
 *
 * Filtro de audio (ligado por padrao): so mostra arquivos cujo nome (ou o
 * nome do torrent) indique audio PT-BR - pt-br, ptbr, portugues, dublado,
 * nacional, brazilian, audio pt. "Dual" tambem entra, mas depois do audio
 * PT-BR explicito. Arquivo so legendado ou sem marcacao de audio fica fora
 * enquanto o filtro estiver ligado (settings: onlyPtBrAudio).
 *
 * Runtime: Promise chains + ES2016 (sem async/await), pois o runtime do
 * Nuvio nao executa async/await de forma confiavel em codigo carregado.
 * Qualquer erro ou ausencia de resultado retorna [] (nunca lanca).
 *
 * Chaves: ficam nas settings do provider no aparelho
 * (globalThis.SCRAPER_SETTINGS). Nada de chave hardcoded aqui. A URL
 * entregue ao player e a URL CDN temporaria do TorBox, sem a API key.
 */

var PROVIDER_NAME = "TorBox Library";
var TORBOX_BASE = "https://api.torbox.app/v1/api";
var TMDB_BASE = "https://api.themoviedb.org/3";
var PAGE_LIMIT = 100;
var MAX_PAGES = 20;
var MAX_STREAMS = 20;
var VIDEO_EXTENSIONS = [
  "mkv", "mp4", "avi", "mov", "m4v", "webm", "ts", "m2ts", "wmv",
  "flv", "mpg", "mpeg"
];

function settings() {
  var s = {};
  try {
    s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) || {};
  } catch (e) {
    s = {};
  }
  return s;
}

function torboxKey() {
  var s = settings();
  return String(s.torboxApiKey || s.torbox_api_key || s.torboxKey || "").trim();
}

function tmdbKey() {
  var s = settings();
  return String(s.tmdbApiKey || s.tmdb_api_key || s.tmdbKey || "").trim();
}

function onlyPtBrAudio() {
  var s = settings();
  var v = s.onlyPtBrAudio;
  if (v === undefined || v === null) {
    v = s.only_pt_br_audio;
  }
  if (v === undefined || v === null) {
    return true; // padrao: somente audio PT-BR
  }
  if (v === false || v === 0) {
    return false;
  }
  if (typeof v === "string") {
    var lower = v.toLowerCase();
    return !(lower === "false" || lower === "0" || lower === "off" || lower === "no");
  }
  return !!v;
}

function onSettings() {
  return Promise.resolve([
    { type: "header", label: "TorBox Library" },
    {
      type: "text",
      key: "torboxApiKey",
      label: "TorBox API Key",
      description: "Chave da sua conta TorBox. Fica salva so neste aparelho; nunca compartilhe.",
      isPassword: true,
      defaultValue: ""
    },
    {
      type: "text",
      key: "tmdbApiKey",
      label: "TMDB API Key (v3)",
      description: "Usada para descobrir o titulo/ano a partir do ID do TMDB. Sem ela, o provider nao retorna streams.",
      isPassword: true,
      defaultValue: ""
    },
    {
      type: "toggle",
      key: "onlyPtBrAudio",
      label: "Somente áudio PT-BR",
      description: "Mostra apenas arquivos cujo nome indique áudio em português brasileiro (pt-br, dublado, nacional, dual...). Arquivos sem marcação de áudio ficam fora.",
      defaultValue: true
    }
  ]);
}

// --- normalizacao / matching -------------------------------------------------

function stripAccents(text) {
  var s = String(text || "");
  try {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  } catch (e) {}
  return s;
}

function normalize(text) {
  return stripAccents(text)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\s+|\s+$/g, "");
}

function padded(text) {
  return " " + normalize(text) + " ";
}

function containsPhrase(haystack, phrase) {
  var p = normalize(phrase);
  if (!p) {
    return false;
  }
  return padded(haystack).indexOf(" " + p + " ") >= 0;
}

function isVideoFile(name) {
  var match = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return !!match && VIDEO_EXTENSIONS.indexOf(match[1]) >= 0;
}

function parseQuality(text) {
  var s = String(text || "").toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(s)) {
    return { label: "2160p", rank: 2160 };
  }
  if (/\b(1080p|fhd|full[ ._-]?hd)\b/.test(s)) {
    return { label: "1080p", rank: 1080 };
  }
  if (/\b720p\b/.test(s)) {
    return { label: "720p", rank: 720 };
  }
  if (/\b(480p|sd)\b/.test(s)) {
    return { label: "480p", rank: 480 };
  }
  var generic = s.match(/\b(\d{3,4})p\b/);
  if (generic) {
    return { label: generic[1] + "p", rank: parseInt(generic[1], 10) || 0 };
  }
  return { label: "Auto", rank: 0 };
}

function formatSize(bytes) {
  var n = Number(bytes) || 0;
  if (!n) {
    return "";
  }
  var units = ["B", "KB", "MB", "GB", "TB"];
  var i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n = n / 1024;
    i++;
  }
  var value = i === 0 ? String(Math.round(n)) : n.toFixed(n >= 10 ? 1 : 2);
  return value.replace(/\.0+$/, "") + " " + units[i];
}

// 2 = audio PT-BR explicito, 1 = dual (EN+PT em releases BR), 0 = sem indicacao
function audioPtBrScore(text) {
  var s = " " + stripAccents(text).toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  var explicit = [
    " pt br ", " ptbr ", " portugues ", " dublado ", " dublada ",
    " nacional ", " brazilian ", " audio pt ", " pt audio ",
    " audio portugues ", " portugues brasileiro "
  ];
  for (var i = 0; i < explicit.length; i++) {
    if (s.indexOf(explicit[i]) >= 0) {
      return 2;
    }
  }
  if (s.indexOf(" dual ") >= 0) {
    return 1;
  }
  return 0;
}

function isSubtitleOnly(text) {
  var s = " " + stripAccents(text).toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  var markers = [" legendado ", " legendada ", " leg ", " subbed ", " subtitled "];
  for (var i = 0; i < markers.length; i++) {
    if (s.indexOf(markers[i]) >= 0) {
      return true;
    }
  }
  return false;
}

function pad2(n) {
  n = parseInt(n, 10) || 0;
  return n < 10 ? "0" + n : String(n);
}

function episodeMatches(text, season, episode) {
  var s = String(text || "").toLowerCase();
  var seasonNum = parseInt(season, 10);
  var episodeNum = parseInt(episode, 10);
  if (!seasonNum || !episodeNum) {
    return false;
  }
  var patterns = [
    new RegExp("\\bs0?" + seasonNum + "[ ._-]*e0?" + episodeNum + "\\b", "i"),
    new RegExp("\\b" + seasonNum + "x0?" + episodeNum + "\\b", "i"),
    new RegExp(
      "\\bseason[ ._-]*0?" + seasonNum + "[ ._-]*episode[ ._-]*0?" + episodeNum + "\\b",
      "i"
    ),
    new RegExp(
      "\\btemporada[ ._-]*0?" + seasonNum + "[ ._-]*episodio[ ._-]*0?" + episodeNum + "\\b",
      "i"
    )
  ];
  for (var i = 0; i < patterns.length; i++) {
    if (patterns[i].test(s)) {
      return true;
    }
  }
  return false;
}

function titleMatches(combinedName, titles) {
  for (var i = 0; i < titles.length; i++) {
    if (containsPhrase(combinedName, titles[i])) {
      return true;
    }
  }
  return false;
}

function fileMatches(candidate, meta, mediaType, season, episode) {
  var combined = candidate.torrentName + " " + candidate.fileName;
  if (!isVideoFile(candidate.fileName)) {
    return false;
  }
  if (!titleMatches(combined, meta.titles)) {
    return false;
  }
  if (mediaType === "tv" || mediaType === "series") {
    return episodeMatches(candidate.fileName, season, episode) ||
      episodeMatches(combined, season, episode);
  }
  if (meta.year) {
    return padded(combined).indexOf(" " + meta.year + " ") >= 0;
  }
  return true;
}

// --- HTTP --------------------------------------------------------------------

function fetchJson(url, headers) {
  var options = { headers: headers || {} };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    try {
      options.signal = AbortSignal.timeout(20000);
    } catch (e) {}
  }
  return fetch(url, options).then(function (response) {
    if (!response || !response.ok) {
      throw new Error("HTTP " + (response ? response.status : "?"));
    }
    return response.json();
  });
}

function resolveTmdb(tmdbId, mediaType, apiKey) {
  var kind = mediaType === "tv" || mediaType === "series" ? "tv" : "movie";
  var url = TMDB_BASE + "/" + kind + "/" + encodeURIComponent(String(tmdbId)) +
    "?api_key=" + encodeURIComponent(apiKey) + "&language=pt-BR";
  return fetchJson(url, { Accept: "application/json" }).then(function (data) {
    var titles = [];
    var raw = [
      data && data.title, data && data.name,
      data && data.original_title, data && data.original_name
    ];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i] && titles.indexOf(raw[i]) < 0) {
        titles.push(String(raw[i]));
      }
    }
    var date = (data && (data.release_date || data.first_air_date)) || "";
    var yearMatch = String(date).match(/^(\d{4})/);
    if (!titles.length) {
      throw new Error("TMDB sem titulo");
    }
    return { titles: titles, year: yearMatch ? yearMatch[1] : "" };
  });
}

function listTorBoxPage(apiKey, offset, collected, page) {
  var url = TORBOX_BASE + "/torrents/mylist?offset=" + offset + "&limit=" + PAGE_LIMIT;
  return fetchJson(url, {
    Accept: "application/json",
    Authorization: "Bearer " + apiKey
  }).then(function (body) {
    var items = [];
    if (body && Array.isArray(body.data)) {
      items = body.data;
    } else if (Array.isArray(body)) {
      items = body;
    }
    var all = collected.concat(items);
    if (items.length >= PAGE_LIMIT && page + 1 < MAX_PAGES) {
      return listTorBoxPage(apiKey, offset + PAGE_LIMIT, all, page + 1);
    }
    return all;
  });
}

function collectCandidates(torrents) {
  var candidates = [];
  (torrents || []).forEach(function (torrent) {
    if (!torrent) {
      return;
    }
    var torrentId = torrent.id;
    var torrentName = String(torrent.name || torrent.title || "");
    var files = Array.isArray(torrent.files) ? torrent.files : [];
    files.forEach(function (file) {
      if (!file) {
        return;
      }
      var fileName = String(file.name || file.short_name || file.path || "");
      // file.name pode vir com caminho; fica so o nome final p/ exibicao/match
      var baseName = fileName.split("/").pop();
      candidates.push({
        torrentId: torrentId,
        fileId: file.id,
        torrentName: torrentName,
        fileName: baseName,
        size: Number(file.size) || 0
      });
    });
  });
  return candidates;
}

function requestDownloadUrl(apiKey, candidate) {
  var url = TORBOX_BASE + "/torrents/requestdl?token=" + encodeURIComponent(apiKey) +
    "&torrent_id=" + encodeURIComponent(String(candidate.torrentId)) +
    "&file_id=" + encodeURIComponent(String(candidate.fileId));
  return fetchJson(url, { Accept: "application/json" })
    .then(function (body) {
      var cdnUrl = body && typeof body.data === "string" ? body.data : "";
      if (!cdnUrl || cdnUrl.indexOf("http") !== 0) {
        return null;
      }
      var quality = parseQuality(candidate.torrentName + " " + candidate.fileName);
      var size = formatSize(candidate.size);
      var audioLabel = candidate.audioScore === 2 ? "PT-BR" :
        candidate.audioScore === 1 ? "Dual" : "";
      var details = [quality.label, audioLabel, size].filter(function (p) { return !!p; });
      return {
        name: PROVIDER_NAME + " | " + quality.label,
        title: PROVIDER_NAME + "\n" + details.join(" • ") + "\n" + candidate.fileName,
        description: candidate.fileName + (size ? " (" + size + ")" : ""),
        url: cdnUrl,
        quality: quality.label
      };
    })
    .catch(function () {
      return null;
    });
}

// --- entrada -----------------------------------------------------------------

function getStreams(tmdbId, mediaType, season, episode) {
  var torKey = torboxKey();
  var tmKey = tmdbKey();
  if (!torKey || !tmKey || !tmdbId) {
    return Promise.resolve([]);
  }
  var filterPtBr = onlyPtBrAudio();

  return resolveTmdb(tmdbId, mediaType, tmKey)
    .then(function (meta) {
      return listTorBoxPage(torKey, 0, [], 0).then(function (torrents) {
        var matches = collectCandidates(torrents)
          .filter(function (candidate) {
            if (candidate.torrentId === undefined || candidate.torrentId === null ||
                candidate.fileId === undefined || candidate.fileId === null) {
              return false;
            }
            if (!fileMatches(candidate, meta, mediaType, season, episode)) {
              return false;
            }
            candidate.audioScore = audioPtBrScore(
              candidate.torrentName + " " + candidate.fileName
            );
            if (filterPtBr && candidate.audioScore === 0) {
              // sem audio PT-BR indicado (inclui so-legendado): fora
              return false;
            }
            candidate.qualityRank = parseQuality(
              candidate.torrentName + " " + candidate.fileName
            ).rank;
            return true;
          })
          .sort(function (a, b) {
            if (b.audioScore !== a.audioScore) {
              return b.audioScore - a.audioScore;
            }
            if (b.qualityRank !== a.qualityRank) {
              return b.qualityRank - a.qualityRank;
            }
            return b.size - a.size;
          })
          .slice(0, MAX_STREAMS);

        return Promise.all(matches.map(function (candidate) {
          return requestDownloadUrl(torKey, candidate);
        }));
      });
    })
    .then(function (streams) {
      return (streams || []).filter(function (s) { return !!s; });
    })
    .catch(function () {
      return [];
    });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getStreams: getStreams,
    onSettings: onSettings,
    _internals: {
      normalize: normalize,
      parseQuality: parseQuality,
      formatSize: formatSize,
      audioPtBrScore: audioPtBrScore,
      isSubtitleOnly: isSubtitleOnly,
      episodeMatches: episodeMatches,
      onlyPtBrAudio: onlyPtBrAudio
    }
  };
} else {
  var root = typeof globalThis !== "undefined" ? globalThis :
    typeof global !== "undefined" ? global : this;
  root.getStreams = getStreams;
  root.onSettings = onSettings;
}

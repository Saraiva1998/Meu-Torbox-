/* Testes offline do provider TorBox Library (fetch mockado, sem chave real).
 * Rodar: node tests/run.js
 */
"use strict";
const assert = require("assert");
const provider = require("../providers/torbox.js");

let passed = 0;
function ok(name) {
  passed++;
  console.log("ok - " + name);
}

function jsonResponse(body, status) {
  return Promise.resolve({
    ok: !status || status < 400,
    status: status || 200,
    json: () => Promise.resolve(body)
  });
}

// Biblioteca TorBox inventada
const LIBRARY = [
  {
    id: 10,
    name: "The.Invented.City.2021.1080p.Dublado.WEB-DL",
    files: [
      { id: 100, name: "The.Invented.City.2021.1080p.Dublado.mkv", size: 2 * 1024 ** 3 },
      { id: 101, name: "The.Invented.City.2021.1080p.Dublado.srt", size: 50000 }
    ]
  },
  {
    id: 11,
    name: "The.Invented.City.2021.2160p.Dual.Audio",
    files: [
      { id: 110, name: "The.Invented.City.2021.2160p.Dual.Audio.mkv", size: 8 * 1024 ** 3 }
    ]
  },
  {
    id: 12,
    name: "The.Invented.City.2021.1080p.Legendado",
    files: [
      { id: 120, name: "The.Invented.City.2021.1080p.Legendado.mkv", size: 2 * 1024 ** 3 }
    ]
  },
  {
    id: 13,
    name: "The.Invented.City.2021.720p.WEB-DL",
    files: [
      { id: 130, name: "The.Invented.City.2021.720p.mkv", size: 900 * 1024 ** 2 }
    ]
  },
  {
    id: 14,
    name: "Outra.Coisa.2020.1080p.Dublado",
    files: [
      { id: 140, name: "Outra.Coisa.2020.1080p.Dublado.mkv", size: 1024 ** 3 }
    ]
  },
  {
    id: 15,
    name: "Serie.Inventada.S01.PT-BR.1080p",
    files: [
      { id: 150, name: "Serie.Inventada.S01E01.1080p.PT-BR.mkv", size: 1024 ** 3 },
      { id: 151, name: "Serie.Inventada.S01E02.1080p.PT-BR.mkv", size: 1024 ** 3 },
      { id: 152, name: "Serie.Inventada.1x02.720p.Nacional.mkv", size: 500 * 1024 ** 2 }
    ]
  }
];

function installFetchMock(options) {
  options = options || {};
  const calls = [];
  global.fetch = function (url, opts) {
    calls.push({ url: String(url), opts: opts || {} });
    const u = String(url);
    if (options.failAll) {
      return jsonResponse({ detail: "erro inventado" }, 500);
    }
    if (u.indexOf("api.themoviedb.org/3/movie/111") >= 0) {
      return jsonResponse({
        title: "A Cidade Inventada",
        original_title: "The Invented City",
        release_date: "2021-05-01"
      });
    }
    if (u.indexOf("api.themoviedb.org/3/movie/999") >= 0) {
      return jsonResponse({
        title: "Filme Que Nao Esta Na Biblioteca",
        original_title: "Not In Library At All",
        release_date: "2019-01-01"
      });
    }
    if (u.indexOf("api.themoviedb.org/3/tv/222") >= 0) {
      return jsonResponse({
        name: "Série Inventada",
        original_name: "Serie Inventada",
        first_air_date: "2023-01-01"
      });
    }
    if (u.indexOf("api.torbox.app/v1/api/torrents/mylist") >= 0) {
      // confere que a chave vai no header, nao na URL
      assert.ok(
        opts && opts.headers && opts.headers.Authorization === "Bearer chave-torbox-falsa",
        "Authorization Bearer esperado no mylist"
      );
      assert.strictEqual(u.indexOf("chave-torbox-falsa"), -1);
      return jsonResponse({ success: true, data: LIBRARY });
    }
    if (u.indexOf("api.torbox.app/v1/api/torrents/requestdl") >= 0) {
      const fileId = (u.match(/file_id=(\d+)/) || [])[1];
      return jsonResponse({
        success: true,
        data: "https://cdn.exemplo.inventado/arquivo-" + fileId + ".mkv?exp=123"
      });
    }
    return jsonResponse({ detail: "url inesperada: " + u }, 404);
  };
  return calls;
}

function setSettings(extra) {
  globalThis.SCRAPER_SETTINGS = Object.assign(
    { torboxApiKey: "chave-torbox-falsa", tmdbApiKey: "chave-tmdb-falsa" },
    extra || {}
  );
}

async function main() {
  // settings / toggle padrao
  const settingsDef = await provider.onSettings();
  const toggle = settingsDef.find((f) => f.key === "onlyPtBrAudio");
  assert.ok(toggle && toggle.type === "toggle" && toggle.defaultValue === true);
  assert.ok(settingsDef.some((f) => f.key === "torboxApiKey" && f.isPassword));
  assert.ok(settingsDef.some((f) => f.key === "tmdbApiKey" && f.isPassword));
  ok("onSettings: chaves como senha + toggle PT-BR ligado por padrao");

  // audio score unitario
  const score = provider._internals.audioPtBrScore;
  assert.strictEqual(score("Filme.2021.Dublado.1080p"), 2);
  assert.strictEqual(score("Filme.2021.PT-BR.1080p"), 2);
  assert.strictEqual(score("Filme.2021.ptbr.1080p"), 2);
  assert.strictEqual(score("Filme.2021.Português.1080p"), 2);
  assert.strictEqual(score("Filme.2021.Nacional.1080p"), 2);
  assert.strictEqual(score("Filme.2021.Dual.Audio.1080p"), 1);
  assert.strictEqual(score("Filme.2021.Legendado.1080p"), 0);
  assert.strictEqual(score("Filme.2021.1080p.WEB-DL"), 0);
  ok("audioPtBrScore: dublado/pt-br=2, dual=1, legendado/sem marcacao=0");

  // 1) filme com filtro ligado (padrao): dublado entra, dual depois,
  //    legendado-only fora, sem marcacao fora, .srt fora
  setSettings();
  installFetchMock();
  let streams = await provider.getStreams(111, "movie");
  assert.strictEqual(streams.length, 2, JSON.stringify(streams, null, 2));
  assert.ok(streams[0].title.indexOf("Dublado") >= 0, "dublado primeiro");
  assert.strictEqual(streams[0].quality, "1080p");
  assert.ok(streams[1].title.indexOf("Dual") >= 0, "dual depois do dublado");
  assert.strictEqual(streams[1].quality, "2160p");
  streams.forEach((s) => {
    assert.strictEqual(s.url.indexOf("chave-torbox-falsa"), -1, "URL sem API key");
    assert.ok(s.name && s.title && s.url && s.quality);
  });
  ok("filme: dublado entra, dual depois, legendado/sem marcacao fora");

  // 2) filtro desligado: legendado e sem marcacao tambem entram
  setSettings({ onlyPtBrAudio: false });
  installFetchMock();
  streams = await provider.getStreams(111, "movie");
  assert.strictEqual(streams.length, 4, JSON.stringify(streams, null, 2));
  assert.ok(streams.some((s) => s.title.indexOf("Legendado") >= 0));
  assert.ok(streams.some((s) => s.quality === "720p"));
  assert.ok(streams[0].title.indexOf("Dublado") >= 0, "PT-BR explicito continua primeiro");
  ok("filtro desligado: legendado e sem marcacao entram");

  // 3) episodio S01E02 (inclui variante 1x02), S01E01 fora
  setSettings();
  installFetchMock();
  streams = await provider.getStreams(222, "tv", 1, 2);
  assert.strictEqual(streams.length, 2, JSON.stringify(streams, null, 2));
  assert.ok(streams.every((s) => s.title.indexOf("E01") === -1));
  assert.ok(streams[0].title.indexOf("S01E02") >= 0);
  ok("serie: S01E02 encontrado (e variante 1x02), outro episodio fora");

  // 4) titulo diferente nao casa
  setSettings();
  installFetchMock();
  streams = await provider.getStreams(999, "movie");
  assert.deepStrictEqual(streams, []);
  ok("titulo diferente nao casa -> []");

  // 5) sem settings -> [] e sem chamar fetch
  globalThis.SCRAPER_SETTINGS = {};
  const calls = installFetchMock();
  streams = await provider.getStreams(111, "movie");
  assert.deepStrictEqual(streams, []);
  assert.strictEqual(calls.length, 0);
  ok("sem settings -> [] sem rede");

  // 6) erro da API -> []
  setSettings();
  installFetchMock({ failAll: true });
  streams = await provider.getStreams(111, "movie");
  assert.deepStrictEqual(streams, []);
  ok("erro da API -> []");

  console.log("\n" + passed + " testes passaram.");
}

main().catch((err) => {
  console.error("FALHOU:", err && err.stack ? err.stack : err);
  process.exit(1);
});

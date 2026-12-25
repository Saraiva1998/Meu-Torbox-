'use strict';

// Testes offline: fetch mockado, dados inventados, nenhuma chave real.
const assert = require('assert');
const {
  createHandler, encodeConfig, decodeConfig, _internals
} = require('../lib/addon');

const CONFIG = encodeConfig({
  torboxKey: 'chave-torbox-inventada',
  tmdbKey: 'chave-tmdb-inventada',
  onlyPtBrAudio: true
});
const CONFIG_OFF = encodeConfig({
  torboxKey: 'chave-torbox-inventada',
  tmdbKey: 'chave-tmdb-inventada',
  onlyPtBrAudio: false
});

function jsonResponse(body, ok) {
  return {
    ok: ok !== false,
    status: ok === false ? 500 : 200,
    json: async () => body
  };
}

const TORRENTS = [
  {
    id: 1,
    name: 'Filme Exemplo 2024 1080p Dublado',
    files: [{ id: 11, name: 'Filme.Exemplo.2024.1080p.Dublado.mkv', size: 2000000000 }]
  },
  {
    id: 2,
    name: 'Filme Exemplo 2024 2160p Dual Audio',
    files: [{ id: 21, name: 'Filme.Exemplo.2024.2160p.Dual.mkv', size: 8000000000 }]
  },
  {
    id: 3,
    name: 'Filme Exemplo 2024 1080p Legendado',
    files: [{ id: 31, name: 'Filme.Exemplo.2024.1080p.Legendado.mkv', size: 2000000000 }]
  },
  {
    id: 4,
    name: 'Filme Exemplo 2024 720p',
    files: [{ id: 41, name: 'Filme.Exemplo.2024.720p.mkv', size: 900000000 }]
  },
  {
    id: 5,
    name: 'Outra Coisa 2024 1080p Dublado',
    files: [{ id: 51, name: 'Outra.Coisa.2024.1080p.Dublado.mkv', size: 1000000000 }]
  },
  {
    id: 6,
    name: 'Serie Exemplo S01 1080p Dublado',
    files: [
      { id: 61, name: 'Serie.Exemplo.S01E02.1080p.Dublado.mkv', size: 700000000 },
      { id: 62, name: 'Serie.Exemplo.S01E03.1080p.Dublado.mkv', size: 700000000 }
    ]
  },
  {
    id: 8,
    name: 'Filme Exemplo 720p Dublado',
    files: [{ id: 81, name: 'Filme.Exemplo.720p.Dublado.mkv', size: 800000000 }]
  },
  {
    id: 9,
    name: 'Titulo Traduzido 2024 1080p Dublado',
    files: [{ id: 91, name: 'Titulo.Traduzido.2024.1080p.Dublado.mkv', size: 1500000000 }]
  },
  {
    id: 10,
    name: 'Filme Exemplo 1999 1080p Dublado',
    files: [{ id: 101, name: 'Filme.Exemplo.1999.1080p.Dublado.mkv', size: 2000000000 }]
  },
  {
    id: 11,
    name: 'Serie Exemplo Dublado',
    files: [
      { id: 111, name: 'Serie Exemplo - 12 [1080p] Dublado.mkv', size: 700000000 },
      { id: 112, name: 'Serie.Exemplo.Ep.13.Dublado.mkv', size: 700000000 }
    ]
  },
  {
    id: 7,
    name: 'Filme Exemplo 2024 poster',
    files: [{ id: 71, name: 'Filme.Exemplo.2024.Dublado.jpg', size: 1000 }]
  }
];

function makeFetch(options) {
  const opts = options || {};
  return async function fetchMock(url) {
    const u = String(url);
    if (u.indexOf('/alternative_titles') >= 0) {
      return jsonResponse({ results: [{ title: 'Titulo Alternativo' }] });
    }
    if (u.indexOf('/translations') >= 0) {
      return jsonResponse({
        translations: [{ data: { title: 'Titulo Traduzido' } }]
      });
    }
    if (u.indexOf('/configuration') >= 0) {
      if (opts.tmdbError) return jsonResponse({}, false);
      return jsonResponse({ images: {} });
    }
    if (u.indexOf('api.themoviedb.org/3/find/') >= 0) {
      if (opts.tmdbError) return jsonResponse({}, false);
      if (u.indexOf('tt1111111') >= 0) {
        const english = u.indexOf('language=en-US') >= 0;
        return jsonResponse({
          movie_results: [{
            id: 4242,
            title: english ? 'Example Movie' : 'Filme Exemplo',
            original_title: 'Example Movie',
            release_date: '2024-05-01'
          }],
          tv_results: []
        });
      }
      return jsonResponse({
        movie_results: [],
        tv_results: [{
          id: 777,
          name: 'Serie Exemplo', original_name: 'Example Series',
          first_air_date: '2023-01-01'
        }]
      });
    }
    const extras = [
      { id: 201, download_type: 'webdl', name: 'Filme Exemplo 2024 Web Dublado',
        files: [{ id: 211, name: 'Filme.Exemplo.2024.720p.Web.Dublado.mkv',
                  size: 1000000000 }] },
      { id: 202, download_type: 'usenet', name: 'Filme Exemplo 2024 Usenet Dublado',
        files: [{ id: 212, name: 'Filme.Exemplo.2024.480p.Usenet.Dublado.mkv',
                  size: 600000000 }] }
    ];
    if (u.indexOf('/downloads/mylist') >= 0) {
      if (opts.torboxError || opts.combinedError) return jsonResponse({}, false);
      const tagged = TORRENTS.map((t) =>
        Object.assign({}, t, { download_type: 'torrent' }));
      let data = opts.allTypes ? tagged.concat(extras) : tagged;
      if (opts.legendadoOnly) {
        data = [{
          id: 401, download_type: 'torrent',
          name: 'Filme Exemplo 2024 1080p Legendado',
          files: [{ id: 411, name: 'Filme.Exemplo.2024.1080p.Legendado.mkv',
                    size: 2000000000 }]
        }, {
          id: 402, download_type: 'webdl',
          name: 'Filme Exemplo 2024 720p',
          files: [{ id: 412, name: 'Filme.Exemplo.2024.720p.mkv',
                    size: 900000000 }]
        }];
      }
      if (opts.fancyExtra) {
        data = data.concat([{
          id: 501, download_type: 'torrent',
          name: 'Filme Exemplo 2024 2160p WEB-DL HDR10 10bit IMAX Atmos DD+ Dublado',
          files: [{ id: 511,
            name: 'Filme.Exemplo.2024.2160p.WEB-DL.HDR10.10bit.IMAX.Atmos.DD+.Dublado.mkv',
            size: 92800000000 }]
        }, {
          id: 502, download_type: 'usenet',
          name: 'Filme Exemplo 2024 2160p BLURAY REMUX DV HDR10 TrueHD Atmos 7.1 Dual',
          files: [{ id: 512,
            name: 'Filme.Exemplo.2024.2160p.BLURAY.REMUX.DV.HDR10.TrueHD.Atmos.7.1.Dual.mkv',
            size: 86000000000 }]
        }]);
      }
      if (opts.duplicateExtra) {
        const dup = {
          name: 'Filme Exemplo 2024 1080p Dublado',
          files: [{ id: 611, name: 'Filme.Exemplo.2024.1080p.Dublado.mkv',
                    size: 2000000000 }]
        };
        data = data.concat([
          Object.assign({ id: 601, download_type: 'webdl' }, dup),
          Object.assign({ id: 602, download_type: 'usenet' }, dup)
        ]);
      }
      if (opts.camExtra) {
        data = data.concat([{
          id: 301, download_type: 'torrent',
          name: 'Filme Exemplo 2024 1080p CAMRip Dublado',
          files: [{ id: 311,
                    name: 'Filme.Exemplo.2024.1080p.CAMRip.Dublado.mkv',
                    size: 3000000000 }]
        }]);
      }
      return jsonResponse({ success: true, data });
    }
    if (u.indexOf('/torrents/mylist') >= 0) {
      if (opts.torboxError) return jsonResponse({}, false);
      return jsonResponse({ success: true, data: TORRENTS });
    }
    if (u.indexOf('/webdl/mylist') >= 0) {
      if (opts.torboxError) return jsonResponse({}, false);
      return jsonResponse({ success: true, data: [extras[0]] });
    }
    if (u.indexOf('/usenet/mylist') >= 0) {
      if (opts.torboxError) return jsonResponse({}, false);
      return jsonResponse({ success: true, data: [extras[1]] });
    }
    if (u.indexOf('/requestdl') >= 0) {
      if (opts.requestUrls) opts.requestUrls.push(u);
      const fileId = (u.match(/file_id=(\d+)/) || [])[1];
      return jsonResponse({
        success: true,
        data: 'https://cdn.exemplo.invalid/arquivo-' + fileId + '.mkv'
      });
    }
    return jsonResponse({}, false);
  };
}

async function call(handler, path, method, body) {
  const req = { url: path, method: method || 'GET', headers: {}, body: body };
  const res = {
    status: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body || '';
    }
  };
  await handler(req, res);
  return res;
}

async function main() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log('ok - ' + name);
  }

  const handler = createHandler({ fetchImpl: makeFetch() });

  await test('manifest base: stream movie/series, configurable, CORS', async () => {
    const res = await call(handler, '/manifest.json');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['Access-Control-Allow-Origin'], '*');
    assert.strictEqual(res.headers['Cache-Control'], 'no-store');
    const manifest = JSON.parse(res.body);
    assert.deepStrictEqual(manifest.types, ['movie', 'series']);
    assert.deepStrictEqual(manifest.idPrefixes, ['tt']);
    assert.deepStrictEqual(manifest.catalogs, []);
    assert.strictEqual(manifest.resources[0].name, 'stream');
    assert.strictEqual(manifest.behaviorHints.configurable, true);
    assert.strictEqual(manifest.behaviorHints.configurationRequired, true);
    assert.strictEqual(manifest.logo, 'https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp');
  });

  await test('manifest configurado: configurationRequired false', async () => {
    const res = await call(handler, '/' + CONFIG + '/manifest.json');
    const manifest = JSON.parse(res.body);
    assert.strictEqual(manifest.behaviorHints.configurationRequired, false);
  });

  await test('configure: chips, fallback, link em tempo real, aviso', async () => {
    const res = await call(handler, '/configure');
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.indexOf('type="password"') >= 0);
    assert.ok(res.body.indexOf('torboxKey') >= 0);
    assert.ok(res.body.indexOf('tmdbKey') >= 0);
    assert.ok(res.body.indexOf('Personalize sua experiência') >= 0);
    assert.ok(res.body.indexOf('Qualidade de vídeo') >= 0);
    assert.ok(res.body.indexOf('Idioma e áudio') >= 0);
    assert.ok(res.body.indexOf('Fallback automático') >= 0);
    assert.ok(res.body.indexOf('Tudo pronto para começar.') >= 0);
    assert.ok(res.body.indexOf('Link personalizado') >= 0);
    assert.ok(res.body.indexOf('Atualizado em tempo real') >= 0);
    assert.ok(res.body.indexOf('#ff7a1a') >= 0);
    assert.ok(res.body.indexOf('#0b0f14') >= 0);
    assert.ok(/id="audioDubbed"[^>]*aria-pressed="true"/.test(res.body));
    assert.ok(/id="audioSubtitled"[^>]*aria-pressed="false"/.test(res.body));
    assert.ok(/id="includeCam"[^>]*aria-pressed="false"/.test(res.body));
    assert.ok(res.body.indexOf('Não compartilhe') >= 0);
    assert.ok(res.body.indexOf('Copiar link manualmente') >= 0);
    assert.ok(res.body.indexOf('Testar TorBox') >= 0);
    assert.ok(res.body.indexOf('Testar TMDB') >= 0);
    assert.ok(res.body.indexOf('https://cdn.xperience-app.com/avatars/nuvio/doug-pixar-profile-avatar.webp') >= 0);
    assert.ok(res.body.indexOf('Addon não oficial') >= 0);
    assert.ok(res.body.indexOf('linear-gradient(90deg,#ff8a00') >= 0);
  });

  await test('rewrite Vercel: __path preserva manifest/configure/configurado', async () => {
    const base = await call(handler, '/api/index.js?__path=manifest.json');
    assert.strictEqual(base.status, 200);
    assert.strictEqual(JSON.parse(base.body).name, 'TorBox Library');
    const conf = await call(handler, '/api/index.js?__path=configure');
    assert.strictEqual(conf.status, 200);
    assert.ok(conf.body.indexOf('torboxKey') >= 0);
    const configured = await call(handler,
      '/api/index.js?__path=' + CONFIG + '/manifest.json');
    assert.strictEqual(configured.status, 200);
    assert.strictEqual(
      JSON.parse(configured.body).behaviorHints.configurationRequired, false);
    const stream = await call(handler,
      '/api/index.js?__path=' + CONFIG + '/stream/movie/tt1111111.json');
    assert.strictEqual(stream.status, 200);
    assert.ok(JSON.parse(stream.body).streams.length > 0);
  });

  await test('config encode/decode ida e volta, padrao PT-BR ligado', async () => {
    const decoded = decodeConfig(CONFIG);
    assert.strictEqual(decoded.torboxKey, 'chave-torbox-inventada');
    assert.strictEqual(decoded.onlyPtBrAudio, true);
    assert.strictEqual(decodeConfig(CONFIG_OFF).onlyPtBrAudio, false);
    assert.strictEqual(decodeConfig('lixo!!!'), null);
    assert.strictEqual(decodeConfig(''), null);
  });

  await test('audioPtBrScore: dublado/pt-br=2, dual=1, legendado/sem=0', async () => {
    assert.strictEqual(_internals.audioPtBrScore('Filme Dublado 1080p'), 2);
    assert.strictEqual(_internals.audioPtBrScore('Filme PT-BR'), 2);
    assert.strictEqual(_internals.audioPtBrScore('Filme Dual Audio'), 1);
    assert.strictEqual(_internals.audioPtBrScore('Filme Legendado'), 0);
    assert.strictEqual(_internals.audioPtBrScore('Filme 1080p'), 0);
    // marcacao de audio no torrent pai tambem conta
    const viaPai = _internals.evaluateCandidate(
      { torrentId: 1, fileId: 1, torrentName: 'Filme Exemplo 2024 Dublado',
        fileName: 'Filme.Exemplo.2024.1080p.mkv', size: 1 },
      { titles: ['Filme Exemplo'], year: '2024' }, 'movie', null, null, true);
    assert.strictEqual(viaPai.included, true);
  });

  await test('filme: melhor qualidade primeiro, legendado/sem fora', async () => {
    const res = await call(
      handler, '/' + CONFIG + '/stream/movie/tt1111111.json');
    assert.strictEqual(res.status, 200);
    const streams = JSON.parse(res.body).streams;
    // 2160p dual, 1080p dublado, 1080p titulo traduzido, 720p dublado
    assert.strictEqual(streams.length, 4);
    assert.ok(streams[0].behaviorHints.filename.indexOf('2160p.Dual') >= 0);
    assert.ok(streams[1].behaviorHints.filename.indexOf('2024.1080p.Dublado') >= 0);
    assert.ok(streams[3].behaviorHints.filename.indexOf('720p.Dublado') >= 0);
    const ranks = streams.map((st) =>
      st.name.indexOf('4K') >= 0 ? 2160
        : parseInt((st.name.match(/(\d+)p/) || [])[1], 10));
    assert.deepStrictEqual(ranks, ranks.slice().sort((a, b) => b - a));
    assert.ok(!streams.some((st) =>
      st.behaviorHints.filename.indexOf('1999') >= 0));
    assert.ok(streams[0].url.indexOf('cdn.exemplo.invalid') >= 0);
    assert.ok(streams[0].url.indexOf('chave-torbox') < 0);
    assert.strictEqual(streams[0].behaviorHints.videoSize, 8000000000);
  });

  await test('filtro desligado: legendado e sem marcacao entram', async () => {
    const res = await call(
      handler, '/' + CONFIG_OFF + '/stream/movie/tt1111111.json');
    const streams = JSON.parse(res.body).streams;
    assert.strictEqual(streams.length, 6);
  });

  await test('filme sem ano no arquivo casa; titulo traduzido casa', async () => {
    const res = await call(
      handler, '/' + CONFIG + '/stream/movie/tt1111111.json');
    const names = JSON.parse(res.body).streams
      .map((st) => st.behaviorHints.filename);
    assert.ok(names.indexOf('Filme.Exemplo.720p.Dublado.mkv') >= 0);
    assert.ok(names.indexOf('Titulo.Traduzido.2024.1080p.Dublado.mkv') >= 0);
    // 1080p ranqueia antes do 720p
    assert.ok(names.indexOf('Filme.Exemplo.2024.1080p.Dublado.mkv') <
      names.indexOf('Filme.Exemplo.720p.Dublado.mkv'));
  });

  await test('serie: S01E02 encontrado, outro episodio fora (id encoded)', async () => {
    const videoId = encodeURIComponent('tt2222222:1:2');
    const res = await call(
      handler, '/' + CONFIG + '/stream/series/' + videoId + '.json');
    const streams = JSON.parse(res.body).streams;
    assert.strictEqual(streams.length, 1);
    assert.ok(streams[0].behaviorHints.filename.indexOf('S01E02') >= 0);
  });

  await test('sem config valida: streams vazios, sem 500', async () => {
    const semConfig = await call(handler, '/stream/movie/tt1111111.json');
    assert.deepStrictEqual(JSON.parse(semConfig.body), { streams: [] });
    const invalida = await call(
      handler, '/config-invalida/stream/movie/tt1111111.json');
    assert.strictEqual(invalida.status, 200);
    assert.deepStrictEqual(JSON.parse(invalida.body), { streams: [] });
  });

  await test('erro TorBox retorna vazio', async () => {
    const h = createHandler({ fetchImpl: makeFetch({ torboxError: true }) });
    const res = await call(h, '/' + CONFIG + '/stream/movie/tt1111111.json');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { streams: [] });
  });

  await test('erro TMDB retorna vazio', async () => {
    const h = createHandler({ fetchImpl: makeFetch({ tmdbError: true }) });
    const res = await call(h, '/' + CONFIG + '/stream/movie/tt1111111.json');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { streams: [] });
  });

  await test('anime: episodio absoluto casa ( - 12 e Ep.13)', async () => {
    const ep12 = await call(handler,
      '/' + CONFIG + '/stream/series/' +
      encodeURIComponent('tt2222222:1:12') + '.json');
    const s12 = JSON.parse(ep12.body).streams;
    assert.strictEqual(s12.length, 1);
    assert.ok(s12[0].behaviorHints.filename.indexOf('- 12') >= 0);
    const ep13 = await call(handler,
      '/' + CONFIG + '/stream/series/' +
      encodeURIComponent('tt2222222:1:13') + '.json');
    const s13 = JSON.parse(ep13.body).streams;
    assert.strictEqual(s13.length, 1);
    assert.ok(s13[0].behaviorHints.filename.indexOf('Ep.13') >= 0);
  });

  await test('episodio errado nao casa (explicito nem absoluto)', async () => {
    const res = await call(handler,
      '/' + CONFIG + '/stream/series/' +
      encodeURIComponent('tt2222222:1:3') + '.json');
    const streams = JSON.parse(res.body).streams;
    assert.strictEqual(streams.length, 1);
    assert.ok(streams[0].behaviorHints.filename.indexOf('S01E03') >= 0);
  });

  await test('debug explica exclusao por audio e nao vaza chave', async () => {
    const res = await call(handler,
      '/' + CONFIG + '/debug/stream/movie/tt1111111.json');
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.indexOf('chave-torbox-inventada') < 0);
    assert.ok(res.body.indexOf('cdn.exemplo.invalid') < 0);
    const debug = JSON.parse(res.body);
    assert.strictEqual(debug.ok, true);
    assert.strictEqual(debug.tituloResolvido, 'Filme Exemplo');
    assert.ok(debug.variantesTentadas.indexOf('Example Movie') >= 0);
    assert.ok(debug.variantesTentadas.indexOf('Titulo Traduzido') >= 0);
    assert.ok(debug.totalDownloads >= 10);
    assert.ok(debug.totalPorTipo.torrent >= 10);
    assert.ok(debug.totalVideos >= 10);
    const legendado = debug.candidatosProximos.find((c) =>
      c.arquivo.indexOf('Legendado') >= 0);
    assert.ok(legendado);
    assert.strictEqual(legendado.incluido, false);
    assert.ok(legendado.motivos.join(' ').indexOf('áudio sem marcação PT-BR') >= 0);
    assert.strictEqual(debug.streamsQueSeriamRetornados.length, 4);
  });

  await test('teste de conexao TorBox/TMDB ok, sem devolver chave', async () => {
    const torbox = await call(handler, '/test/torbox', 'POST',
      { torboxKey: 'chave-torbox-inventada' });
    const torboxBody = JSON.parse(torbox.body);
    assert.strictEqual(torboxBody.ok, true);
    assert.ok(torboxBody.torrents >= 10);
    assert.ok(torboxBody.videoFiles >= 10);
    assert.ok(torbox.body.indexOf('chave-torbox-inventada') < 0);
    const tmdb = await call(handler, '/test/tmdb', 'POST',
      { tmdbKey: 'chave-tmdb-inventada' });
    assert.strictEqual(JSON.parse(tmdb.body).ok, true);
    assert.ok(tmdb.body.indexOf('chave-tmdb-inventada') < 0);
  });

  await test('teste de conexao com erro retorna ok=false', async () => {
    const h = createHandler({
      fetchImpl: makeFetch({ torboxError: true, tmdbError: true })
    });
    const torbox = await call(h, '/test/torbox', 'POST',
      { torboxKey: 'chave-torbox-inventada' });
    assert.strictEqual(JSON.parse(torbox.body).ok, false);
    const tmdb = await call(h, '/test/tmdb', 'POST',
      { tmdbKey: 'chave-tmdb-inventada' });
    assert.strictEqual(JSON.parse(tmdb.body).ok, false);
  });

  await test('todos os arquivos: torrent, web download e usenet', async () => {
    const requestUrls = [];
    const h = createHandler({
      fetchImpl: makeFetch({ allTypes: true, requestUrls })
    });
    const res = await call(h, '/' + CONFIG + '/stream/movie/tt1111111.json');
    const streams = JSON.parse(res.body).streams;
    assert.strictEqual(streams.length, 6);
    assert.ok(streams.some((st) => st.title.indexOf('Web') >= 0));
    assert.ok(streams.some((st) => st.title.indexOf('Usenet') >= 0));
    assert.ok(requestUrls.some((u) =>
      u.indexOf('/webdl/requestdl') >= 0 && u.indexOf('web_id=201') >= 0));
    assert.ok(requestUrls.some((u) =>
      u.indexOf('/usenet/requestdl') >= 0 && u.indexOf('usenet_id=202') >= 0));
    assert.ok(requestUrls.some((u) =>
      u.indexOf('/torrents/requestdl') >= 0 && u.indexOf('torrent_id=') >= 0));
    const torbox = await call(h, '/test/torbox', 'POST',
      { torboxKey: 'chave-torbox-inventada' });
    const body = JSON.parse(torbox.body);
    assert.strictEqual(body.byType.webdl, 1);
    assert.strictEqual(body.byType.usenet, 1);
    assert.ok(body.byType.torrent >= 10);
  });

  await test('sem lista combinada: fallback por tipo', async () => {
    const h = createHandler({
      fetchImpl: makeFetch({ combinedError: true })
    });
    const res = await call(h, '/' + CONFIG + '/stream/movie/tt1111111.json');
    const streams = JSON.parse(res.body).streams;
    assert.strictEqual(streams.length, 6);
  });

  await test('regressao Duna 3: variante nao latina nao casa so pelo numero', async () => {
    const meta = {
      titles: ['Duna: Parte Três', 'Dune: Part Three', 'Дюна 3', '沙丘3',
               '듄 3', 'Duna 3'],
      year: '2026'
    };
    const errados = [
      'The.Odyssey.2026.1080p.CAMRip.Dublado.V.3.mkv',
      '[Anipakku] Shingeki no Kyojin - Season 3 51.mkv'
    ];
    errados.forEach((fileName) => {
      const c = _internals.evaluateCandidate(
        { downloadType: 'torrent', sourceId: 1, fileId: 1,
          torrentName: 'Pack Dublado', fileName, size: 1000 },
        meta, 'movie', null, null, true);
      assert.strictEqual(c.included, false, fileName);
    });
    const certo = _internals.evaluateCandidate(
      { downloadType: 'torrent', sourceId: 1, fileId: 2,
        torrentName: 'Duna Parte 3 Dublado',
        fileName: 'Duna.Parte.3.2026.1080p.Dublado.mkv', size: 1000 },
      meta, 'movie', null, null, true);
    assert.strictEqual(certo.included, true);
  });

  await test('qualidade da fonte: remux/bluray/web antes de cam na mesma resolucao', async () => {
    assert.ok(_internals.parseQuality('Filme 1080p BluRay').sourceRank >
      _internals.parseQuality('Filme 1080p WEB-DL').sourceRank);
    assert.ok(_internals.parseQuality('Filme 1080p WEB-DL').sourceRank >
      _internals.parseQuality('Filme 1080p CAMRip').sourceRank);
    assert.strictEqual(_internals.parseQuality('Filme 2160p').rank, 2160);
    assert.strictEqual(_internals.parseQuality('Filme 720p').rank, 720);
  });

  const baseConfig = {
    torboxKey: 'chave-torbox-inventada',
    tmdbKey: 'chave-tmdb-inventada'
  };
  function configWith(overrides) {
    return encodeConfig(Object.assign({}, baseConfig, overrides));
  }
  async function streamsFor(config, fetchOptions) {
    const h = createHandler({ fetchImpl: makeFetch(fetchOptions) });
    const res = await call(h, '/' + config + '/stream/movie/tt1111111.json');
    assert.strictEqual(res.status, 200);
    return JSON.parse(res.body).streams;
  }
  function rawConfig(payload) {
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  await test('config nova: roundtrip completo das opcoes', async () => {
    const decoded = decodeConfig(configWith({
      qualities: [1080, 720],
      includeCam: false,
      audioMode: 'both',
      fallback: true,
      sortBy: 'audio',
      sources: { torrent: true, webdl: false, usenet: true },
      maxStreams: 7,
      strictYear: true,
      showSize: false
    }));
    assert.deepStrictEqual(decoded.qualities, [1080, 720]);
    assert.strictEqual(decoded.includeCam, false);
    assert.strictEqual(decoded.excludeCam, true);
    assert.strictEqual(decoded.audioMode, 'both');
    assert.strictEqual(decoded.fallback, true);
    assert.strictEqual(decoded.onlyPtBrAudio, false);
    assert.strictEqual(decoded.sortBy, 'audio');
    assert.strictEqual(decoded.showSize, false);
    assert.deepStrictEqual(decoded.sources,
      { torrent: true, webdl: false, usenet: true });
    assert.strictEqual(decoded.excludeCam, true);
    assert.strictEqual(decoded.maxStreams, 7);
    assert.strictEqual(decoded.strictYear, true);
  });

  await test('config antiga: so chaves e filtro, resto usa padroes', async () => {
    const antiga = rawConfig(Object.assign({}, baseConfig,
      { onlyPtBrAudio: false }));
    const decoded = decodeConfig(antiga);
    assert.strictEqual(decoded.onlyPtBrAudio, false);
    assert.strictEqual(decoded.sortBy, 'quality');
    assert.deepStrictEqual(decoded.qualities, [2160, 1080, 720, 480]);
    assert.strictEqual(decoded.audioMode, 'both');
    assert.strictEqual(decoded.fallback, false);
    assert.deepStrictEqual(decoded.sources,
      { torrent: true, webdl: true, usenet: true });
    assert.strictEqual(decoded.includeCam, true); // CAM permitido como antes
    assert.strictEqual(decoded.excludeCam, false);
    assert.strictEqual(decoded.maxStreams, 20);
    assert.strictEqual(decoded.strictYear, false);
    assert.strictEqual(decoded.showSize, true);
    // e continua funcionando no fluxo de stream
    const streams = await streamsFor(antiga);
    assert.strictEqual(streams.length, 6);
  });

  await test('config invalida: valores fora do permitido viram padrao', async () => {
    const decoded = decodeConfig(rawConfig(Object.assign({}, baseConfig, {
      sortBy: 'lixo',
      minQuality: 999,
      maxQuality: 123,
      sources: { torrent: false, webdl: false, usenet: false },
      maxStreams: 999
    })));
    assert.strictEqual(decoded.sortBy, 'quality');
    assert.deepStrictEqual(decoded.qualities, [2160, 1080]);
    assert.deepStrictEqual(decoded.sources,
      { torrent: true, webdl: true, usenet: true });
    assert.strictEqual(decoded.maxStreams, 30);
    const conflito = decodeConfig(rawConfig(Object.assign({}, baseConfig, {
      minQuality: 2160, maxQuality: 720, maxStreams: 0
    })));
    assert.deepStrictEqual(conflito.qualities, [2160]);
    assert.strictEqual(conflito.maxStreams, 1);
  });

  await test('minQuality 1080: 720p fica fora', async () => {
    const streams = await streamsFor(configWith({ minQuality: 1080 }));
    assert.strictEqual(streams.length, 3);
    assert.ok(streams.every((st) => st.name.indexOf('720p') < 0));
  });

  await test('maxQuality 1080: 2160p fica fora', async () => {
    const streams = await streamsFor(configWith({ maxQuality: 1080 }));
    assert.strictEqual(streams.length, 3);
    assert.ok(streams.every((st) => st.name.indexOf('4K') < 0));
  });

  await test('excludeCam: CAMRip fora so quando ligado', async () => {
    const comCam = await streamsFor(configWith({}), { camExtra: true });
    assert.ok(comCam.some((st) =>
      st.behaviorHints.filename.indexOf('CAMRip') >= 0));
    const semCam = await streamsFor(
      configWith({ excludeCam: true }), { camExtra: true });
    assert.ok(!semCam.some((st) =>
      st.behaviorHints.filename.indexOf('CAMRip') >= 0));
    assert.strictEqual(semCam.length, comCam.length - 1);
  });

  await test('sources so web: torrent e usenet fora', async () => {
    const streams = await streamsFor(
      configWith({ sources: { torrent: false, webdl: true, usenet: false } }),
      { allTypes: true });
    assert.strictEqual(streams.length, 1);
    assert.ok(streams[0].title.indexOf('Web') >= 0);
  });

  await test('strictYear: arquivo sem ano fica fora', async () => {
    const streams = await streamsFor(configWith({ strictYear: true }));
    assert.strictEqual(streams.length, 3);
    assert.ok(!streams.some((st) =>
      st.behaviorHints.filename === 'Filme.Exemplo.720p.Dublado.mkv'));
  });

  await test('sortBy audio: dublado explicito antes do dual 2160p', async () => {
    const streams = await streamsFor(configWith({ sortBy: 'audio' }));
    assert.ok(streams[0].behaviorHints.filename.indexOf('1080p.Dublado') >= 0);
    const dualAt = streams.findIndex((st) =>
      st.behaviorHints.filename.indexOf('Dual') >= 0);
    assert.ok(dualAt > 0);
  });

  await test('sortBy size: maior arquivo primeiro', async () => {
    const streams = await streamsFor(configWith({ sortBy: 'size' }));
    const sizes = streams.map((st) => st.behaviorHints.videoSize);
    assert.deepStrictEqual(sizes, sizes.slice().sort((a, b) => b - a));
    assert.strictEqual(sizes[0], 8000000000);
  });

  await test('maxStreams limita a quantidade de fontes', async () => {
    const streams = await streamsFor(configWith({ maxStreams: 2 }));
    assert.strictEqual(streams.length, 2);
  });

  await test('debug mostra config aplicada sem chaves', async () => {
    const config = configWith({ minQuality: 1080, sortBy: 'size' });
    const res = await call(handler,
      '/' + config + '/debug/stream/movie/tt1111111.json');
    const debug = JSON.parse(res.body);
    assert.deepStrictEqual(debug.configAplicada.qualities, [2160, 1080]);
    assert.strictEqual(debug.configAplicada.sortBy, 'size');
    assert.ok(res.body.indexOf('chave-torbox-inventada') < 0);
    const abaixo = debug.candidatosProximos.find((c) =>
      c.arquivo.indexOf('720p.Dublado') >= 0);
    assert.ok(abaixo);
    assert.strictEqual(abaixo.incluido, false);
    assert.ok(abaixo.motivos.join(' ').indexOf('não selecionada') >= 0);
  });

  await test('configure novo visual: secoes recolhiveis e campos', async () => {
    const res = await call(handler, '/configure');
    const html = res.body;
    ['Conta e chaves', 'Personalize sua experiência', 'Qualidade de vídeo',
     'Idioma e áudio', 'Fallback automático', 'Configurações da biblioteca',
     'Configurações avançadas', 'Tudo pronto para começar.',
     'Mostra alternativas se a sua preferência não estiver disponível.',
     'Instalar no Stremio', 'Copiar link manualmente'].forEach((text) => {
      assert.ok(html.indexOf(text) >= 0, text);
    });
    ['torboxKey', 'tmdbKey', 'includeCam', 'audioDubbed', 'audioSubtitled',
     'fallback', 'sortBy', 'sourceTorrent', 'sourceWebdl', 'sourceUsenet',
     'strictYear', 'showSize', 'maxStreams', 'testTorbox', 'testTmdb',
     'torboxResult', 'tmdbResult', 'installUrl', 'copy', 'installStremio', 'copyManual',
     'importUrl', 'importBtn', 'formError', 'selectedCounter',
     'summaryQualities', 'summaryAudios'].forEach((id) => {
      assert.ok(html.indexOf('id="' + id + '"') >= 0, id);
    });
    assert.ok(html.indexOf('<details') >= 0);
    assert.ok(html.indexOf('data-quality="2160"') >= 0);
    assert.ok(html.indexOf('🇧🇷 Dublado') >= 0);
    assert.ok(html.indexOf('Todos os conteúdos da sua') >= 0);
    assert.ok(html.indexOf('Configurações da biblioteca') >= 0);
    assert.ok(/id="showSize"[^>]*checked/.test(html));
    assert.ok(/id="maxStreams"[^>]*value="20"/.test(html));
    assert.ok(html.indexOf('stremio://') >= 0);
    assert.ok(html.indexOf('https://torbox.app') >= 0);
    assert.ok(html.indexOf('themoviedb.org/settings/api') >= 0);
    assert.ok(html.indexOf('torbox-library-prefs') >= 0);
    assert.ok(html.indexOf('id="resetPrefs"') >= 0);
    assert.ok(html.indexOf('torbox-library-keys') >= 0);
    assert.ok(html.indexOf('id="clearKeys"') >= 0);
    assert.ok(html.indexOf('id="saveConfig"') >= 0);
    const savePrefs = html.slice(html.indexOf('function savePrefs'),
      html.indexOf('function applyPrefs'));
    assert.ok(savePrefs.indexOf('torboxKey') < 0);
    assert.ok(savePrefs.indexOf('tmdbKey') < 0);
    assert.ok(html.indexOf('alert(') < 0);
  });

  await test('qualities: so chips selecionados; Auto entra sempre', async () => {
    const streams = await streamsFor(configWith({ qualities: [720] }));
    assert.strictEqual(streams.length, 1);
    assert.ok(streams[0].behaviorHints.filename.indexOf('720p') >= 0);
    const auto = _internals.evaluateCandidate(
      { downloadType: 'torrent', sourceId: 1, fileId: 1,
        torrentName: 'Filme Exemplo Dublado',
        fileName: 'Filme.Exemplo.Dublado.mkv', size: 1 },
      { titles: ['Filme Exemplo'], year: '2024' },
      'movie', null, null, { qualities: [720] });
    assert.strictEqual(auto.included, true);
  });

  await test('includeCam false: CAM fora; config antiga mantem CAM', async () => {
    const semCam = await streamsFor(
      configWith({ includeCam: false }), { camExtra: true });
    assert.ok(!semCam.some((st) =>
      st.behaviorHints.filename.indexOf('CAMRip') >= 0));
    const antiga = rawConfig(Object.assign({}, baseConfig,
      { onlyPtBrAudio: true }));
    const comCam = await streamsFor(antiga, { camExtra: true });
    assert.ok(comCam.some((st) =>
      st.behaviorHints.filename.indexOf('CAMRip') >= 0));
  });

  await test('audioMode/fallback: sem PT-BR, fallback decide', async () => {
    const semFallback = await streamsFor(
      configWith({ audioMode: 'dubbed', fallback: false }),
      { legendadoOnly: true });
    assert.strictEqual(semFallback.length, 0);
    const comFallback = await streamsFor(
      configWith({ audioMode: 'dubbed', fallback: true }),
      { legendadoOnly: true });
    assert.strictEqual(comFallback.length, 2);
    // com PT-BR disponivel, fallback nao mistura legendado
    const preferido = await streamsFor(
      configWith({ audioMode: 'dubbed', fallback: true }));
    assert.strictEqual(preferido.length, 4);
    const ambos = await streamsFor(
      configWith({ audioMode: 'both' }), { legendadoOnly: true });
    assert.strictEqual(ambos.length, 2);
    const soLegendado = await streamsFor(
      configWith({ audioMode: 'subtitled' }), { legendadoOnly: true });
    assert.strictEqual(soLegendado.length, 2);
  });

  await test('showSize false: titulo e metadados sem tamanho', async () => {
    const streams = await streamsFor(configWith({ showSize: false }));
    assert.ok(streams.length > 0);
    assert.ok(streams.every((st) => st.title.indexOf('📦') < 0));
    assert.ok(streams.every((st) =>
      st.behaviorHints.videoSize === undefined));
    const comTamanho = await streamsFor(configWith({}));
    assert.ok(comTamanho[0].title.indexOf('📦') >= 0);
  });

  await test('formato do cartao: 4K WEB-DL HDR10 IMAX Atmos DD+ dublado', async () => {
    const streams = await streamsFor(configWith({}), { fancyExtra: true });
    const web = streams.find((st) =>
      st.behaviorHints.filename.indexOf('WEB-DL') >= 0);
    assert.strictEqual(web.name, '🌸 4K');
    const lines = web.title.split('\n');
    assert.strictEqual(lines[0], 'WEB-DL • Torrent');
    assert.strictEqual(lines[1], '☀️ HDR10 • 10bit • IMAX 🔊 Atmos • DD+');
    assert.ok(lines[2].indexOf('📦 ') === 0);
    assert.strictEqual(lines[3], '🗣️ 🇧🇷 Dublado');
    assert.strictEqual(web.description, web.title);
  });

  await test('formato do cartao: BLURAY REMUX DV TrueHD Atmos dual', async () => {
    const streams = await streamsFor(configWith({}), { fancyExtra: true });
    const remux = streams.find((st) =>
      st.behaviorHints.filename.indexOf('REMUX') >= 0);
    assert.strictEqual(remux.name, '🌸 4K');
    const lines = remux.title.split('\n');
    assert.strictEqual(lines[0], 'BLURAY REMUX • Usenet');
    assert.strictEqual(lines[1],
      '☀️ Dolby Vision • HDR10 🔊 Atmos • TrueHD • 7.1');
    assert.strictEqual(lines[3], '🗣️ 🇧🇷 Dublado 💬 Legendado');
  });

  await test('formato simples 1080p dublado, sem inventar detalhes', async () => {
    const streams = await streamsFor(configWith({}));
    const simples = streams.find((st) =>
      st.behaviorHints.filename ===
        'Filme.Exemplo.2024.1080p.Dublado.mkv');
    assert.strictEqual(simples.name, '🌸 1080p');
    assert.ok(simples.title.indexOf('☀️') < 0);
    assert.ok(simples.title.indexOf('🔊') < 0);
    assert.ok(simples.title.indexOf('🗣️ 🇧🇷 Dublado') >= 0);
    const details = _internals.parseStreamDetails(
      'Filme.2160p.WEB-DL.HDR10+.DDP5.1.mkv');
    assert.deepStrictEqual(details.video, ['HDR10+']);
    assert.deepStrictEqual(details.audio, ['DD+', '5.1']);
  });

  await test('dedupe: mesmo arquivo de tipos diferentes aparece uma vez', async () => {
    const streams = await streamsFor(
      configWith({}), { allTypes: true, duplicateExtra: true });
    const iguais = streams.filter((st) =>
      st.behaviorHints.filename ===
        'Filme.Exemplo.2024.1080p.Dublado.mkv');
    assert.strictEqual(iguais.length, 1);
  });

  await test('MULTi conta como multi-audio; sem marcacao so com opcao', async () => {
    assert.strictEqual(_internals.audioPtBrScore(
      'The.Vampire.Diaries.S06E21.I.ll.Wed.You.in.the.Golden.Summertime.MULTi.1080p.NF.WEB.DDP.x264-BTT.mkv'), 1);
    assert.strictEqual(_internals.audioPtBrScore(
      'The.Vampire.Diaries.S06E21.1080p.AMZN.WEB-DL.DDP5.1.h264-Artgenone.mkv'), 0);
    const meta = { titles: ['The Vampire Diaries'], year: 2009 };
    const multi = _internals.evaluateCandidate(
      { downloadType: 'torrent', sourceId: 1, fileId: 1, size: 1,
        torrentName: 'The Vampire Diaries',
        fileName: 'The.Vampire.Diaries.S06E21.MULTi.1080p.NF.WEB.DDP.x264-BTT.mkv' },
      meta, 'series', 6, 21, { audioMode: 'dubbed' });
    assert.strictEqual(multi.included, true);
    const unmarked = { downloadType: 'torrent', sourceId: 2, fileId: 2, size: 1,
      torrentName: 'The Vampire Diaries',
      fileName: 'The.Vampire.Diaries.S06E21.1080p.AMZN.WEB-DL.DDP5.1.h264-Artgenone.mkv' };
    assert.strictEqual(_internals.evaluateCandidate(
      unmarked, meta, 'series', 6, 21, { audioMode: 'dubbed' }).included, false);
    assert.strictEqual(_internals.evaluateCandidate(
      unmarked, meta, 'series', 6, 21,
      { audioMode: 'dubbed', includeUnmarkedAudio: true }).included, true);
  });

  await test('sem PT-BR, multi-audio vem antes mesmo com qualidade menor', async () => {
    const multi720 = { audioTier: 1, audioScore: 1, qualityRank: 720,
      sourceRank: 3, size: 100, yearScore: 1, titleScore: 3 };
    const semMarcacao4k = { audioTier: 0, audioScore: 0, qualityRank: 2160,
      sourceRank: 5, size: 900, yearScore: 1, titleScore: 3 };
    const dual480 = { audioTier: 2, audioScore: 1, qualityRank: 480,
      sourceRank: 2, size: 50, yearScore: 1, titleScore: 3 };
    const sorted = [semMarcacao4k, multi720, dual480]
      .sort(function (a, b) { return _internals.sortMatches(a, b, 'quality'); });
    assert.strictEqual(sorted[0], dual480);
    assert.strictEqual(sorted[1], multi720);
    assert.strictEqual(sorted[2], semMarcacao4k);
    assert.strictEqual(_internals.audioTier('Filme.MULTi.1080p.mkv'), 1);
    assert.strictEqual(_internals.audioTier('Filme.Dual.1080p.mkv'), 2);
    assert.strictEqual(_internals.audioTier('Filme.Dublado.1080p.mkv'), 3);
  });

  await test('multi-audio: WEB-DL tem prioridade dentro do grupo', async () => {
    const multiWebDl720 = { audioTier: 1, audioScore: 1, isWebDl: true,
      qualityRank: 720, sourceRank: 3, size: 100, yearScore: 1, titleScore: 3 };
    const multiBluray4k = { audioTier: 1, audioScore: 1, isWebDl: false,
      qualityRank: 2160, sourceRank: 4, size: 900, yearScore: 1, titleScore: 3 };
    const sorted = [multiBluray4k, multiWebDl720]
      .sort(function (a, b) { return _internals.sortMatches(a, b, 'quality'); });
    assert.strictEqual(sorted[0], multiWebDl720);
    assert.strictEqual(sorted[1], multiBluray4k);
  });

  await test('cache: segunda busca reaproveita TMDB e lista TorBox', async () => {
    let listCalls = 0;
    let findCalls = 0;
    const base = makeFetch();
    const counting = async function (url, init) {
      const u = String(url);
      if (u.indexOf('/downloads/mylist') >= 0) listCalls++;
      if (u.indexOf('api.themoviedb.org/3/find/') >= 0) findCalls++;
      return base(url, init);
    };
    const h = createHandler({ fetchImpl: counting });
    const path = '/' + CONFIG + '/stream/movie/tt1111111.json';
    const first = await call(h, path);
    const second = await call(h, path);
    assert.strictEqual(JSON.parse(first.body).streams.length,
      JSON.parse(second.body).streams.length);
    assert.strictEqual(listCalls, 1);
    assert.strictEqual(findCalls, 2); // pt-BR + en-US, so na primeira vez
  });

  await test('script da pagina configure e valido (regressao regex)', async () => {
    const res = await call(handler, '/configure');
    const script = res.body.match(/<script>([\s\S]*)<\/script>/)[1];
    // Nao executa, so garante que o JS renderizado nao tem erro de sintaxe
    // (regex invalida quebrava todos os botoes, inclusive os testes).
    new Function(script);
    assert.ok(res.body.indexOf('id="torboxResult"') >= 0);
    assert.ok(res.body.indexOf('id="tmdbResult"') >= 0);
  });

  await test('OPTIONS responde CORS', async () => {
    const res = await call(handler, '/manifest.json', 'OPTIONS');
    assert.strictEqual(res.status, 204);
    assert.strictEqual(res.headers['Access-Control-Allow-Origin'], '*');
  });

  console.log(passed + ' testes passaram.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

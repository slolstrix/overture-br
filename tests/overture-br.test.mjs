import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchesNiche, groupMatches, range, release,
  fetchCities, fetchMunicipalityGeometry, fetchManifest,
  inGeometry, insideRing, NICHE_CATEGORIES,
} from '../src/index.js';
import manifest from '../data/overture-files.json' with {type: 'json'};

test('manifesto Overture incluído é válido e fixado numa edição real do catálogo STAC', () => {
  assert.match(release, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  assert.equal(manifest.release, release);
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
  for (const file of manifest.files) {
    assert.match(file.url, /^https:\/\/overturemaps-us-west-2\.s3\.us-west-2\.amazonaws\.com\/release\/\d{4}-\d{2}-\d{2}\.\d+\/theme=places\/type=place\/part-\d+-.+\.zstd\.parquet$/);
    assert.ok(Number.isSafeInteger(file.size) && file.size > 0);
    assert.equal(file.bbox.length, 4);
    assert.ok(file.bbox.every(Number.isFinite));
    assert.ok(file.bbox[0] < file.bbox[2] && file.bbox[1] < file.bbox[3]);
  }
});

test('categorias distinguem estética automotiva, salões e barbearias', () => {
  const row = (primary) => ({taxonomy: {primary, hierarchy: []}});
  assert.equal(matchesNiche(row('auto_detailing'), 'automotiva'), true);
  assert.equal(matchesNiche(row('car_wash'), 'automotiva'), true);
  assert.equal(matchesNiche(row('beauty_salon'), 'automotiva'), false);
  assert.equal(matchesNiche(row('hair_salon'), 'beleza'), true);
  assert.equal(matchesNiche(row('hair_salon'), 'barbearia'), false);
  assert.equal(matchesNiche(row('barber'), 'barbearia'), true);
  assert.equal(matchesNiche({taxonomy: {primary: 'italian_restaurant', hierarchy: ['food_and_drink', 'restaurant']}}, 'restaurante'), true);
  assert.ok(Object.keys(NICHE_CATEGORIES).length >= 20);
});

test('estatísticas espaciais excluem grupos de outras regiões sem excluir bordas', () => {
  const group = (a, b, c, d) => ({columns: [['xmin', a, b], ['xmax', a, b], ['ymin', c, d], ['ymax', c, d]].map(([key, min, max]) => ({meta_data: {path_in_schema: ['bbox', key], statistics: {min_value: min, max_value: max}}}))});
  const city = [-47.25, -23.07, -46.85, -22.72];
  assert.equal(groupMatches(group(-60, -59, -30, -29), city), false);
  assert.equal(groupMatches(group(-47.3, -47, -23, -22.9), city), true);
  assert.equal(groupMatches(group(-47.25, -47.25, -23.07, -23.07), city), true);
  assert.equal(groupMatches({columns: []}, city), true);
});

test('leitura usa Range e rejeita arquivo inteiro, trechos incompletos e tamanhos excessivos', async () => {
  const old = globalThis.fetch;
  let calls = 0;
  const file = {url: 'https://example.test/source.parquet', size: 100000000};
  try {
    globalThis.fetch = async (url, options) => { calls++; assert.equal(options.headers.Range, 'bytes=10-13'); return new Response(new Uint8Array([1, 2, 3, 4]), {status: 206}); };
    assert.equal((await range(file, 10, 14)).byteLength, 4);
    await assert.rejects(range(file, 0, 30000000), /limite/);
    assert.equal(calls, 1);
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4]), {status: 200});
    await assert.rejects(range(file, 10, 14), /região/);
    globalThis.fetch = async () => new Response(new Uint8Array([1]), {status: 206});
    await assert.rejects(range(file, 10, 14), /incompleto/);
  } finally {
    globalThis.fetch = old;
  }
});

test('ponto em polígono respeita borda e buracos', () => {
  const square = {type: 'Polygon', coordinates: [[[-47, -23], [-46, -23], [-46, -22], [-47, -22], [-47, -23]]]};
  assert.equal(inGeometry([-46.5, -22.5], square), true);
  assert.equal(inGeometry([-45, -22.5], square), false);
  const withHole = {
    type: 'Polygon',
    coordinates: [
      [[-47, -23], [-46, -23], [-46, -22], [-47, -22], [-47, -23]],
      [[-46.7, -22.7], [-46.3, -22.7], [-46.3, -22.3], [-46.7, -22.3], [-46.7, -22.7]],
    ],
  };
  assert.equal(inGeometry([-46.5, -22.5], withHole), false);
  assert.equal(inGeometry([-46.9, -22.5], withHole), true);
  assert.equal(insideRing([-46.5, -22.5], square.coordinates[0]), true);
  assert.equal(inGeometry([-46.5, -22.5], {type: 'MultiPolygon', coordinates: [square.coordinates]}), true);
  assert.equal(inGeometry([-46.5, -22.5], {type: 'Point', coordinates: [-46.5, -22.5]}), false);
});

test('fetchCities mapeia o formato do IBGE e rejeita catálogo incompleto', async () => {
  const ok = async () => Response.json([
    {id: 3509502, nome: 'Campinas', microrregiao: {mesorregiao: {UF: {sigla: 'SP'}}}},
    {id: 3550308, nome: 'São Paulo', microrregiao: {mesorregiao: {UF: {sigla: 'SP'}}}},
    {id: 999, nome: '', microrregiao: {mesorregiao: {UF: {sigla: 'SP'}}}},
  ]);
  // Catálogo pequeno demais deve ser rejeitado.
  await assert.rejects(fetchCities(ok), /incompleto/);
  const big = Array.from({length: 5570}, (_, i) => ({
    id: 1000000 + i,
    nome: 'Cidade ' + i,
    microrregiao: {mesorregiao: {UF: {sigla: 'SP'}}},
  }));
  big[0] = {id: 3509502, nome: 'Campinas', microrregiao: {mesorregiao: {UF: {sigla: 'SP'}}}};
  big.push({
    id: 5101837,
    nome: 'Boa Esperança do Norte',
    microrregiao: null,
    'regiao-imediata': {'regiao-intermediaria': {UF: {sigla: 'MT'}}},
  });
  const cities = await fetchCities(async () => Response.json(big));
  assert.deepEqual(cities.at(-1), {id: 5101837, name: 'Boa Esperança do Norte', uf: 'MT'});
  assert.deepEqual(cities.at(-2), {id: 3509502, name: 'Campinas', uf: 'SP'});
  assert.equal(cities.length, 5571);
  assert.equal(cities[0].id, 1000001);
});

test('fetchMunicipalityGeometry retorna features e bbox S,W,N,E', async () => {
  const geometry = {
    type: 'FeatureCollection',
    features: [{type: 'Feature', geometry: {type: 'Polygon', coordinates: [[[-47, -23], [-46, -23], [-46, -22], [-47, -22], [-47, -23]]]}}],
  };
  const geo = await fetchMunicipalityGeometry(3509502, async (url) => {
    assert.match(String(url), /3509502/);
    return Response.json(geometry);
  });
  assert.equal(geo.features.length, 1);
  assert.deepEqual(geo.bbox, [-23, -47, -22, -46]);
  await assert.rejects(
    fetchMunicipalityGeometry(1, async () => Response.json({features: []})),
    /indisponível/,
  );
});

test('fetchManifest percorre o catálogo STAC e ordena os arquivos', async () => {
  const docs = {
    'https://stac.overturemaps.org/catalog.json': {latest: '2026-11-18.0', links: []},
    'https://stac.overturemaps.org/2026-11-18.0/catalog.json': {id: 'r', links: [{rel: 'child', title: 'places', href: 'https://stac.overturemaps.org/2026-11-18.0/places/catalog.json'}]},
    'https://stac.overturemaps.org/2026-11-18.0/places/catalog.json': {id: 'p', links: [{rel: 'child', title: 'place', href: 'https://stac.overturemaps.org/2026-11-18.0/places/place/collection.json'}]},
    'https://stac.overturemaps.org/2026-11-18.0/places/place/collection.json': {
      links: [
        {rel: 'item', href: 'https://stac.overturemaps.org/item-b.json'},
        {rel: 'item', href: 'https://stac.overturemaps.org/item-a.json'},
      ],
    },
    'https://stac.overturemaps.org/item-a.json': {bbox: [-50, -30, -49, -29], assets: {aws: {href: 'https://example.test/a.parquet', 'file:size': 10}}},
    'https://stac.overturemaps.org/item-b.json': {bbox: [-48, -28, -47, -27], assets: {aws: {href: 'https://example.test/b.parquet', 'file:size': 20}}},
  };
  const m = await fetchManifest(async (url) => Response.json(docs[String(url)]));
  assert.equal(m.release, '2026-11-18.0');
  assert.equal(m.files.length, 2);
  assert.equal(m.files[0].url, 'https://example.test/a.parquet');
  assert.equal(m.files[1].size, 20);
});

// overture-br — busca de empresas brasileiras por nicho e cidade usando
// dados abertos: Overture Maps Places (Parquet via HTTP Range) e IBGE
// (catálogo de municípios e malhas municipais).
// Sem dependências de CRM: pode ser usado em qualquer projeto Node 24+.
// Licença MIT. Fontes e datas: ver README.md.
import {parquetMetadataAsync, parquetReadObjects} from 'hyparquet/src/index.js';
import {decompress} from 'fzstd';
import manifest from '../data/overture-files.json' with {type: 'json'};

export const release = manifest.release;

export const IBGE_MUNICIPIOS_URL = 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios';
export const STAC_ROOT_CATALOG = 'https://stac.overturemaps.org/catalog.json';
export const ibgeGeometryUrl = (cityId) =>
  `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${cityId}?formato=application/vnd.geo+json&qualidade=minima`;

// Nicho (id amigável) -> categorias da taxonomia Overture Places.
export const NICHE_CATEGORIES = {
  beleza: ['hair_salon', 'barber'],
  estetica: ['beauty_salon', 'nail_salon', 'skin_care_and_makeup', 'day_spa'],
  barbearia: ['barber'],
  automotiva: ['car_wash', 'auto_detailing'],
  oficina: ['auto_repair', 'auto_repair_shop', 'automotive_repair', 'auto_electrical_repair', 'tire_shop'],
  restaurante: ['restaurant'],
  cafeteria: ['cafe', 'coffee_shop'],
  padaria: ['bakery', 'dessert_shop', 'patisserie', 'pastry_shop'],
  pet: ['pet_store', 'veterinarian'],
  academia: ['gym', 'fitness_center', 'fitness_centre'],
  dentista: ['dentist', 'dentistry', 'general_dentistry', 'dental_clinic'],
  clinica: ['medical_clinic', 'medical_center', 'outpatient_care_facility'],
  arquitetura: ['architect', 'architectural_designer'],
  contabilidade: ['accountant', 'accounting_service'],
  imobiliaria: ['real_estate_agent', 'real_estate_service', 'real_estate_agency'],
  pousada: ['hotel', 'guest_house', 'bed_and_breakfast', 'inn'],
  floricultura: ['florist', 'flowers_and_gifts_store'],
  construcao: ['building_supply', 'building_supply_store', 'hardware_store'],
  moveis: ['furniture_store'],
  eletricista: ['electrician'],
  arcondicionado: ['hvac_service'],
  marcenaria: ['carpenter'],
  fotografia: ['photographer', 'photography_service', 'event_photography_service', 'photography_studio'],
  moda: ['clothing_store'],
  informatica: ['computer_store', 'it_service_and_computer_repair', 'mobile_phone_repair'],
};

export function matchesNiche(row, id) {
  const values = [row.taxonomy?.primary, ...(row.taxonomy?.hierarchy || [])];
  return (NICHE_CATEGORIES[id] || []).some((c) => values.includes(c));
}

const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function groupMatches(group, bbox) {
  const bounds = Object.fromEntries(
    group.columns
      .filter((c) => c.meta_data?.path_in_schema[0] === 'bbox')
      .map((c) => [c.meta_data.path_in_schema[1], c.meta_data.statistics]),
  );
  const min = (s) => s?.min_value ?? s?.min;
  const max = (s) => s?.max_value ?? s?.max;
  return !(min(bounds.xmin) > bbox[2] || max(bounds.xmax) < bbox[0] || min(bounds.ymin) > bbox[3] || max(bounds.ymax) < bbox[1]);
}

export async function range(item, start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > item.size || end <= start || end - start > 20000000)
    throw Error('Trecho da base fora do limite de leitura.');
  const response = await fetch(item.url, {headers: {Range: 'bytes=' + start + '-' + (end - 1)}, signal: AbortSignal.timeout(20000)});
  if (response.status !== 206) {
    await response.body?.cancel();
    throw Error('A base aberta não respondeu à leitura por região (' + response.status + ').');
  }
  const data = await response.arrayBuffer();
  if (data.byteLength !== end - start) throw Error('A base aberta retornou um trecho incompleto.');
  return data;
}

// Lê empresas do Overture Places dentro de uma geometria municipal.
// - geo: {features, bbox:[sul, oeste, norte, leste]} (ver fetchMunicipalityGeometry)
// - niche: id de NICHE_CATEGORIES
// - contains: (point [lon, lat], geo) => boolean — normalmente (p, g) => g.features.some(f => inGeometry(p, f.geometry))
// Retorna {rows, limited, release, scanned}. Cada row traz o registro Overture
// cru acrescido de `point: [lon, lat]`. Nenhum arquivo Parquet é baixado por
// inteiro: cada grupo de linhas é lido por HTTP Range.
export async function readPlaces(geo, niche, contains) {
  // Overture and Parquet use west,south,east,north; IBGE adapter uses S,W,N,E.
  const bbox = [geo.bbox[1], geo.bbox[0], geo.bbox[3], geo.bbox[2]];
  const results = [];
  let scanned = 0, limited = false;
  for (const item of manifest.files.filter((f) => intersects(f.bbox, bbox))) {
    const file = {byteLength: item.size, slice: (start, end = item.size) => range(item, start, end)};
    let metadata = metadataCache.get(item.url);
    if (!metadata) {
      metadata = await parquetMetadataAsync(file);
      metadataCache.set(item.url, metadata);
    }
    let start = 0;
    for (const group of metadata.row_groups) {
      const end = start + Number(group.num_rows);
      if (groupMatches(group, bbox)) {
        if (scanned >= 12 || results.length >= 160) {
          limited = true;
          break;
        }
        scanned++;
        // One bounded HTTP Range per group keeps requests low and avoids ever
        // downloading a complete country/global Parquet file into the Worker.
        const offsets = group.columns.map((c) => {
          const m = c.meta_data;
          return {start: Number(m.dictionary_page_offset ?? m.data_page_offset), size: Number(m.total_compressed_size)};
        });
        const from = Math.min(...offsets.map((c) => c.start));
        const to = Math.max(...offsets.map((c) => c.start + c.size));
        const bytes = await range(item, from, to);
        const local = {byteLength: item.size, slice: (a, b = item.size) => (a >= from && b <= to ? bytes.slice(a - from, b - from) : file.slice(a, b))};
        const rows = await parquetReadObjects({
          file: local,
          metadata,
          rowStart: start,
          rowEnd: end,
          columns: ['id', 'bbox', 'names', 'taxonomy', 'websites', 'phones', 'emails', 'socials', 'addresses', 'operating_status', 'confidence'],
          compressors: {ZSTD: (input, length) => decompress(input, new Uint8Array(length))},
        });
        for (const row of rows) {
          if (!matchesNiche(row, niche) || !row.names?.primary || row.operating_status === 'permanently_closed' || (row.confidence != null && row.confidence < 0.5)) continue;
          const b = row.bbox;
          if (!b) continue;
          const point = [(b.xmin + b.xmax) / 2, (b.ymin + b.ymax) / 2];
          if (contains(point, geo)) results.push({...row, point});
        }
      }
      start = end;
    }
    if (limited) break;
  }
  return {rows: results, limited: limited || results.length > 160, release, scanned};
}
const metadataCache = new Map();

// --- IBGE ---

// Ponto em polígono (ray casting). p: [lon, lat]; ring: [[lon, lat], ...].
export function insideRing(p, ring) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (((a[1] > p[1]) !== (b[1] > p[1])) && (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])) yes = !yes;
  }
  return yes;
}

// p: [lon, lat]; g: geometria GeoJSON (Polygon ou MultiPolygon).
export function inGeometry(p, g) {
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polygons.some((poly) => insideRing(p, poly[0]) && !poly.slice(1).some((r) => insideRing(p, r)));
}

// Catálogo de municípios do IBGE (API de Localidades v1).
// Retorna [{id, name, uf}] ordenado por id. Fonte pública, sem chave.
export async function fetchCities(fetchImpl = fetch) {
  const r = await fetchImpl(IBGE_MUNICIPIOS_URL, {headers: {'Accept': 'application/json'}});
  if (!r.ok) throw new Error(`IBGE Localidades indisponível: HTTP ${r.status}`);
  const municipios = await r.json();
  const cities = municipios
    .map((m) => ({
      id: Number(m.id),
      name: m.nome,
      uf: m.microrregiao?.mesorregiao?.UF?.sigla ?? m['regiao-imediata']?.['regiao-intermediaria']?.UF?.sigla,
    }))
    .filter((c) => Number.isFinite(c.id) && c.name && c.uf)
    .sort((a, b) => a.id - b.id);
  if (cities.length < 5570) throw new Error(`Catálogo incompleto do IBGE: ${cities.length} municípios`);
  return cities;
}

// Geometria municipal do IBGE (API de Malhas v3, qualidade mínima).
// Retorna {features, bbox:[sul, oeste, norte, leste]} no formato consumido
// por readPlaces. cityId é o código IBGE do município (ex.: 3509502 = Campinas).
export async function fetchMunicipalityGeometry(cityId, fetchImpl = fetch) {
  const r = await fetchImpl(ibgeGeometryUrl(cityId), {headers: {'Accept': 'application/json'}});
  if (!r.ok) throw new Error(`IBGE Malhas indisponível: HTTP ${r.status}`);
  const data = await r.json();
  if (!data.features?.length) throw new Error('Limite municipal indisponível no IBGE.');
  const points = [];
  const walk = (a) => {
    if (typeof a[0] === 'number') {
      points.push(a);
      return;
    }
    for (const b of a) walk(b);
  };
  for (const f of data.features) walk(f.geometry.coordinates);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {features: data.features, bbox: [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)]};
}

// --- Manifesto Overture (catálogo STAC oficial) ---

// Lê o catálogo STAC do Overture Maps e retorna o manifesto
// {release, generated, source, files:[{url, size, bbox}]} — o mesmo formato
// de data/overture-files.json. Não escreve arquivos (ver scripts/fetch-manifest.mjs).
export async function fetchManifest(fetchImpl = fetch) {
  const fetchJson = async (url) => {
    const r = await fetchImpl(url, {headers: {'Accept': 'application/json'}});
    if (!r.ok) throw new Error(`Falha ao buscar ${url}: HTTP ${r.status}`);
    return r.json();
  };
  const findLink = (doc, rel, title) => {
    const link = (doc.links || []).find((l) => l.rel === rel && (!title || l.title === title));
    if (!link) throw new Error(`Link rel=${rel}${title ? ` title=${title}` : ''} não encontrado em ${doc.id || doc.href || 'catálogo'}`);
    return link.href;
  };
  const root = await fetchJson(STAC_ROOT_CATALOG);
  const releaseId = root.latest;
  if (!releaseId) throw new Error('Catálogo raiz não informa a edição mais recente (latest).');
  const releaseCatalog = await fetchJson(`https://stac.overturemaps.org/${releaseId}/catalog.json`);
  const placesCatalogUrl = findLink(releaseCatalog, 'child', 'places');
  const placesCatalog = await fetchJson(placesCatalogUrl);
  const collectionUrl = findLink(placesCatalog, 'child', 'place');
  const collection = await fetchJson(collectionUrl);
  const items = (collection.links || []).filter((l) => l.rel === 'item');
  if (!items.length) throw new Error('Coleção places/place não lista nenhum item (arquivo Parquet).');
  const files = [];
  for (const item of items) {
    const doc = await fetchJson(item.href);
    const asset = doc.assets?.aws;
    if (!asset?.href || !Number.isSafeInteger(asset['file:size']) || !Array.isArray(doc.bbox) || doc.bbox.length !== 4) {
      throw new Error(`Item STAC sem URL/tamanho/bbox válidos: ${item.href}`);
    }
    files.push({url: asset.href, size: asset['file:size'], bbox: doc.bbox});
  }
  files.sort((a, b) => a.url.localeCompare(b.url));
  return {
    _note: 'Manifesto gerado a partir do catálogo STAC oficial do Overture Maps. Não editar manualmente.',
    release: releaseId,
    generated: new Date().toISOString().slice(0, 10),
    source: STAC_ROOT_CATALOG,
    files,
  };
}

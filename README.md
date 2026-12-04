# overture-br

Busca de empresas brasileiras por nicho e cidade usando **dados abertos** —
sem chave de API, sem cadastro:

- **Overture Maps Places** (edição fixada em `data/overture-files.json`):
  empresas lidas direto dos arquivos Parquet no S3 por **HTTP Range** —
  nenhum arquivo é baixado por inteiro.
- **IBGE**: catálogo de municípios (API de Localidades v1) e geometria
  municipal (API de Malhas v3), usados para limitar a busca ao município.

Extraído do [Clicau CRM](https://github.com/slolstrix/clicau-crm) — é a mesma
biblioteca que alimenta a busca por empresas do CRM.

> **English summary:** Search Brazilian businesses by niche and city using
> open data: Overture Maps Places (Parquet files read via HTTP Range) and
> IBGE (municipality catalog and boundaries). No API key, no sign-up.
> Extracted from the Clicau CRM. License: MIT.

## Instalação

```bash
npm install overture-br
```

Requer Node.js 24+.

## Uso

```js
import {
  fetchCities,
  fetchMunicipalityGeometry,
  readPlaces,
  inGeometry,
} from 'overture-br';

// 1. Catálogo de municípios do IBGE
const cities = await fetchCities();
const campinas = cities.find((c) => c.name === 'Campinas' && c.uf === 'SP');

// 2. Geometria do município (limite municipal, IBGE Malhas v3)
const geo = await fetchMunicipalityGeometry(campinas.id);

// 3. Empresas do Overture Places dentro do município
const {rows, limited, release} = await readPlaces(
  geo,
  'beleza', // nicho: beleza, barbearia, automotiva, oficina, restaurante, ...
  (point, area) => area.features.some((f) => inGeometry(point, f.geometry)),
);

for (const row of rows) {
  console.log(row.names.primary, row.point, row.websites?.[0] ?? '');
}
console.log(`Edição Overture: ${release}. Limitado: ${limited}`);
```

Nichos disponíveis (`NICHE_CATEGORIES`): `beleza`, `estetica`, `barbearia`,
`automotiva`, `oficina`, `restaurante`, `cafeteria`, `padaria`, `pet`,
`academia`, `dentista`, `clinica`, `arquitetura`, `contabilidade`,
`imobiliaria`, `pousada`, `floricultura`, `construcao`, `moveis`,
`eletricista`, `arcondicionado`, `marcenaria`, `fotografia`, `moda`,
`informatica`.

## API

- `readPlaces(geo, niche, contains)` — empresas Overture dentro de `geo`.
  Retorna `{rows, limited, release, scanned}`. Cada `row` é o registro
  Overture cru acrescido de `point: [lon, lat]`. No máximo 160 resultados e
  12 grupos Parquet por consulta, para manter poucas requisições.
- `fetchCities(fetch?)` — `[{id, name, uf}]` do IBGE (5.570 municípios).
- `fetchMunicipalityGeometry(cityId, fetch?)` — `{features, bbox}` do IBGE.
  `bbox` é `[sul, oeste, norte, leste]`.
- `inGeometry(point, geometry)` / `insideRing(point, ring)` — ponto em
  polígono GeoJSON (Polygon ou MultiPolygon).
- `matchesNiche(row, nicheId)` — testa a taxonomia Overture contra um nicho.
- `groupMatches(group, bbox)` — testa as estatísticas espaciais de um grupo
  Parquet contra um bbox.
- `range(file, start, end)` — leitura por HTTP Range com limites de segurança.
- `fetchManifest(fetch?)` — regenera o manifesto a partir do catálogo STAC
  oficial do Overture Maps (mesmo formato de `data/overture-files.json`).
- `release` — edição Overture fixada no manifesto incluído (`2026-11-18.0`).
- `NICHE_CATEGORIES` — mapa nicho → categorias Overture.

As funções aceitam um `fetch` opcional como último argumento, para testes.

## Atualizar os dados

```bash
npm run fetch-manifest   # nova edição do Overture (catálogo STAC oficial)
npm run fetch-cities     # novo catálogo de municípios do IBGE
```

## Fontes

- Overture Maps Places — https://overturemaps.org (dados sob ODbL;
  ver https://overturemaps.org/docs/licensing). Manifesto gerado do catálogo
  STAC oficial: https://stac.overturemaps.org/catalog.json
- IBGE, API de Localidades v1 e API de Malhas v3 —
  https://servicodados.ibge.gov.br

## Licença

MIT — ver `LICENSE`. Copyright (c) 2026 Cauã / slolstrix.

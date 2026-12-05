# overture-br

Busca de empresas brasileiras por nicho e cidade usando **dados abertos** —
sem chave de API, sem cadastro:

- **Overture Maps Places** (edição fixada em `data/overture-files.json`):
  empresas lidas direto dos arquivos Parquet no S3 por **HTTP Range** —
  nenhum arquivo é baixado por inteiro.
- **IBGE**: catálogo de municípios (API de Localidades v1) e geometria
  municipal (API de Malhas v3), usados para limitar a busca ao município.

A biblioteca nasceu no [Clicau CRM](https://github.com/slolstrix/clicau-crm/tree/70ebf8e/packages/overture-br),
onde é usada para buscar empresas por município e categoria. Este repositório
traz o pacote independente para outros projetos em Node.js.

> **English summary:** Search Brazilian businesses by niche and city using
> open data: Overture Maps Places (Parquet files read via HTTP Range) and
> IBGE (municipality catalog and boundaries). No API key, no sign-up.
> Extracted from the Clicau CRM. License: MIT.

## Instalação

Use Node.js 24 ou mais recente. Baixe `overture-br-1.0.1.tgz` na [página da versão v1.0.1](https://github.com/slolstrix/overture-br/releases/tag/v1.0.1) e instale o arquivo local no seu projeto:

```bash
npm install ./overture-br-1.0.1.tgz
```

Para rodar os testes e o exemplo de busca por cafeterias em Campinas:

```bash
git clone https://github.com/slolstrix/overture-br.git
cd overture-br
npm ci
npm test
npm run example
```

Os testes da suíte usam respostas controladas. O exemplo faz consultas reais ao IBGE e ao Overture Maps.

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
if (!campinas) throw new Error('Campinas/SP não está no catálogo do IBGE.');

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
  Retorna `{rows, limited, release, scanned}`. Cada `row` reúne campos
  selecionados do Overture e `point: [lon, lat]`. A consulta lê até 12 grupos
  Parquet e para de buscar novos grupos após encontrar 160 resultados.
  O último grupo lido pode levar o total acima de 160.
- `fetchCities(fetch?)` — catálogo `[{id, name, uf}]` da API de Localidades do IBGE.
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

`fetchCities`, `fetchMunicipalityGeometry` e `fetchManifest` aceitam um `fetch` opcional para testes.

## Atualizar os dados

```bash
npm run fetch-manifest   # nova edição do Overture (catálogo STAC oficial)
npm run fetch-cities     # novo catálogo de municípios do IBGE
```

A Overture mantém as duas últimas edições nos buckets públicos. Se os arquivos da edição fixada retornarem 404, regenere o manifesto antes de executar a busca. [Calendário de edições](https://docs.overturemaps.org/release-calendar/)

## Fontes

- O manifesto contém as URLs, os tamanhos e os limites geográficos dos arquivos do [catálogo STAC oficial](https://stac.overturemaps.org/catalog.json).
- Os dados de estabelecimentos da edição 2026-11-18.0 seguem CDLA-Permissive-2.0, Apache-2.0 ou CC0-1.0 conforme a fonte. [Guia de Places](https://docs.overturemaps.org/guides/places/) · [Atribuição e licenças](https://docs.overturemaps.org/attribution/)
- O catálogo municipal e os limites geográficos vêm das APIs de Localidades v1 e Malhas v3. [IBGE](https://servicodados.ibge.gov.br)

## Licença

O código usa a [licença MIT](LICENSE). Copyright (c) 2026 Cauã / slolstrix.

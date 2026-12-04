// Baixa o catálogo de municípios do IBGE (API de Localidades v1) e grava
// data/cities.json — [{id, name, uf}]. Fonte pública, sem chave.
// Uso: npm run fetch-cities   (na raiz do pacote)
import {mkdir, writeFile} from 'node:fs/promises';
import {fetchCities} from '../src/index.js';

await mkdir(new URL('../data', import.meta.url), {recursive: true});
const cities = await fetchCities();
await writeFile(new URL('../data/cities.json', import.meta.url), JSON.stringify(cities));
console.log(`data/cities.json: ${cities.length} municípios`);

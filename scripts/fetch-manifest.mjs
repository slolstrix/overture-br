// Regenera data/overture-files.json a partir do catálogo STAC oficial.
// Fonte: https://stac.overturemaps.org/catalog.json
// Uso: npm run fetch-manifest   (na raiz do pacote, ou npm run overture na raiz do CRM)
import {writeFile} from 'node:fs/promises';
import {fetchManifest} from '../src/index.js';

const manifest = await fetchManifest();
await writeFile(new URL('../data/overture-files.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Manifesto Overture ${manifest.release}: ${manifest.files.length} arquivos Parquet, ${manifest.files.reduce((s, f) => s + f.size, 0)} bytes no total.`);

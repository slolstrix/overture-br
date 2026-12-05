import {fetchMunicipalityGeometry, inGeometry, readPlaces} from 'overture-br';

const campinas = await fetchMunicipalityGeometry(3509502);
const result = await readPlaces(campinas, 'cafeteria', (point, area) =>
  area.features.some(({geometry}) => inGeometry(point, geometry)),
);

console.table(result.rows.slice(0, 5).map((row) => ({nome: row.names.primary})));
console.log(`Campinas/SP | ${result.rows.length} resultados | Overture Maps ${result.release}`);
if (result.limited) console.log('A busca atingiu o limite de leitura.');

# Číselníky druhů a plemen pro UI i backend

`dog-breeds.json` obsahuje 156 psích plemen, `horse-breeds.json` 101 koňských.
Každý katalog nese `species` (uložená hodnota druhu, např. `dog`), `speciesName`
(český název druhu, např. „Pes“) a pole `breeds` s položkami `{id, name}`.
**Ukládej stabilní `id`, zobrazuj české `name`; identitu tvoří druh + ID plemene.**

## Druhy

Katalogy plemen jsou jediným zdrojem povolených druhů i jejich českých názvů.
`AnimalSpeciesSchema` (validace API i Mongoose `enum`), `animalSpecies()` (seznam
`{id, name}` v pořadí katalogů pro výběr v UI) a `animalSpeciesName(species)` (popisek)
z `@anico/shared-schemas` se z nich odvozují; vlastní seznamy ani popisky druhů nepiš.
Nový druh = nový `<druh>-breeds.json` se `species`, `speciesName` a `breeds`, jeho import
v `src/animal.ts` (pole `speciesCatalogs`, pořadí = pořadí v UI) a export v `package.json`.
Hodnotu `species` existujícího katalogu neměň: je uložená u zvířat i nabídek.
Typ `AnimalSpecies` je kvůli odvození z JSONu `string`; platnost hodnot hlídá schéma.

## Použití

```js
import dogs from '@anico/shared-schemas/catalogs/dog-breeds.json' with { type: 'json' };

const ids = new Set(dogs.breeds.map((breed) => breed.id));
const options = dogs.breeds.map(({ id, name }) => ({ value: id, label: name }));
ids.has('australsky-ovcak');
```

Pro koně použij `horse-breeds.json`. V TypeScriptu zapni `resolveJsonModule`.
Používající workspace musí mít závislost na `@anico/shared-schemas`;
frontend i nová generovaná služba ji mají.
Stejný Set lze použít v Zodu přes `z.string().refine((id) => ids.has(id))`.

JSONy nekopíruj do aplikací. Nejprve vyber druh zvířete, potom odpovídající plemeno.
Při přejmenování zachovej existující ID a kontroluj duplicity. Číselníky nejsou
úplný oficiální registr; „jiné“, „neznámé“ a kříženci potřebují samostatný návrh.
Pro animal API i frontend nyní použij `CreateAnimalSchema`, `UpdateAnimalSchema`
a `AnimalSchema` z `@anico/shared-schemas`. `CreateAnimalSchema` kontroluje také shodu
druhu a ID plemene; PATCH backend ověřuje proti výslednému uloženému stavu.
`animalBreeds('dog')` / `animalBreeds('horse')` poskytne stejné položky pro výběr v UI
bez kopírování JSONů nebo vlastních seznamů (neznámý druh vrátí prázdný seznam).

## Kraje pro nabídky

`regions.json` obsahuje 14 krajů České republiky (včetně Hlavního města Prahy) jako pole
`regions` s položkami `{id, name}` v pořadí číselníku. Nabídka (US-04) ukládá stabilní `id`
(např. `jihomoravsky`), UI zobrazuje české `name`. Nepoužívej vlastní seznam krajů:
`RegionIdSchema` validuje `id` proti tomuto souboru a `regions()` z `@anico/shared-schemas`
vrací stejné položky pro výběr v UI. Při přejmenování kraje zachovej jeho `id`.

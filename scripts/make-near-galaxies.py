"""Makes public/data/galaxies-near.json: Map -> Galaxies at the Sky (src/galaxyCloud.js).

    python scripts/make-near-galaxies.py <comb_all.csv>

comb_all.csv: the Local Volume Database (A. Pace, CC0), https://github.com/apace7/local_volume_database/releases (v1.1.3).
Its confirmed galaxies whose distance is measured, but not its unconfirmed candidates, its star clusters or our own Galaxy
(galaxyModel.js's). Rows: [name, ra, dec (degrees, J2000), light years, absolute magnitude (V), half-light radius (light years; 0: not known), speed away from the Sun (km/s; null: not measured)].
"""
import csv, json, re, sys

LY = 3261.564  # light years a kiloparsec
NAMES = {
    'LMC': 'Large Magellanic Cloud', 'SMC': 'Small Magellanic Cloud', 'M 31': 'Andromeda Galaxy (M31)', 'M 33': 'Triangulum Galaxy (M33)',
    'M 32': 'M32', 'NGC 205': 'M110', 'M81': "Bode's Galaxy (M81)", 'M82': 'Cigar Galaxy (M82)', 'M83': 'Southern Pinwheel (M83)',
    'M101': 'Pinwheel Galaxy (M101)', 'NGC 253': 'Sculptor Galaxy (NGC 253)', 'NGC 5128': 'Centaurus A', 'NGC 4594': 'Sombrero Galaxy (M104)',
    'NGC 4826': 'Black Eye Galaxy (M64)', 'NGC 5055': 'Sunflower Galaxy (M63)', 'NGC 4258': 'M106', 'NGC 628': 'M74', 'NGC 3627': 'M66', 'NGC 3556': 'M108',
    'NGC 5194': 'Whirlpool Galaxy (M51)', 'NGC 3379': 'M105', 'NGC 6946': 'Fireworks Galaxy (NGC 6946)', 'NGC 4631': 'Whale Galaxy (NGC 4631)', 'NGC4631': 'Whale Galaxy (NGC 4631)', 'CIRCINUS': 'Circinus Galaxy',
}
BRIGHT = {'M 31': -21.8}  # (not in it: about, from its light)
CONSTELLATIONS = 'Antlia|Aquarius|Bootes|Boötes|Carina|Cetus|Columba|Crater|Draco|Fornax|Grus|Hercules|Horologium|Hydrus|Leo|Pegasus|Phoenix|Pisces|Pictor|Sagittarius|Sculptor|Sextans|Tucana|Ursa Minor|Ursa Major|Virgo'

rows, without = [], []
for x in csv.DictReader(open(sys.argv[1], encoding='utf8')):
    if not (x['table'].startswith('dwarf') or x['table'] == 'misc') or x['key'] in ('mw', 'smcnod') or not x['distance']:
        continue
    if x['confirmed_real'] != '1':
        continue
    name = x['name']
    mag = float(x['M_V']) if x['M_V'] else BRIGHT.get(name)
    if mag is None:
        without.append(name)
        continue
    if re.fullmatch(rf'({CONSTELLATIONS})( [IVX]+)?', name):
        name += ' Dwarf'
    kpc = float(x['distance'])
    half = float(x['rhalf_physical']) / 1000 if x['rhalf_physical'] else 0
    rows.append([NAMES.get(name, name), round(float(x['ra']) % 360, 4), round(float(x['dec']), 4), float(f'{kpc * LY:.4g}'), round(mag, 1), float(f'{half * LY:.3g}'), round(float(x['vlos_systemic'])) if x['vlos_systemic'] else None])
rows.sort(key=lambda r: r[4])
with open('public/data/galaxies-near.json', 'w', encoding='utf8', newline='\n') as f:
    f.write('{"source":"Local Volume Database v1.1.3 (A. Pace, CC0)","galaxies":[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in rows) + '\n]}\n')
print(len(rows), 'galaxies; no brightness, so left out:', without)
print([r[0] for r in rows[:30]], [r[0] for r in rows if r[3] < 3e5][:12])

import { SOLAR_MAPS } from './solar.js';
// Where the tiles come from: free, keyless, CORS-enabled XYZ tile services,
// all Web Mercator 256 px tiles. Each: { label, group, url(z, x, y),
// maxZoom (its finest; finer tiles stretch it, so world-scale sources such
// as Esri Physical and NASA's look soft up close), credit, and when its
// data is from: `date` (fixed), or `citations` (a service saying, for each
// place and zoom, which photo shows there and when it was taken) }.
//
// Esri's are asked with blankTile=false: a tile they haven't got is a 404,
// not a "no data" picture, so the coarser tile stretches over instead. The
// US Geological Survey's cover the United States only (elsewhere, the ocean
// blue). NASA's daily satellite view (VIIRS) is from two days ago, the
// latest whole day; it shows that day's clouds, and the gaps between passes.
// (Not Suomi-NPP's: its layer has had no data since 1 Nov 2026.)
//
// Elevation: AWS Terrain Tiles (Mapzen's Terrarium encoding: height in metres
// = R × 256 + G + B / 256 - 32768), to zoom 15 (about 5 m a pixel at the equator).

const esri = (service) => (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
const usgs = (service) => (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/${service}/MapServer/tile/${z}/${y}/${x}`;
const gibs = (layer, time, matrix, ext) => (z, x, y) =>
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${time ? `${time}/` : ''}${matrix}/${z}/${y}/${x}.${ext}`;

/** Two days ago (UTC), YYYY-MM-DD: NASA's latest whole day of imagery. */
const DAILY = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);

/** "22 Feb 2025", from YYYY-MM-DD or YYYYMMDD. */
export function formatDate(date) {
  const s = String(date).replace(/-/g, '');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(s.slice(6, 8))} ${months[Number(s.slice(4, 6)) - 1]} ${s.slice(0, 4)}`;
}

const ESRI_CREDIT = 'Esri, Vantor, Earthstar Geographics, and the GIS User Community';

export const IMAGERY = {
  esri: { label: 'Esri Satellite', group: 'photo', url: esri('World_Imagery'), maxZoom: 19, corsless404: true, credit: `Imagery © ${ESRI_CREDIT}`, citations: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/4' },
  clarity: {
    label: 'Esri Clarity',
    group: 'photo',
    url: (z, x, y) => `https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`,
    maxZoom: 19,
    corsless404: true, // (its 404s have no CORS header: see tileCache.js)
    credit: `Imagery © ${ESRI_CREDIT} (Clarity: sharper, sometimes older)`,
    citations: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/4',
  },
  usgs: { label: 'USGS Aerial (US)', group: 'photo', url: usgs('USGSImageryOnly'), maxZoom: 16, credit: 'USGS The National Map: Orthoimagery (USDA NAIP)', date: 'NAIP, as of Jun 2024' },
  sentinel: {
    label: 'Sentinel-2 2023',
    group: 'photo',
    url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/${z}/${y}/${x}.jpg`,
    maxZoom: 15,
    credit: 'Sentinel-2 cloudless 2023 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2023)',
    date: '2023 mosaic',
  },
  viirs: {
    label: 'NASA Daily',
    group: 'photo',
    // one satellite's day has gaps between its passes (black): filled from the next satellite's, in this order
    layers: [
      gibs('VIIRS_NOAA20_CorrectedReflectance_TrueColor', DAILY, 'GoogleMapsCompatible_Level9', 'jpeg'),
      gibs('VIIRS_NOAA21_CorrectedReflectance_TrueColor', DAILY, 'GoogleMapsCompatible_Level9', 'jpeg'),
      gibs('MODIS_Aqua_CorrectedReflectance_TrueColor', DAILY, 'GoogleMapsCompatible_Level9', 'jpeg'),
      gibs('MODIS_Terra_CorrectedReflectance_TrueColor', DAILY, 'GoogleMapsCompatible_Level9', 'jpeg'),
    ],
    maxZoom: 9,
    credit: `NASA GIBS: VIIRS (NOAA-20, NOAA-21) and MODIS (Aqua, Terra) true colour, ${DAILY}`,
    date: formatDate(DAILY),
  },
  bluemarble: { label: 'NASA Blue Marble', group: 'photo', url: gibs('BlueMarble_NextGeneration', null, 'GoogleMapsCompatible_Level8', 'jpeg'), maxZoom: 8, credit: 'NASA Blue Marble: Next Generation', date: '2004 composite' },
  blackmarble: { label: 'NASA Night Lights', group: 'photo', url: gibs('VIIRS_Black_Marble', '2016-01-01', 'GoogleMapsCompatible_Level8', 'png'), maxZoom: 8, credit: 'NASA Black Marble 2016 (VIIRS night lights)', date: '2016' },
  osm: { label: 'OpenStreetMap', group: 'map', url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZoom: 19, credit: '© OpenStreetMap contributors', date: 'live' },
  street: { label: 'Esri Streets', group: 'map', url: esri('World_Street_Map'), maxZoom: 19, credit: `Map © Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community` },
  topo: { label: 'Esri Topo', group: 'map', url: esri('World_Topo_Map'), maxZoom: 19, credit: `Map © Esri, HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors` },
  natgeo: { label: 'National Geographic', group: 'map', url: esri('NatGeo_World_Map'), maxZoom: 16, credit: 'Map © National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, increment P' },
  opentopo: { label: 'OpenTopoMap', group: 'map', url: (z, x, y) => `https://${'abc'[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`, maxZoom: 17, credit: 'Map © OpenTopoMap (CC-BY-SA), © OpenStreetMap contributors, SRTM', date: 'OpenStreetMap, weekly' },
  usgstopo: { label: 'USGS Topo (US)', group: 'map', url: usgs('USGSTopo'), maxZoom: 16, credit: 'USGS The National Map: topographic' },
  ocean: { label: 'Esri Ocean', group: 'map', url: esri('Ocean/World_Ocean_Base'), maxZoom: 16, credit: 'Map © Esri, GEBCO, NOAA, National Geographic, Garmin, HERE' },
  physical: { label: 'Esri Physical', group: 'map', url: esri('World_Physical_Map'), maxZoom: 8, credit: 'Map © Esri, US National Park Service' },
};
export const IMAGERY_IDS = Object.keys(IMAGERY);

/** Layers → Night Lights: NASA's Black Marble 2016 (VIIRS, cloud-free, 500 m), glowing on the night side over any imagery (see tileMaterial.js). */
export const NIGHT_LIGHTS = {
  url: gibs('VIIRS_Black_Marble', '2016-01-01', 'GoogleMapsCompatible_Level8', 'png'),
  maxZoom: 8,
  credit: 'Night lights: NASA Black Marble 2016',
};

export const ELEVATION = {
  url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  maxZoom: 15,
  credit: 'Terrain: Mapzen Terrain Tiles on AWS (SRTM, GMTED2010, ETOPO1 and others)',
};

/**
 * The Moon (moonGlobe.js): NASA Trek's tiles, equirectangular (2 × 1 at zoom
 * 0, {z}/{row}/{col}), CORS-enabled, no key. Its images the Lunar
 * Reconnaissance Orbiter's wide-angle camera mosaic (about 100 m a pixel);
 * its heights LOLA's laser altimetry (see tileWorker.js moonBuild).
 */
const trekBody = (body) => (layer, ext) => (z, x, y) => `https://trek.nasa.gov/tiles/${body}/EQ/${layer}/1.0.0/default/default028mm/${z}/${y}/${x}.${ext}`;
const trek = trekBody('Moon');
const trekMap = (body, layer, ext, maxZoom, label, about, credit, rest = {}) => ({ label, about, url: trekBody(body)(layer, ext), maxZoom, credit: `${body}: ${credit}, via NASA ${body} Trek`, ...rest });
const LRO_WAC = { url: trek('LRO_WAC_Mosaic_Global_303ppd_v02', 'jpg'), maxZoom: 8 };
export const MOON_TILES = {
  label: 'LRO Camera',
  about: "the Lunar Reconnaissance Orbiter's wide-angle camera mosaic (NASA)",
  imagery: { ...LRO_WAC, credit: 'Moon: NASA/GSFC/Arizona State University, LRO WAC mosaic, via NASA Moon Trek' },
  elevation: { url: trek('LRO_LOLA_DEM_Global_128ppd_v04', 'png'), maxZoom: 5, range: [-9130, 10780], dn0: 1, credit: 'Moon terrain: NASA LRO LOLA, via NASA Moon Trek' },
  more: {
    kaguya: trekMap('Moon', 'Kaguya_TCortho_Mosaic_Global_4096ppd', 'png', 10, 'Kaguya', "Japan's Kaguya orbiter's mosaic, the sharpest (about 7 m a pixel at best); the LRO's where it has none", 'JAXA/SELENE, Kaguya Terrain Camera mosaic', { under: [LRO_WAC] }),
    clementine: trekMap('Moon', 'Clem_UVVIS_Mosaic_Global_256ppd_v02', 'png', 6, 'Clementine', "Clementine's mosaic with the Sun high: the bright rays and the dark seas, few shadows", 'NASA/USGS, Clementine UVVIS mosaic', { under: [LRO_WAC], short: { west: 1, east: 0 } }),
    iron: trekMap('Moon', 'Clem_UVVIS_FeO_Clr_Global_152ppd', 'png', 6, 'Iron', "the iron in its soil, from Clementine's colours: blue little, red most", 'NASA/USGS, Clementine iron oxide', { under: [LRO_WAC] }),
    topography: trekMap('Moon', 'LRO_LOLA_ClrShade_Global_256ppd_v06', 'png', 6, 'Topography', 'its heights, coloured from low to high, and shaded', 'NASA LRO LOLA', { short: { west: 1, east: 1 } }),
  },
};

/**
 * The other worlds (bodies.js), as the Moon: NASA Trek's tiles, equirectangular, 2 × 1 at zoom 0. Each:
 * { label (Layers → Imagery's), about, imagery: { url, maxZoom, credit }, elevation: { url, maxZoom, range,
 * dn0, offset, credit } or null }. The heights are Trek's 8-bit grey (alpha 0: none there), linear over
 * `range` (m: from DN `dn0`, 0 or 1, to 255), less `offset` (m: Vesta's are radii); each range fitted
 * against the USGS's own heights (December 2026). Trek has no tiles of Ceres's or Phobos's heights, and
 * Vesta's there are broken (scripts/make-world-tiles.py says how), so those are cut from the USGS's files into the same form, served here (public/data/dem): Vesta's in 16 bits, `low` + `step` × (red × 256 + green), each tile's samples
 * from its one edge to its other (`edges`). The giants (their clouds) are cut from Cassini's maps
 * (public/data/worlds); Uranus and Neptune have none, nearly plain as they are: `plain`. `pictureZoom`: see
 * worldPictures.js. `short`: a map that stops short of longitude 180 (black or white beyond), by so many
 * pixels at its finest zoom on its west and its east edge (worldPictures.js mapTile fills them). Io's heights
 * cover only three quarters of it, Enceladus's aren't released, Europa and Ganymede have none: flat.
 * `more`: the other maps to choose there (Layers → Imagery; WORLD_MAPS, below), by id, each { label, about, url,
 * maxZoom, short, credit }, all Trek's global ones that cover (nearly) the whole of it. Where a map has holes (clear,
 * or black), `under`: the maps showing through them, one under another. `tint`: a grey map's colours, dark to
 * bright ([brightness, '#rrggbb'], ...). `level`: its brightness × the one + the other, to match those under it
 * (fitted where they overlap, December 2026). `clearHoles`: only its clear pixels are holes, black ones
 * being real shadows. `coarse`: a small map of ours for the zooms it has, and where a finer tile
 * can't be had. `paint`: a small map of colours a grey one's multiplied by. worldPictures.js mapTile puts them together.
 */
const own = (body) => (z, x, y) => `${import.meta.env.BASE_URL}data/dem/${body}/${z}/${y}/${x}.webp`;
const clouds = (body) => (z, x, y) => `${import.meta.env.BASE_URL}data/worlds/${body}/${z}/${y}/${x}.webp`;
const RING_CREDITS = {
  saturn: 'Rings: NASA/JPL/Space Science Institute, Cassini ISS (PIA11142, PIA08389) and UVIS occultations, via NASA PDS',
  uranus: 'Rings: NASA/JPL, Voyager 2 radio occultations, via NASA PDS',
  neptune: 'Rings: NASA PDS Ring-Moon Systems Node',
  jupiter: 'Rings: NASA PDS Ring-Moon Systems Node',
};
// Venus's ground by radar is grey; its colour's the Venera landers' orange-yellow light, as NASA's own pictures of it are tinted
const VENUS_TINT = [[0, '#1c0f06'], [70, '#7a4a1e'], [120, '#c98f45'], [175, '#edc777'], [255, '#fff3cf']];
const VENUS_FILL = { url: clouds('venus-fill'), minZoom: 4, maxZoom: 4 }; // (what Magellan never saw, from a coarser map: scripts/make-venus-fill.py)
const VENUS_RADAR = { url: trekBody('Venus')('Venus_Magellan_C3-MDIR_Global_Mosaic_2025m', 'png'), maxZoom: 5, short: { west: 0, east: 3 }, under: [VENUS_FILL] };
const GANYMEDE_JUNO = { url: trekBody('Ganymede')('Ganymede_global_equi_000_359m_Juno', 'png'), maxZoom: 6 };
// Pluto and Charon in colour: from afar, our own small pictures; nearer, the USGS's sharp grey ones, painted from a small map of their colours (both: scripts/make-pluto-tiles.py)
const PLUTO_COLOUR = { url: clouds('pluto'), maxZoom: 3 };
const CHARON_COLOUR = { url: clouds('charon'), maxZoom: 3 };
const paint = (body) => ({ url: clouds(`${body}-paint`), minZoom: 2, maxZoom: 2 });
/** The USGS's map server's `layer` of 'pluto' or 'charon', a tile at a time (its New Horizons maps, 300 m a pixel). */
const usgsPluto = (body, layer) => (z, x, y) => {
  const d = 180 / 2 ** z;
  return `https://planetarymaps.usgs.gov/cgi-bin/mapserv?map=/maps/pluto/${body}_simp_cyl.map&service=WMS&version=1.1.1&request=GetMap&layers=${layer}&styles=&srs=EPSG:4326&bbox=${x * d - 180},${90 - (y + 1) * d},${(x + 1) * d - 180},${90 - y * d}&width=256&height=256&format=image/png&transparent=true`;
};
const TOPOGRAPHY = 'its heights, coloured from low to high, and shaded';
export const WORLD_TILES = {
  // (the Sun's: pictures as they come, no tiles: solar.js, sunGlobe.js)
  sun: { label: SOLAR_MAPS.default.label, about: SOLAR_MAPS.default.about, imagery: SOLAR_MAPS.default, more: Object.fromEntries(Object.entries(SOLAR_MAPS).filter(([id]) => id !== 'default')), elevation: null },
  moon: MOON_TILES,
  mercury: {
    label: 'MESSENGER',
    about: "MESSENGER's monochrome basemap (NASA / JHU APL)",
    imagery: { url: trekBody('Mercury')('Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m', 'jpg'), maxZoom: 7, credit: 'Mercury: NASA/JHU APL/Carnegie Institution, MESSENGER MDIS basemap, via NASA Mercury Trek' },
    elevation: { url: trekBody('Mercury')('Mercury_Messenger_USGS_DEM_Global_665m_v2', 'png'), maxZoom: 5, range: [-10824, 8978], dn0: 0, credit: 'Mercury terrain: USGS, from MESSENGER stereo images, via NASA Mercury Trek' },
    more: {
      colour: trekMap('Mercury', 'Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m', 'jpg', 6, 'Colour', "MESSENGER's colour basemap (three of its filters, two of them infrared)", 'NASA/JHU APL/Carnegie Institution, MESSENGER MDIS colour basemap', { short: { west: 0, east: 7 } }),
      enhanced: trekMap('Mercury', 'Mercury_MESSENGER_MDIS_Basemap_EnhancedColor_Mosaic_Global_665m', 'jpg', 6, 'Enhanced Colour', "MESSENGER's enhanced colour: what the rocks are made of, brought out", 'NASA/JHU APL/Carnegie Institution, MESSENGER MDIS enhanced colour', { short: { west: 0, east: 5 } }),
      highSun: trekMap('Mercury', 'Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_166m', 'jpg', 7, 'High Sun', "MESSENGER's basemap with the Sun high: bright rays and dark ground, few shadows", 'NASA/JHU APL/Carnegie Institution, MESSENGER MDIS low-incidence basemap'),
      topography: trekMap('Mercury', 'Mercury_Messenger_USGS_DEM_665m_v2_HillshadeColor', 'png', 5, 'Topography', TOPOGRAPHY, 'USGS, from MESSENGER stereo images', { short: { west: 2, east: 1 } }),
    },
  },
  venus: {
    label: 'Magellan Radar',
    about: "Magellan's radar mosaic (NASA/JPL), the ground through the clouds: tinted, and the 7% it never saw filled from a coarser map",
    imagery: { ...VENUS_RADAR, tint: VENUS_TINT, credit: 'Venus: NASA/JPL, Magellan radar mosaic (tinted; its gaps filled from a coarser one), via NASA Venus Trek' },
    elevation: { url: trekBody('Venus')('Venus_Magellan_Topography_Global_4641m_gapfilled_v02', 'png'), maxZoom: 4, range: [-2865, 11382], dn0: 0, credit: 'Venus terrain: NASA/JPL, Magellan altimetry, via NASA Venus Trek' },
    more: {
      radar75: trekMap('Venus', 'Venus_Magellan_LeftLook_mosaic_global_75m', 'png', 10, 'Magellan Radar, 75 m', "Magellan's sharpest radar mosaic (NASA/JPL / USGS), tinted; where it has none, the coarser one", 'NASA/JPL/USGS, Magellan left-look radar mosaic (tinted)', { under: [VENUS_RADAR], level: [1.264, -2.1], tint: VENUS_TINT }),
      orange: trekMap('Venus', 'Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m', 'png', 4, 'NASA False Colour', "NASA's own colouring of Magellan's radar mosaic, its gaps filled", 'NASA/JPL, Magellan radar mosaic, coloured'),
      topography: trekMap('Venus', 'Venus_Magellan_ClrHillshade_Global_4641m_gapfilled_v02', 'png', 4, 'Topography', TOPOGRAPHY, 'NASA/JPL, Magellan altimetry'),
    },
  },
  mars: {
    label: 'Viking Colour',
    about: "the Viking orbiters' colour mosaic (NASA / USGS)",
    imagery: { url: trekBody('Mars')('Mars_Viking_MDIM21_ClrMosaic_global_232m', 'jpg'), maxZoom: 7, credit: 'Mars: NASA/USGS, Viking MDIM 2.1 colour mosaic, via NASA Mars Trek' },
    elevation: { url: trekBody('Mars')('Mars_MGS_MOLA_DEM_mosaic_global_463m_8', 'png'), maxZoom: 5, range: [-8201, 21241], dn0: 0, credit: 'Mars terrain: NASA/GSFC, MGS MOLA, via NASA Mars Trek' },
    more: {
      infrared: trekMap('Mars', 'THEMIS_DayIR_ControlledMosaics_100m_v2_oct2018', 'png', 9, 'THEMIS Infrared', "Mars Odyssey's daytime infrared mosaic, 100 m a pixel; Viking's colour nearer the poles, where it has none", 'NASA/JPL/ASU/USGS, Mars Odyssey THEMIS daytime infrared', { under: [{ url: trekBody('Mars')('Mars_Viking_MDIM21_ClrMosaic_global_232m', 'jpg'), maxZoom: 7 }] }),
      topography: trekMap('Mars', 'Mars_MGS_MOLA_ClrShade_merge_global_463m', 'jpg', 6, 'Topography', TOPOGRAPHY, 'NASA/GSFC, MGS MOLA'),
    },
  },
  phobos: {
    label: 'Viking',
    about: "the Viking orbiters' mosaic (NASA / DLR)",
    imagery: { url: trekBody('Phobos')('Phobos_Viking_Mosaic_40ppd_DLRcontrol', 'jpg'), maxZoom: 5, credit: 'Phobos: NASA/DLR, Viking mosaic, via NASA Phobos Trek' },
    elevation: { url: own('phobos'), maxZoom: 0, range: [-2928, 2917], dn0: 0, credit: 'Phobos terrain: ESA/DLR/FU Berlin, Mars Express HRSC, via USGS' },
    more: {
      marsExpress: trekMap('Phobos', 'Base_Orthomosaik_MExLab', 'png', 5, 'Mars Express', "the Mars Express orbiter's mosaic (ESA / DLR / MIIGAiK)", 'ESA/DLR/MIIGAiK, Mars Express mosaic', { short: { west: 1, east: 2 } }),
    },
  },
  vesta: {
    label: 'Dawn',
    about: "Dawn's colour mosaic (NASA / DLR)",
    imagery: { url: trekBody('Vesta')('Vesta_Dawn_HAMO_TrueClr_DLR_global_74ppd_IAU', 'jpg'), maxZoom: 6, short: { west: 29, east: 21 }, credit: 'Vesta: NASA/JPL-Caltech/DLR, Dawn framing camera, via NASA Vesta Trek' },
    elevation: { url: own('vesta'), maxZoom: 3, range: [211956, 292978], low: 211000, step: 5, edges: true, offset: 262700, credit: 'Vesta terrain: NASA/JPL-Caltech/DLR, Dawn, via USGS' },
    more: {
      low: trekMap('Vesta', 'VestaHAMOLAMOBlend.eq', 'png', 7, 'Dawn, Low Orbit', "Dawn's sharpest mosaic, from its low orbit; the far north in winter's dark", 'NASA/JPL-Caltech/DLR, Dawn low-altitude mosaic'),
      minerals: trekMap('Vesta', 'Vesta_Dawn_HAMO_MinRatio_DLR_global_74ppd_IAU', 'png', 6, 'Minerals', "Dawn's colour ratios: each hue another mix of minerals", 'NASA/JPL-Caltech/DLR, Dawn colour ratios', { short: { west: 25, east: 19 } }),
      geology: trekMap('Vesta', 'Vesta_Dawn_Geology_Global_32ppd_IAU', 'jpg', 4, 'Geology', 'the geological map from Dawn, a colour for each kind of ground', 'NASA, geological map from Dawn'),
      topography: trekMap('Vesta', 'Vesta_Dawn_HAMO_ClrShade_DLR_Global_48ppd', 'png', 5, 'Topography', TOPOGRAPHY, 'NASA/JPL-Caltech/DLR, Dawn', { short: { west: 1, east: 0 } }),
    },
  },
  ceres: {
    label: 'Dawn',
    about: "Dawn's mosaic (NASA / DLR)",
    imagery: { url: trekBody('Ceres')('Ceres_Dawn_FC_DLR_global_59ppd_Feb2016', 'jpg'), maxZoom: 5, short: { west: 0, east: 21 }, credit: 'Ceres: NASA/JPL-Caltech/DLR, Dawn framing camera, via NASA Ceres Trek' },
    elevation: { url: own('ceres'), maxZoom: 2, range: [-27950, 17011], dn0: 0, credit: 'Ceres terrain: NASA/JPL-Caltech/DLR, Dawn, via USGS' },
    more: {
      low: trekMap('Ceres', 'CE_LAMO_G_00N_180E_EQU_CLR_scale.eq', 'jpg', 7, 'Dawn, Low Orbit', "Dawn's sharpest mosaic, from its low orbit", 'NASA/JPL-Caltech/DLR, Dawn low-altitude mosaic'),
      topography: trekMap('Ceres', 'Ceres_Dawn_FC_HAMO_ClrShade_DLR_Global_60ppd_Oct2016', 'jpg', 5, 'Topography', TOPOGRAPHY, 'NASA/JPL-Caltech/DLR, Dawn', { short: { west: 0, east: 14 } }),
    },
  },
  io: {
    label: 'Galileo & Voyager',
    about: 'Galileo and Voyager colour mosaic (NASA / USGS)',
    imagery: { url: trekBody('Io')('Io_GalileoSSI_Voyager_Global_Mosaic_ClrMerge_1km', 'png'), maxZoom: 4, credit: 'Io: NASA/JPL/USGS, Galileo and Voyager mosaic, via NASA Io Trek' },
    elevation: null,
    more: {
      galileo: trekMap('Io', 'Io_Galileo_SSI_Global_Mosaic_ClrMerge_1km', 'png', 4, 'Galileo Only', "Galileo's colour mosaic alone: blurred where Voyager saw better", 'NASA/JPL/USGS, Galileo colour mosaic'),
      grey: trekMap('Io', 'Io_GalileoSSI_Voyager_Global_Mosaic_1km', 'png', 4, 'Black & White', 'the Galileo and Voyager mosaic without its colour', 'NASA/JPL/USGS, Galileo and Voyager mosaic'),
    },
  },
  europa: {
    label: 'Galileo & Voyager',
    about: 'Galileo and Voyager mosaic (NASA / USGS)',
    imagery: { url: trekBody('Europa')('Europa_Voyager_GalileoSSI_global_mosaic_500m', 'png'), maxZoom: 5, credit: 'Europa: NASA/JPL/USGS, Galileo and Voyager mosaic, via NASA Europa Trek' },
    elevation: null,
    more: {
      colour: trekMap('Europa', '20150218_europa_global_map_20000x10000', 'png', 5, 'Colour', 'Galileo and Voyager images, coloured', 'NASA/JPL, Galileo and Voyager colour map'),
      blend: trekMap('Europa', 'Europa_Voyager_Galileo_Blend_ColorMosaic', 'png', 4, 'Colour, Blended', 'Galileo and Voyager colour mosaic, brighter and coarser', 'NASA/JPL, Galileo and Voyager colour blend'),
    },
  },
  ganymede: {
    label: 'Galileo & Voyager',
    about: 'Galileo and Voyager colour mosaic (NASA / USGS)',
    imagery: { url: trekBody('Ganymede')('Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m', 'png'), maxZoom: 4, under: [GANYMEDE_JUNO], credit: 'Ganymede: NASA/JPL/USGS, Galileo and Voyager mosaic, via NASA Ganymede Trek' },
    elevation: null,
    more: {
      juno: trekMap('Ganymede', 'Ganymede_global_equi_000_359m_Juno', 'png', 6, 'With Juno, 359 m', 'the sharpest mosaic: Voyager, Galileo and Juno, black and white', 'NASA/JPL, Voyager, Galileo and Juno mosaic'),
    },
  },
  enceladus: {
    label: 'Cassini',
    about: "Cassini's mosaic (NASA/JPL/Space Science Institute)",
    imagery: { url: trekBody('Enceladus')('Enceladus_Cassini_mosaic_global_110m', 'jpg'), maxZoom: 5, credit: 'Enceladus: NASA/JPL/Space Science Institute, Cassini mosaic, via NASA Enceladus Trek' },
    elevation: null,
    more: {
      enhanced: trekMap('Enceladus', 'Enceladus_cyl_KH', 'jpg', 5, 'Enhanced Colour', "Cassini's infrared, green and ultraviolet as colour: the fresh ice of the tiger stripes blue-green", 'NASA/JPL/Space Science Institute, Cassini enhanced colour', { short: { west: 1, east: 0 } }),
      topography: trekMap('Enceladus', 'Cassini_ISS_ClrHillshade_375m_Global', 'png', 3, 'Topography', 'its heights, coloured from low to high, and shaded (only the picture: the ground here is smooth)', 'NASA/JPL/Space Science Institute, Cassini topography'),
    },
  },
  jupiter: {
    label: 'Cassini',
    about: "Cassini's colour map of its clouds in December 2000 (NASA/JPL/Space Science Institute)",
    imagery: { url: clouds('jupiter'), maxZoom: 3, credit: 'Jupiter: NASA/JPL/Space Science Institute, Cassini map PIA07782' },
    elevation: null,
    pictureZoom: 2,
  },
  saturn: {
    label: 'Cassini',
    about: "Cassini's colour map of its clouds in August 2011 (NASA/JPL/Space Science Institute), the bands its rings hid filled in",
    imagery: { url: clouds('saturn'), maxZoom: 3, credit: 'Saturn: NASA/JPL/Space Science Institute, Cassini ISS global map, via NASA PDS' },
    elevation: null,
    pictureZoom: 2,
  },
  pluto: {
    label: 'New Horizons',
    about: "New Horizons' mosaic, in its own cameras' colours, a little stronger: sharp on the side it flew by; the far south, dark that year, never seen (filled in plain)",
    imagery: { url: usgsPluto('pluto', 'NEWHORIZONS_PLUTO_MOSAIC'), maxZoom: 6, clearHoles: true, coarse: PLUTO_COLOUR, under: [PLUTO_COLOUR], paint: paint('pluto'), credit: 'Pluto: NASA/JHU APL/SwRI, New Horizons LORRI and MVIC mosaics, via USGS and NASA PDS (the unseen south filled in)' },
    elevation: { url: own('pluto'), maxZoom: 4, range: [-4101, 6491], low: -6000, step: 10, edges: true, credit: 'Pluto terrain: NASA/JHU APL/SwRI/LPI, New Horizons stereo images, via USGS (its far side unmeasured: smooth)' },
    more: {
      grey: { label: 'Black & White, 300 m', about: "New Horizons' mosaic at its sharpest, without colour", url: usgsPluto('pluto', 'NEWHORIZONS_PLUTO_MOSAIC'), maxZoom: 6, clearHoles: true, under: [PLUTO_COLOUR], tint: [[0, '#000000'], [255, '#ffffff']], credit: 'Pluto: NASA/JHU APL/SwRI, New Horizons LORRI and MVIC mosaic, via USGS' },
      topography: { label: 'Topography', about: `${TOPOGRAPHY}; the picture where they weren't measured`, url: usgsPluto('pluto', 'NEWHORIZONS_PLUTO_ClrSHADE'), maxZoom: 6, under: [PLUTO_COLOUR], credit: 'Pluto: NASA/JHU APL/SwRI/LPI, New Horizons stereo images, via USGS' },
    },
  },
  charon: {
    label: 'New Horizons',
    about: "New Horizons' mosaic, in its own cameras' colours, a little stronger: sharp on the side it flew by, which faces Pluto; the far south, dark that year, never seen (filled in plain)",
    imagery: { url: usgsPluto('charon', 'NEWHORIZONS_CHARON_MOSAIC'), maxZoom: 5, clearHoles: true, coarse: CHARON_COLOUR, under: [CHARON_COLOUR], paint: paint('charon'), credit: 'Charon: NASA/JHU APL/SwRI, New Horizons LORRI and MVIC mosaics, via USGS and NASA PDS (the unseen south filled in)' },
    elevation: { url: own('charon'), maxZoom: 3, range: [-14126, 6899], low: -16000, step: 10, edges: true, credit: 'Charon terrain: NASA/JHU APL/SwRI/LPI, New Horizons stereo images, via USGS (its far side unmeasured: smooth)' },
    more: {
      grey: { label: 'Black & White, 300 m', about: "New Horizons' mosaic at its sharpest, without colour", url: usgsPluto('charon', 'NEWHORIZONS_CHARON_MOSAIC'), maxZoom: 5, clearHoles: true, under: [CHARON_COLOUR], tint: [[0, '#000000'], [255, '#ffffff']], credit: 'Charon: NASA/JHU APL/SwRI, New Horizons LORRI and MVIC mosaic, via USGS' },
      topography: { label: 'Topography', about: `${TOPOGRAPHY}; the picture where they weren't measured`, url: usgsPluto('charon', 'NEWHORIZONS_CHARON_ClrSHADE'), maxZoom: 5, under: [CHARON_COLOUR], credit: 'Charon: NASA/JHU APL/SwRI/LPI, New Horizons stereo images, via USGS' },
    },
  },
  uranus: { label: 'Plain Colour', about: 'no map of its clouds, nearly plain as they are: its colour', plain: true, imagery: { url: () => `${import.meta.env.BASE_URL}data/worlds/uranus/plain.png`, maxZoom: 0, credit: null }, elevation: null },
  neptune: { label: 'Plain Colour', about: 'no map of its clouds, nearly plain as they are: its colour', plain: true, imagery: { url: () => `${import.meta.env.BASE_URL}data/worlds/neptune/plain.png`, maxZoom: 0, credit: null }, elevation: null },
};

/** Each world's maps to choose (Layers → Imagery there): id -> { id -> { label, about, url, maxZoom, ... } }, its usual one, 'default', first. */
export const WORLD_MAPS = Object.fromEntries(Object.entries(WORLD_TILES).map(([id, { label, about, imagery, more }]) => [id, { default: { label, about, ...imagery }, ...more }]));
/** World `id`'s map as chosen (`chosen`: { world -> map id }), or its usual one. */
export const worldMap = (id, chosen) => WORLD_MAPS[id]?.[chosen?.[id]] ?? WORLD_MAPS[id]?.default;

const hips = (base, ext) => (order, pix) => `https://${base}/Norder${order}/Dir${Math.floor(pix / 10000) * 10000}/Npix${pix}.${ext}`;
const cds = (path, ext = 'jpg') => hips(`alasky.cds.unistra.fr/${path}`, ext);
/**
 * Layers → Sky Map: the whole sky, as the stars behind everything. `milkyWay` (called Off, but in Space) is the skybox kept here
 * (public/img/skybox.jpg); the others are HiPS tiles (skyMap.js), live, no key: { label, about, url(order, pix),
 * maxOrder, tilePx (a tile's picture's side), galactic (its frame; else J2000's equator), level ([its darkest,
 * taken as black, its brightness times], linear), credit }.
 */
export const SKY_MAPS = {
  milkyWay: { label: 'Milky Way', about: "ESO's panorama of the Milky Way by Serge Brunier, tinted blue (kept with the app)", credit: 'Sky: ESO/S. Brunier (CC BY 4.0), recoloured' },
  dss: { label: 'DSS2 Colour', about: 'photographs from the Palomar and Siding Spring telescopes: visible light', url: cds('DSS/DSSColor'), maxOrder: 9, tilePx: 512, credit: 'Sky: Digitized Sky Survey, STScI/NASA, coloured by CDS' },
  gaia: { label: 'Gaia Stars', about: "ESA's Gaia: the light of the stars it measured, in their colours", url: hips('skies.esac.esa.int/Gaia/dr4/RGB', 'png'), maxOrder: 8, tilePx: 512, galactic: true, credit: 'Sky: ESA/Gaia/DPAC, S. Moreira, A. Moitinho (CC BY-SA 3.0 IGO)' },
  twoMass: { label: '2MASS Near Infrared', about: 'near infrared light, which comes through much of the dust', url: cds('2MASS/Color'), maxOrder: 9, tilePx: 512, credit: 'Sky: 2MASS, University of Massachusetts & IPAC/Caltech, via CDS' },
  wise: { label: 'WISE Infrared', about: "NASA's WISE: infrared light, warm dust glowing red", url: cds('AllWISE/RGB-W4-W2-W1'), maxOrder: 8, tilePx: 512, level: [0, 1.8], credit: 'Sky: AllWISE, IPAC/NASA, via CDS' },
  hydrogen: { label: 'Hydrogen Glow', about: 'the light of glowing hydrogen (H-alpha) alone, in grey: the great nebulae', url: cds('FinkbeinerHalpha'), maxOrder: 3, tilePx: 128, galactic: true, credit: 'Sky: D. Finkbeiner (2003), H-alpha composite, via CDS' },
  planck: { label: 'Planck Dust', about: "ESA's Planck: microwaves from the galaxy's cold dust", url: cds('PLANCK/R2/HFI_Color_353_545_857'), maxOrder: 3, tilePx: 256, galactic: true, credit: 'Sky: ESA/Planck, via CDS' },
  cmb: { label: 'Microwave Background', about: "the cosmic microwave background (CMB), the oldest light there is, as ESA's Planck mapped it: a hair cooler (blue) or warmer (red) from place to place", url: cds('PLANCK/R2/COM_CMB_IQU-smica-field-Int_2048_R2.00', 'png'), maxOrder: 3, tilePx: 256, galactic: true, heat: true, credit: 'Sky: ESA/Planck (SMICA, 2015), via CDS' },
  fermi: { label: 'Fermi Gamma Rays', about: "NASA's Fermi: gamma rays, from pulsars and distant galaxies' black holes", url: cds('Fermi/Color'), maxOrder: 3, tilePx: 512, credit: 'Sky: NASA/Fermi, SkyView/HEASARC, via CDS' },
};

/** Is sky map `id` one of the surveys? (Not the skybox's own: Layers → Sky Map: Off, where Display → Background says what's behind.) */
export const skyMapOn = (id) => Boolean(SKY_MAPS[id]?.url);

/** Layers → Buildings: OpenStreetMap's buildings, from OpenFreeMap's vector tiles (OpenMapTiles' schema; no key). Its TileJSON names the current build's tiles. */
export const BUILDINGS = {
  tilejson: 'https://tiles.openfreemap.org/planet',
  zoom: 14, // (the finest: the building layer is at 13 and 14 only)
  credit: 'Buildings: OpenFreeMap © OpenMapTiles, © OpenStreetMap contributors',
};

export const CLOUDS = {
  // NOAA's Global Mosaic of Geostationary Satellite Imagery (GOES, Meteosat, Himawari), longwave
  // infrared, hourly: one world image (latitude / longitude), brighter where colder (see the tile worker's clouds)
  url: (width) =>
    `https://nowcoast.noaa.gov/geoserver/satellite/wms?service=WMS&version=1.3.0&request=GetMap&layers=global_longwave_imagery_mosaic&styles=&crs=EPSG:4326&bbox=-90,-180,90,180&width=${width}&height=${width / 2}&format=image/png&transparent=true`,
  // ...and its visible mosaic, the same size (grey brightness; dark at night): by day, low cloud and fine detail
  visUrl: (width) =>
    `https://nowcoast.noaa.gov/geoserver/satellite/wms?service=WMS&version=1.3.0&request=GetMap&layers=global_visible_imagery_mosaic&styles=&crs=EPSG:4326&bbox=-90,-180,90,180&width=${width}&height=${width / 2}&format=image/png&transparent=true`,
  refreshS: 1200, // asked again this often (a new mosaic each hour)
  credit: 'Clouds: NOAA GMGSI infrared and visible (GOES, Meteosat, Himawari) via nowCOAST, NASA GIBS (GOES, Himawari), EUMETSAT (Meteosat MTG)',
};

/**
 * Layers → Clouds, in detail round the viewer: one geostationary satellite's
 * own infrared (1 to 2 km, every 10 minutes), whichever's nearest overhead
 * there (`lon`: the longitude it hangs over). Each WMS image, `url(bbox, w,
 * h)` (bbox [south, west, north, east], degrees), is turned into temperatures
 * in the tile worker: GIBS's by its palette (`colormap`), Meteosat's grey
 * linearly (`grey`: K = a + b × grey, fitted against GOES-East where both see).
 * `bounds`: [south, west, north, east] the service covers (else the world).
 * `timed`: asked for a time (`url`'s fourth argument, ISO), one for every
 * piece of the patch: GIBS's latest isn't always the same from one request to
 * the next. Its images are out some 40 minutes after they're taken.
 * `vis`: the satellite's visible (red) channel, asked as `url` is, where
 * there's one (by day: low cloud and fine detail; Meteosat's comes back black).
 */
const gibsWms = (layer) => (bbox, w, h, time) =>
  `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=EPSG:4326&FORMAT=image/png&STYLES=&LAYERS=${layer}&BBOX=${bbox.join(',')}&WIDTH=${w}&HEIGHT=${h}&TIME=${time}`;
const GIBS_IR_COLORMAP = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml';
export const CLOUD_DETAIL = {
  refreshS: 600,
  sources: [
    { id: 'goesWest', lon: -137.2, url: gibsWms('GOES-West_ABI_Band13_Clean_Infrared'), vis: gibsWms('GOES-West_ABI_Band2_Red_Visible_1km'), colormap: GIBS_IR_COLORMAP, timed: true },
    { id: 'goesEast', lon: -75.2, url: gibsWms('GOES-East_ABI_Band13_Clean_Infrared'), vis: gibsWms('GOES-East_ABI_Band2_Red_Visible_1km'), colormap: GIBS_IR_COLORMAP, timed: true },
    {
      id: 'mtg',
      lon: 0,
      url: (bbox, w, h) =>
        `https://view.eumetsat.int/geoserver/wms?service=WMS&version=1.3.0&request=GetMap&crs=EPSG:4326&format=image/png&layers=mtg_fd:ir105_hrfi&styles=mtg_fd_ir105_hrfi_grayscale&bbox=${bbox.join(',')}&width=${w}&height=${h}`,
      grey: [302.45, -0.413],
      bounds: [-70, -70, 70, 70],
    },
    { id: 'himawari', lon: 140.7, url: gibsWms('Himawari_AHI_Band13_Clean_Infrared'), vis: gibsWms('Himawari_AHI_Band3_Red_Visible_1km'), colormap: GIBS_IR_COLORMAP, timed: true },
  ],
};

/**
 * Layers → Wind: NOAA's GFS forecast (the analysis and its 3-hourly steps, four
 * runs a day) from its public bucket on AWS, which allows byte ranges from any
 * page: each field's range is read from the run's .idx file. `levels`: the
 * 10 m wind and pressure levels (hPa) with their standard heights (m).
 */
export const WIND = {
  bucket: 'https://noaa-gfs-bdp-pds.s3.amazonaws.com',
  levels: [
    { name: '10 m above ground', heightM: 0 },
    { name: '925 mb', hPa: 925 },
    { name: '850 mb', hPa: 850 },
    { name: '700 mb', hPa: 700 },
    { name: '500 mb', hPa: 500 },
    { name: '300 mb', hPa: 300 },
    { name: '250 mb', hPa: 250 },
    { name: '200 mb', hPa: 200 },
  ],
  refreshS: 1800,
  credit: 'Wind: NOAA GFS via AWS Open Data',
};

/** Layers → Precipitation: GFS's rain and snow at the hour, from the same bucket and run as the wind (see tileWorker.js rain). */
export const RAIN = {
  bucket: WIND.bucket,
  refreshS: 1800,
  credit: 'Precipitation: NOAA GFS via AWS Open Data',
};

/** Layers → Auroras: NOAA's OVATION model's forecast, half an hour to an hour and a half ahead, made again every few minutes (see aurora.js). */
export const AURORA = {
  url: 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json',
  refreshS: 300,
  retryS: 120,
  credit: 'Auroras: NOAA Space Weather Prediction Center (OVATION)',
};

/** Layers → Magnetic Field: the International Geomagnetic Reference Field, its 14th edition: its coefficients, 1900 to 2030 (see magneticField.js). */
export const MAGNETIC = {
  offered: false, // (true brings the layer back: its toggle in Layers, and a saved On)
  url: 'https://www.ngdc.noaa.gov/IAGA/vmod/coeffs/igrf14coeffs.txt',
  retryS: 60,
  credit: 'Magnetic field: IGRF-14 (IAGA), via NOAA NCEI',
};

/** Layers → Country Borders: Natural Earth's 1:10m countries, as TopoJSON (world-atlas); the borders are the arcs two countries share. */
export const BORDERS = {
  url: 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-10m.json',
  credit: 'Borders: Natural Earth',
};

/** The countries' flags beside their names (Location Markers): Twemoji's, as a font (public/fonts). */
const FLAGS_CREDIT = 'Flags: Twemoji (CC BY 4.0)';
const STORMS_CREDIT = 'Storms: GDACS (UN, European Commission)';

/** A credit line "Name: who" (or "Name © who") as a well's row: [name, who, 0 (as many lines as it takes)]. */
export const creditRow = (credit) => {
  const m = /^([A-Z][\w ,]*?)(?:: | (?=©))(.*)$/.exec(credit);
  return m ? [m[1], m[2], 0] : ['Data', credit, 0];
};

/**
 * Who to credit for what's showing (each source's own credit line), as the
 * rows of the credits' well at Options' foot: [name, who, 0]. `extra`: more
 * credit lines, after them (the address lookup's).
 */
export function credits(imagery, terrain, clouds = false, nightLights = false, buildings = false, markers = false, wind = false, borders = false, rain = false, extra = []) {
  const source = IMAGERY[imagery];
  // (the imagery's credit names no part of its own, or "Imagery ©" / "Map ©": named here)
  const base = source ? [[source.group === 'map' ? 'Map' : 'Imagery', source.credit.replace(/^(Imagery|Map) (?=©)/, ''), 0]] : [];
  // (Buildings and Location Markers: both OpenFreeMap's tiles, one credit)
  const openFreeMap = buildings || markers ? BUILDINGS.credit.replace(/^Buildings/, buildings && markers ? 'Buildings, markers' : buildings ? 'Buildings' : 'Markers') : null;
  const lines = [terrain ? ELEVATION.credit : null, openFreeMap, markers ? FLAGS_CREDIT : null, markers ? STORMS_CREDIT : null, borders ? BORDERS.credit : null, clouds ? CLOUDS.credit : null, wind && rain ? WIND.credit.replace(/^Wind/, 'Wind, precipitation') : wind ? WIND.credit : rain ? RAIN.credit : null, nightLights && imagery !== 'blackmarble' ? NIGHT_LIGHTS.credit : null, ...extra];
  return [...base, ...lines.filter(Boolean).map(creditRow)];
}

/** At the Moon: its imagery's credit, its terrain's, and the Earth's in its sky (NASA's Blue and Black Marble, from GIBS). */
export function worldCredits(id, name, terrain, markers, chosen) {
  const tiles = WORLD_TILES[id];
  const { credit } = worldMap(id, chosen);
  return [credit ? creditRow(credit) : null, RING_CREDITS[id] ? creditRow(RING_CREDITS[id]) : null, terrain && tiles.elevation ? creditRow(tiles.elevation.credit) : null, id === 'sun' ? creditRow('Sunspot regions, features, flares, solar wind: NOAA SWPC') : markers && !RING_CREDITS[id] ? creditRow(`${name} names: IAU / USGS Gazetteer of Planetary Nomenclature`) : null, creditRow('The Earth: NASA Blue Marble and Black Marble, via NASA GIBS')].filter(Boolean);
}

const dateCache = new Map(); // `${source}/${zoom}/${lat}/${lon}` (rounded) -> Promise<string | null>

/**
 * When `imagery`'s data at (lat, lon) (degrees), shown at `zoom`, is from: a
 * fixed date, or (Esri's photos) asked of its citations: the photo there at
 * that zoom, "22 Feb 2025 (Vantor Vivid Advanced, 0.34 m)". Null if unknown.
 */
export function imageryDate(imagery, lat, lon, zoom) {
  const source = IMAGERY[imagery];
  if (!source) return Promise.resolve(null);
  if (!source.citations) return Promise.resolve(source.date ?? null);
  const key = `${imagery}/${zoom}/${lat.toFixed(2)}/${lon.toFixed(2)}`;
  let entry = dateCache.get(key);
  if (!entry) {
    const url = `${source.citations}/query?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE,SRC_RES,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel&returnGeometry=false&f=json`;
    entry = fetch(url, { credentials: 'omit' })
      .then((r) => r.json())
      .then((json) => {
        const at = (json.features ?? []).map((f) => f.attributes).filter((a) => a.MinMapLevel <= zoom && zoom <= a.MaxMapLevel);
        const a = at.sort((p, q) => q.MinMapLevel - p.MinMapLevel)[0];
        if (!a) return null;
        const what = [a.NICE_DESC, a.NICE_NAME].filter(Boolean).join(' ');
        const res = a.SRC_RES ? `${a.SRC_RES} m` : '';
        const detail = [what, res].filter(Boolean).join(', ');
        return a.SRC_DATE ? `${formatDate(a.SRC_DATE)}${detail ? ` (${detail})` : ''}` : detail || null;
      })
      .catch(() => {
        dateCache.delete(key); // (asked again later)
        return null;
      });
    dateCache.set(key, entry);
  }
  return entry;
}

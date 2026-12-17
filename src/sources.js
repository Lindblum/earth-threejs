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
  esri: { label: 'Esri Satellite', group: 'photo', url: esri('World_Imagery'), maxZoom: 19, credit: `Imagery © ${ESRI_CREDIT}`, citations: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/4' },
  clarity: {
    label: 'Esri Clarity',
    group: 'photo',
    url: (z, x, y) => `https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`,
    maxZoom: 19,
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

/** Map → Night Lights: NASA's Black Marble 2016 (VIIRS, cloud-free, 500 m), glowing on the night side over any imagery (see tileMaterial.js). */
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
const trek = (layer, ext) => (z, x, y) => `https://trek.nasa.gov/tiles/Moon/EQ/${layer}/1.0.0/default/default028mm/${z}/${y}/${x}.${ext}`;
export const MOON_TILES = {
  imagery: { url: trek('LRO_WAC_Mosaic_Global_303ppd_v02', 'jpg'), maxZoom: 8, credit: 'Moon: NASA/GSFC/Arizona State University, LRO WAC mosaic, via NASA Moon Trek' },
  elevation: { url: trek('LRO_LOLA_DEM_Global_128ppd_v04', 'png'), maxZoom: 5, credit: 'Moon terrain: NASA LRO LOLA, via NASA Moon Trek' },
};

/** Map → Buildings: OpenStreetMap's buildings, from OpenFreeMap's vector tiles (OpenMapTiles' schema; no key). Its TileJSON names the current build's tiles. */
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
 * Map → Clouds, in detail round the viewer: one geostationary satellite's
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
 * Map → Wind: NOAA's GFS forecast (the analysis and its 3-hourly steps, four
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

/** Map → Precipitation: GFS's rain and snow at the hour, from the same bucket and run as the wind (see tileWorker.js rain). */
export const RAIN = {
  bucket: WIND.bucket,
  refreshS: 1800,
  credit: 'Precipitation: NOAA GFS via AWS Open Data',
};

/** Map → Country Borders: Natural Earth's 1:10m countries, as TopoJSON (world-atlas); the borders are the arcs two countries share. */
export const BORDERS = {
  url: 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-10m.json',
  credit: 'Borders: Natural Earth',
};

/** The countries' flags beside their names (Location Markers): Twemoji's, as a font (public/fonts). */
const FLAGS_CREDIT = 'Flags: Twemoji (CC BY 4.0)';
const STORMS_CREDIT = 'Storms: GDACS (UN, European Commission)';

/** A credit line "Name: who" (or "Name © who") as a well's row: [name, who, 0 (as many lines as it takes)]. */
const creditRow = (credit) => {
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
export function moonCredits(terrain, markers) {
  return [creditRow(MOON_TILES.imagery.credit), terrain ? creditRow(MOON_TILES.elevation.credit) : null, markers ? creditRow('Moon names: IAU / USGS Gazetteer of Planetary Nomenclature') : null, creditRow('The Earth: NASA Blue Marble and Black Marble, via NASA GIBS')].filter(Boolean);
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

# Earth

A globe you can hold: satellite imagery on real terrain, streamed in tiles that get finer as you come closer, on a desktop, in stereo 3D or in WebXR. It starts near you at 1:1,000 (a city fits in a room). In XR, hold the world with both hands to scale it from a 60 cm globe up to ten times real size.

Built with [three.js](https://threejs.org), React, [@react-three/fiber](https://r3f.docs.pmnd.rs), [@react-three/xr](https://pmndrs.github.io/xr/) and Vite. It began as a copy of physics-sandbox-threejs, which supplied the XR shell, panels and views.

## Run

```sh
npm install
npm run dev        # http://localhost:5177, with a Quest 3 emulator
npm run dev:xr     # HTTPS on your LAN, for a headset or phone
npm run build      # static site in dist/
npm run preview    # the build, on http://localhost:5277
```

## Data (free, no keys)

| What | Source |
| --- | --- |
| Photos | Esri World Imagery and Clarity (to zoom 19), USGS NAIP (US), EOX Sentinel-2 cloudless, NASA GIBS (daily VIIRS / MODIS, Blue Marble, Black Marble) |
| Maps | OpenStreetMap, Esri Streets / Topo / Ocean / Physical, National Geographic, OpenTopoMap, USGS Topo |
| Imagery dates | Esri's citations service, shown under the location |
| Night Lights | NASA [Black Marble](https://earthobservatory.nasa.gov/features/NightLights) 2016 (VIIRS, cloud-free annual composite, 500 m) via [GIBS](https://gibs.earthdata.nasa.gov), to zoom 8: on each tile, lit from just after sunset |
| Clouds | NOAA GMGSI infrared mosaic via [nowCOAST](https://nowcoast.noaa.gov), hourly, for the world; round you, finer (1 to 2 km, every 10 minutes), the nearest geostationary satellite's own infrared: GOES-East, GOES-West and Himawari via [GIBS](https://gibs.earthdata.nasa.gov), Meteosat MTG via [EUMETSAT](https://view.eumetsat.int). Cloud-top heights from infrared temperature, drawn as stacked shells |
| Wind | NOAA [GFS](https://registry.opendata.aws/noaa-gfs-bdp-pds/) on AWS (0.5°, 1° on headsets; the latest run, the hour nearest now; with its temperatures, for the colour), read field by field with byte ranges and decoded in the tile worker (`src/grib2.js`) |
| Precipitation | NOAA GFS, as the wind: its rate at the hour (PRATE), whether it's snow (CSNOW), and its ground (HGT) |
| Country Borders | [Natural Earth](https://www.naturalearthdata.com) 1:10m countries (the [world-atlas](https://github.com/topojson/world-atlas) TopoJSON): the arcs two countries share |
| Stars | `public/img/skybox.jpg`: [ESO/S. Brunier's Milky Way panorama](https://www.eso.org/public/images/eso0932a/) (CC BY 4.0), recoloured |
| Sky Map | [HiPS](https://aladin.cds.unistra.fr/hips/) tiles, live, no key: DSS2, 2MASS, AllWISE, H-alpha, Planck (dust, and the cosmic microwave background) and Fermi from CDS Strasbourg, Gaia DR4 from ESA |
| Milky Way Model | Worked out in `src/galaxyModel.js`: the arms from [Reid et al. (2019)](https://arxiv.org/abs/1910.03357), the disc and bar from [Bland-Hawthorn & Gerhard (2016)](https://arxiv.org/abs/1602.07702); past where the arms were measured, a guess |
| Galaxies | The [Local Volume Database](https://github.com/apace7/local_volume_database) v1.1.3 (A. Pace, CC0), as `public/data/galaxies-near.json` (`scripts/make-near-galaxies.py`): 807 confirmed galaxies with measured distances. Andromeda, Triangulum and the Magellanic Clouds are glows shaped after their measured size and tilt (`src/galaxyCloud.js`) |
| Names in the cosmic web | `public/data/cosmic-names.json`: 9 clusters, 7 superclusters and walls, 3 voids and the Great Attractor, placed from published positions (Abell's catalogue; Tully et al. [2014](https://arxiv.org/abs/1409.0880), [2019](https://arxiv.org/abs/1905.08329); Kirshner et al. 1987) and checked against the galaxies there. All but the clusters have no sharp edges: their labels mark a rough middle (`src/cosmicNames.js`) |
| Cosmic web (Layers → Galaxies, far out) | [NED's Local Volume Sample](https://ned.ipac.caltech.edu/NED::LVS/) (December 2026; public domain; Cook et al. 2023, [doi 10.26132/NED8](https://doi.org/10.26132/NED8)), as `public/data/cosmic-web.bin` (`scripts/make-cosmic-web.py`): 300,000 of its 1.47 million galaxies with redshifts measured from spectra, out to 2.7 billion light years; the others are in `public/data/cosmic-web-more.bin` (8 MB), loaded and faded in only closer up, on a computer, windowed. Clusters are pulled back to round, and each galaxy is drawn as bright as its surroundings are crowded, not by its own light (`src/cosmicWeb.js`). This research has made use of the NASA/IPAC Extragalactic Database, which is funded by the National Aeronautics and Space Administration and operated by the California Institute of Technology |
| The Sun | [NOAA's Space Weather Prediction Center](https://services.swpc.noaa.gov), live, no key: GOES SUVI's extreme ultraviolet pictures and its map of features (every few minutes), NASA SDO/HMI's visible light, the sunspot regions, flares, their odds, and the solar wind |
| Constellations | [d3-celestial](https://github.com/ofrohn/d3-celestial) (Olaf Frohn, BSD-3-Clause), as `public/data/constellations.json` |
| Names in the sky | d3-celestial's star and deep sky object names, as `public/data/sky-names.json`; the rest of the New General Catalogue from [OpenNGC](https://github.com/mattiaverga/OpenNGC) (Mattia Verga, CC-BY-SA-4.0), as `public/data/sky-ngc.json` (both made by `scripts/make-sky-names.py`) |
| Milky Way Stars | [AT-HYG](https://codeberg.org/astronexus/athyg) (D. Nash, CC BY-SA 4.0) near the Sun; a random sample of [Gaia DR3](https://gea.esac.esa.int/archive/)'s giants (ESA/Gaia/DPAC, CC BY-SA 3.0 IGO) at [Bailer-Jones et al. (2021)](https://arxiv.org/abs/2012.05220)'s distances, and its Cepheids; [H. Baumgardt](https://people.smp.uq.edu.au/HolgerBaumgardt/globular/)'s globular clusters; three bright stars' distances AT-HYG lacks from other papers; as `public/data/stars-3d.bin` and `stars-3d-names.json` (`scripts/make-star-cloud.py`) |
| Interstellar objects (1I, 2I, 3I) | Orbits from JPL's [Small-Body Database](https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html), in `src/interstellar.js` |
| Other worlds | [NASA Trek](https://trek.nasa.gov)'s maps and heights, the USGS's, Cassini's; Pluto's and Charon's from New Horizons (USGS, NASA PDS); rings from NASA's PDS |
| Moon | [NASA SVS CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) (public domain) |
| Elevation | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Terrarium, to zoom 15; oceans drawn at sea level) |
| Start location | [GeoJS](https://www.geojs.io), then [ipapi.co](https://ipapi.co), from your IP address; My Location uses the device's GPS |
| Buildings | OpenStreetMap's buildings from [OpenFreeMap](https://openfreemap.org)'s vector tiles (OpenMapTiles schema, zoom 14, no key): footprints stood up to `render_height` as flat-roofed blocks coloured by the imagery beneath (roofs the photo from above, walls their footprint edge stretched up), within 3 km while you're under 6 km up |
| Search, Address | OpenStreetMap's [Nominatim](https://nominatim.org) (© OpenStreetMap contributors): a search on Enter, an address at most every 2.5 s |

Credits for what's on show are at the bottom right (in XR, under the Options title).

## How it works

- **Tiles** (`src/Globe.js`): a quadtree of Web Mercator tiles. A tile splits while one texel of its image covers more than 1.5 screen pixels (Layers → Detail scales this). A parent stays drawn until all four of its children are ready, so there are never holes. The nearest tiles load first.
- **Meshes** (`src/tileWorker.js`): a 32 × 32 grid on the WGS84 ellipsoid for each tile, with skirts to hide cracks. Vertices are stored relative to the tile's centre so they stay precise in 32-bit floats.
- **Caching**: downloaded tiles are kept in Cache Storage (up to 30,000), and up to Layers → Tile Memory tiles stay on the GPU.
- **The world moves, not you** (`src/EarthPose.js`): the XR origin is fixed, and the Earth turns, moves and scales around you. The ground beneath your head is the anchor. If your head goes under the ground, it is pushed back out.
- **Fades** (`src/tileMaterial.js`): a newly shown tile fades in over 0.35 s from the tile it replaced, in both its image and its height.
- **The sky** (`src/sky.js`, `src/SkyLayer.jsx`): the stars, the Sun and the Moon are where they are now by the clock, including sidereal time and precession. The skybox came mirrored, so it was flipped and fitted to the brightest stars. The Sun, the Moon (lit by the Sun, so it shows its phase) and the constellations are drawn at infinity.
- **Which world you're at** (`src/context.js`): the worlds are linked as they go round one another (`parent` in `src/bodies.js`: Io → Jupiter → Sun → Space). Further from one than 40 of its diameters (a moon, at most 0.4 of the way to its planet; the Sun, 400,000 diameters, 0.06 light years), you're at its parent; within 0.7 of that of a world going round the one you're at, you're at that one, and its tiles load. The view stays as it was, only rolled level for the new world, once you stop zooming. Zooming in goes toward a world under the pointer; zooming out goes on straight back from the world you left, so what's round it gathers into the middle of the view; moving is as fast as the nearest is far.
- **Space as a world** (the Sky, in the code: `src/skyWorld.js`, `EarthPose`'s Sky branches, `src/skyMarkers.js`): Location → World → Space, or leaving the Sun far enough behind, puts you in the middle of a ball of stars, seen from inside (with Layers → Milky Way Stars on, windowed, zooming out goes straight on among them instead, and zooming back in on the Sun comes back to it as a world). Drag to turn it, zoom to go towards the stars under the pointer (as far as the map's finest tiles), and press the magnification in the Header Label to go back to the middle. Click a star's, nebula's or constellation's name to fly there, or a planet to go to it. The coordinates are right ascension and declination (J2000).
- **The Sun as a world** (`src/solar.js`, `src/sunGlobe.js`): NOAA's latest picture laid on a ball as it was seen from the Earth when it was taken, looked for again every 4 minutes. Its spin and tilt agree with NOAA's own figures, so places keep their Carrington longitudes, and a time-lapse's pictures line up. All the pictures are from the Earth's side: the far side takes the picture's average colour (the Sun has no night), with the sunspot regions last seen on it, and the shading toward the picture's edge is evened out. What stands off the edge (prominences, corona) is drawn on the plane facing the Earth, its depth not being known.
- **The air** (`src/atmosphere.js`): single scattering in a spherical atmosphere (Nishita, O'Neil, Bruneton): Rayleigh scattering makes the sky blue, haze makes the glow round the Sun, and ozone keeps the dusk sky blue. The Sun's dimming through the air comes from a small table worked out at startup, and the rest is a short ray-march per pixel. It gives a blue sky by day, reds and golds at sunrise and sunset, and blue twilight, and none of it from above the air, where there's only a thin blue rim round the Earth. The same sums add haze over far ground and clouds, and redden the sunlight on them when the Sun is low. The sky fades out the stars as it brightens.
- **Day and night**: the Sun lights the ground and the clouds. The night side is at 6%, with a dusk band about 10° wide.
- **Clouds** (`src/clouds.js`, `src/groundCapture.js`): a layer fades out over its last few hundred metres above the ground. Near you it uses the ground as drawn (the tiles, captured from above as a height map now and then); further off, a coarse world height map. Within 4,000 km of the ground, a patch 30° across round you comes from one satellite's own images (`CLOUD_DETAIL` in `src/sources.js`), in four pieces at once, read into temperatures (GIBS's palette backwards, `src/irPalette.js`; Meteosat's grey linearly), softened, and analysed as the world's; it fades into the world's map at its edges. Seen from below, a layer's darkened by the cloud above it in its column (light lost through it, so tall storms have dark bases); from above, clouds stay bright, the light scattered back up. From either side, cloud taller than a column's, out toward the Sun, shades it (towers onto the decks beside them).
- **Precipitation** (`src/rain.js`): thin shells from 100 m to 3.6 km, each a cap round the viewer out past the horizon (its rings closer toward the middle, so it lies close on the ground), the haze between them dimming what's behind by the light rain and snow are measured to take out per km, over the way the eye goes through: a faint veil looking down, thicker looking across it. GFS's 50 km grid's broken into cells and shafts that hang the same in every shell, so from the side they're columns. Grey, darker as it's heavier; snow white.
- **Wind** (`src/wind.js`): streaks set off with the wind round you, each from a home it goes back to every few seconds, their tails traced back through it in the vertex shader (a 3D texture: the levels, from 10 m to 200 hPa). All Heights spreads them from the ground to 12 km, each moving with the wind at its height and rising and sinking with the air.
- **Country borders** (`src/borders.js`): strips a few pixels wide, each point at the height of the ground drawn there (looked up from the tiles a few thousand points a frame), drawn a little toward the eye.
- **Depth**: the sky is drawn first and the ground over it, so the two never fight over depth. The plain globe beneath the tiles is pushed back in the depth buffer, and the clouds pulled forward. The near plane stays at 5 cm for hands and panels, and the far plane sits just past the horizon, in powers of two. Once the Earth is out of reach, it gets a near plane of its own, out toward its nearest tile or cloud (`src/earthDepth.js`). Then the depth buffer is cleared, and hands and panels are drawn over it.

## Controls

| | Desktop | Gamepad | XR |
| --- | --- | --- | --- |
| Scale | Wheel; R / F (at Scale 1:1: toward / away from the ground in the middle of the view) | RT / LT: in / out (pulled further, faster), as R / F | Both grips: hands apart or together (not at Scale 1:1) |
| Move | Drag; WASD / arrows (level; far from the world, the way you look, the view held still, as the left stick); Shift: faster | Left stick: fly the way you look (up and down too); L3: faster (till the stick's let go) | Left stick, the way the controller points; faster when higher up, and with a trigger |
| Fly to a name (a place, a world, a star…; lit blue while pointed at) | Click or tap it | A, with it in the middle of the view | Trigger, pointing at it |
| Up / down | R / F | Left stick, looking up or down | Right stick up / down |
| Turn | Right-drag: swing round the point under the mouse; middle-drag: look round on the spot; Q / E | Right stick left / right | Right stick left / right; or both grips |
| Tilt | Right-drag up / down (lower toward the horizon / higher over the point, still looking at it); middle-drag up / down | Right stick up / down | Your head |
| Real size | The scale in the Header Label, top middle (stands you on the ground), or Display → Scale: 1:1 (keeps it real size, the view as it was) | — | The same |
| Menus | `Enter` / `Esc` toggles Options. With the mouse over a panel, WASD / arrows step and set sliders, `Enter` / `Space` press, `Backspace` goes back | Start toggles Options. While it's open, the D-pad or either stick steps through it (← / → set sliders), A (Cross) presses, B (Circle) goes back a level, and at the top closes it | Options docks on the left controller. While you point at a panel, that controller's stick scrolls it and the other stick steps through it; A / X press. B / Y, on either controller, closes the open menu a level at a time, wherever you point. Grip a panel to move it; tap twice to dock or undock it |

## Options

| Group | Settings |
| --- | --- |
| Location | Where you are (Coordinate, Altitude, Address, Imagery, read-only), Search (choose a place found to fly there), My Location and IP Location (side by side) |
| Layers | Imagery, Sky Map (the stars behind everything: the Milky Way panorama, or a survey of the whole sky from microwaves to gamma rays; in Space it's the Imagery), Terrain, Buildings (OpenStreetMap's, as blocks, near you; Off: none), Location Markers (the names of places, peaks with their heights, and waters, from countries high up to villages near the ground; in Space, stars, nebulae, clusters, galaxies and the interstellar objects), Milky Way Stars (in Space: the Milky Way's stars where they are; zoom out from the middle to leave the Sun and go among them, the sky fading within 4 light years), Milky Way Model (with Milky Way Stars: the whole Milky Way as a soft glow, coming in as the Sky Map fades, the Milky Way Stars fading into it), Galaxies (with Milky Way Stars: the 807 nearest we know well, where they are, out to about 40 million light years, and the cosmic web beyond, to 2 billion; zoom out past the Milky Way, or click a name to fly there), Minimap (a small globe of the world you're at, turned as it is: bottom left of the window, where dragging it spins the world with it, and a click flies you over the place there; in XR on the left controller, taken off and docked as the panels are, the trigger flying you there), Country Borders, Clouds, Precipitation (rain and snow now, as a haze from the ground up), Wind (Off, Surface or All Heights: streaks setting off with the wind again and again, further as it's faster, coloured by the air's temperature: light blue cold, grey mild, orange warm), Temperature Saturation (how strongly the wind, by the air's temperature, and the clouds, by their tops', are coloured), Lighting (Sun: day and night as they are now; Overhead: every place lit from straight above, no night side), Night Lights (cities glowing on the night side, over any imagery), at the Sun, Imagery (visible light, and six kinds of extreme ultraviolet, cooler to hotter), Time-Lapse (the last 3 or 24 hours, over and over) and Solar Features (prominences, filaments, coronal holes, active regions and flares in colour), Constellations (with Milky Way Stars, their lines join the stars where they really are: from the Sun the usual figures, from elsewhere pulled apart), Detail, Tile Memory, Clear Tile Cache |
| Controls | What the input last touched does: the mouse and keys, a gamepad or the XR controllers, drawn and labelled |
| Display | View Mode, Background, Field of View (20–360°, top to bottom, windowed; past 100° the view is drawn all round and bent into the window, `src/wideView.js`, at 360° everything round you in one disc; at most 100° in the 3D views), Scale (1:1: kept at real size, the wheel moving you instead; or Variable), Tile Status (`T` too; a thin outline round each tile drawn, on the ground and in the sky (Sky Map's): red at the coarsest zoom to green at the finest; while finer tiles load, a stretch in the next zoom's colour runs round it like a loading ring; click a tile to ask for its finer tiles again; a load unanswered for 20 s is asked for again anyway), VSync, XR Resolution |
| Accessibility | Volume, Vibration, Text Size (the panels and the names of places, stars and galaxies), XR Control Guides |
| Performance (a panel of its own: the gauge button, top left; in XR on the left controller, above View) | Resolution, draw calls, triangles, the cache on this device, frame rate, CPU and GPU load, and Tile Loading (a bar: how far along the tiles now loading are, reddish once it's been under 80 % for a second; pointed at, each kind's counts), measured while it's open. It stays open as you fly |

## Layout

- `src/geo.js`: WGS84 and Web Mercator math
- `src/sources.js`: tile services and credits
- `src/tileCache.js`, `src/tileWorker.js`, `src/Globe.js`: the tiles
- `src/EarthPose.js`: the Earth's place in the world
- `src/Earth.jsx`: the globe in the scene and the desktop controls
- `src/Grab.jsx`, `src/grip.js`: the XR controllers
- `src/sky.js`, `src/SkyLayer.jsx`, `src/constellations.js`, `src/skyMap.js` (Layers → Sky Map's tiles), `src/skyWorld.js` (the Sky as the world you're at), `src/skyMarkers.js` (its Location Markers), `src/starCloud.js` (Layers → Milky Way Stars), `src/galaxyModel.js` (Layers → Milky Way Model), `src/galaxyCloud.js`, `src/cosmicWeb.js` and `src/cosmicNames.js` (Layers → Galaxies), `src/interstellar.js`: the sky
- `src/solar.js` (NOAA's data on the Sun), `src/sunGlobe.js` (the Sun when you're there)
- `src/minimap.js`: Layers → Minimap's globe (drawn over the window by `Scene.jsx`, docked and held in XR by `Grab.jsx`)
- `src/atmosphere.js`: the air (the sky's light, haze, sunlight through it)
- `src/temperature.js`: the temperature's colours, the wind's and the clouds' (Layers → Temperature Saturation)
- `src/lighting.js`: Layers → Lighting: by the Sun where it is now, or Overhead, every place lit from straight above (no night, no phases)
- `src/clouds.js`, `src/groundCapture.js`, `src/irPalette.js`: the clouds
- `src/wind.js`, `src/grib2.js`: Layers → Wind: the streaks (page); GFS's fields found and decoded (tile worker)
- `src/rain.js`: Layers → Precipitation (the worker's `rain` reads GFS's fields)
- `src/borders.js`: Layers → Country Borders
- `src/bodies.js`, `src/moonGlobe.js`, `src/worldPictures.js`, `src/rings.js`: the other worlds: what they are, their tiles (each with its own maps under Layers → Imagery: `src/sources.js` `WORLD_TILES`), and the giants' rings
- `scripts/`: how the data kept in `public/data` was made (rings, Vesta's heights, the giants' clouds, Pluto and Charon, the fill for Venus's gaps), and `compress-tiles.py`, run after them, which makes the WebP tiles the app loads
- `src/earthDepth.js`: the Earth's own depth range
- `src/location.js`: finding where you are
- `src/places.js`, `src/placeLabels.js`: Layers → Location Markers: which tiles round you, the markers laid out without overlapping (page); the vector tile's places, peaks and waters read (tile worker)
- `src/vectorTile.js`: Mapbox Vector Tiles decoded (for buildings and markers)
- `src/buildings.js`, `src/buildingsMesh.js`: Layers → Buildings: which tiles near you, loaded and drawn (page); the vector tile decoded and its buildings extruded on the ground (tile worker)
- `src/gamepad.js`: the gamepad, windowed (read each frame): Options, and flying
- `src/context.js`: which world you're at, by how far from each you are, and zooming between them
- `src/geocode.js`, `src/flight.js`: search and addresses, and flying: to another world (one smooth path, the place you're going kept in the middle of the view), or to a place on this one (along the great circle, rising and coming down: van Wijk and Nuij's smooth zoom-and-pan path, eased under 100 km and timed at an even apparent speed)
- `src/Scene.jsx`, `src/App.jsx`, `src/menu.js`, `src/XRMenuPanel.jsx`: the scene, app state and panels
- `src/SideBySide.jsx`, `src/PhoneStereo.jsx`, `src/Cardboard.jsx`, `src/CardboardLens.js`, `src/Gaze.jsx`: the stereo and phone views

## Next

A time control, trees, and roof shapes for the buildings.

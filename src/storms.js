// Layers → Location Markers: named storms (tropical cyclones), from GDACS, the UN and European
// Commission's Global Disaster Alert and Coordination System (its event list, which the page may
// read: CORS *). Each event's point is where its track was last reported. Shown: storms still going,
// and those ended within RECENT_DAYS (named "ended 11 Dec"); numbered depressions ("ONE-26",
// "03-20262027-27") left out, as they have no names. Asked again every REFRESH_S.

const URL = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&alertlevel=green;orange;red';
const REFRESH_S = 30 * 60;
const RETRY_S = 5 * 60;
const RECENT_DAYS = 7;
const DEG = Math.PI / 180;
const NUMBERED = /^(\d.*|(TWENTY|THIRTY|FORTY|FIFTY)?(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|THIRTEEN|FOURTEEN|FIFTEEN|SIXTEEN|SEVENTEEN|EIGHTEEN|NINETEEN)?|TWENTY|THIRTY|FORTY|FIFTY)(-[A-Z])?$/;
const titleCase = (s) => s.toLowerCase().replace(/(^|[-\s])\p{L}/gu, (c) => c.toUpperCase());

/** GDACS's event list → storm markers' labels: { name, kind: 'storm', ended, south, rank, lat, lon (rad) }. */
function stormLabels(json, now = Date.now()) {
  const out = [];
  for (const f of json?.features ?? []) {
    const p = f.properties ?? {};
    if (p.eventtype !== 'TC' || f.geometry?.type !== 'Point') continue;
    const base = String(p.eventname ?? '').replace(/-\d{2}$/, '');
    if (!base || NUMBERED.test(base)) continue;
    const current = p.iscurrent === 'true' || p.iscurrent === true;
    const to = Date.parse(`${p.todate}Z`);
    if (!current && !(now - to < RECENT_DAYS * 86400e3)) continue;
    const [lon, lat] = f.geometry.coordinates;
    // (its class, from "Tropical Storm (maximum wind speed of 120 km/h)")
    const cls = /^([^(]+?)\s*\(/.exec(p.severitydata?.severitytext ?? '')?.[1] ?? 'Tropical Cyclone';
    const ended = current ? null : new Date(to).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    out.push({ name: `${cls} ${titleCase(base)}${ended ? ` (ended ${ended})` : ''}`, kind: 'storm', ended: !current, south: lat < 0, rank: current ? 0 : 1, lat: lat * DEG, lon: lon * DEG, id: p.eventid });
  }
  // (the same storm in more than one list entry: its latest)
  const byId = new Map();
  for (const l of out) if (!byId.has(l.id) || l.rank < byId.get(l.id).rank) byId.set(l.id, l);
  return [...byId.values()];
}

/** The storms, kept up to date: `labels` (as Places' tiles' labels), `onChange()` called when they change. */
export class Storms {
  constructor(onChange) {
    this.labels = [];
    this.onChange = onChange;
    this.load();
  }

  load() {
    fetch(URL, { credentials: 'omit' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json) => {
        if (this.gone) return;
        this.labels = stormLabels(json);
        this.onChange?.();
        this.timer = setTimeout(() => this.load(), REFRESH_S * 1000);
      })
      .catch((e) => {
        if (this.gone) return;
        console.warn('[earth] storms unavailable:', e?.message ?? e);
        this.timer = setTimeout(() => this.load(), RETRY_S * 1000);
      });
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.timer);
  }
}

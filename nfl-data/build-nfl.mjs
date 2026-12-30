// FH Football hub: builds data/nfl.json from nflverse-data's free files (CC BY 4.0), run by a GitHub Action every 3 hours.
// Trevor 29/12/2026: EndzoneAPI ran out of credits; the relay's /nfl route reads this small file instead (EndzoneAPI is backup only).
// The output has exactly the shape the relay's /nfl route already sends, so the hub doesn't change:
//   { source, read_at, season, week, inj: { key: [status, injury, practice] }, snaps: { week: { key: pct } } (3 newest weeks),
//     sn: { key: [last game's share, average share of earlier games, games] }, games: { week: [[away, home, kickoff ISO]] },
//     wx: { 'AWAY@HOME': [°C, wind mph, rain or snow %, snow 1/0] } (open-air games in the next 3 days, see below),
//     st: { key: { week: [attempts, carries, targets, air yards, points without catches, catches] } } }   (brain 2.1.0, see below)
// key = name|team, made the same way as the relay's ezKey (Rams: nflverse says LA, the hub says LAR).
// The files are too big for a free Cloudflare Worker (10 ms of CPU), which is why this runs on GitHub instead.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';

const BASE = 'https://github.com/nflverse/nflverse-data/releases/download';
const POS = new Set(['QB', 'RB', 'WR', 'TE']);
const TEAM = { LA: 'LAR' };
const key = (name, team) => String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '') + '|' + (TEAM[team] || team || '');

// A plain CSV reader (nflverse quotes fields that hold commas).
function csv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
async function get(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: { 'User-Agent': 'fh-football-hub-data' } });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return { text: await r.text(), modified: r.headers.get('last-modified') };
}
// Kickoff times in the schedule are US Eastern; turn date + time into UTC, daylight time included.
function eastern(day, time) {
  if (!day || !time) return null;
  const [y, m, d] = day.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h + 5, mi);   // EST is UTC-5
  const shown = new Date(guess).toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' });
  const [sh, sm] = shown.split(':').map(Number), diff = ((h * 60 + mi) - ((sh % 24) * 60 + sm) + 1440) % 1440;
  return new Date(guess + (diff > 720 ? diff - 1440 : diff) * 60000).toISOString();
}

const season = Number(process.env.SEASON) || (() => { const n = new Date(); return n.getUTCMonth() < 2 ? n.getUTCFullYear() - 1 : n.getUTCFullYear(); })();
// Draft-day test (30/12/2026): from March the season is the next one, and nflverse has no injury, snap or stats file for it until
// about September. Before, every run failed and the file kept January's injury report, which the relay passed on as new. Now, while the
// season's injury file isn't out, a clean pre-season file is saved: no injury tags, snaps or stats, and week 1's kickoffs once the
// schedule has them. Mid-season, a missing file still fails the run, so a bad read never replaces good data.
const opt = path => get(path).catch(e => { if (/: 404$/.test(e.message)) return null; throw e; });
const [inj, snp, sch, sts] = await Promise.all([opt(`injuries/injuries_${season}.csv`), opt(`snap_counts/snap_counts_${season}.csv`), get('schedules/games.csv'), opt(`stats_player/stats_player_week_${season}.csv`)]);
const preseason = !inj;
// Season test (30/12/2026): week 1's injury report comes out before any game is played, so there are no snap counts or stats yet.
// Before, the job refused to save all of week 1 and the hub showed no injury report. Now week 1 saves the report alone.
const wk1 = !preseason && Math.max(...csv(inj.text).filter(r => Number(r.season) === season).map(r => Number(r.week) || 0)) <= 1;
if (!preseason && !wk1 && (!snp || !sts)) throw new Error('The injury report is out but the snap counts or weekly stats are missing: not saving.');

// The injury report: the newest week in the file, fantasy positions only.
const I = preseason ? [] : csv(inj.text).filter(r => Number(r.season) === season);
const week = preseason ? 0 : Math.max(...I.map(r => Number(r.week) || 0));
const injOut = {};
for (const r of I) if (Number(r.week) === week && POS.has(r.position) && r.full_name)
  injOut[key(r.full_name, r.team)] = [r.report_status || null, r.report_primary_injury || r.practice_primary_injury || null, r.practice_status || null];

// Snap shares: every week of the season, players with an offensive snap.
const byWeek = {};
for (const r of preseason || !snp ? [] : csv(snp.text)) {
  if (Number(r.season) !== season || !POS.has(r.position) || !r.player || !(Number(r.offense_snaps) > 0)) continue;
  (byWeek[r.week] = byWeek[r.week] || {})[key(r.player, r.team)] = Math.round((Number(r.offense_pct) || 0) * 100);
}
const wks = Object.keys(byWeek).map(Number).sort((a, b) => a - b), snaps = {}, all = {}, sn = {};
wks.slice(-3).forEach(w => snaps[w] = byWeek[w]);
wks.forEach(w => { for (const [k, v] of Object.entries(byWeek[w])) if (v > 0) (all[k] = all[k] || []).push(v); });
for (const [k, v] of Object.entries(all)) { const e = v.slice(0, -1); sn[k] = [v[v.length - 1] / 100, e.length ? Math.round(e.reduce((t, x) => t + x, 0) / e.length) / 100 : null, v.length]; }

// Games: last week, this week and next, with kickoff in UTC.
const games = {}, atHome = new Set();
for (const g of csv(sch.text)) {
  const w = Number(g.week); if (Number(g.season) !== season || w < week - 1 || w > week + 1 || !g.away_team || !g.home_team) continue;
  (games[w] = games[w] || []).push([g.away_team.slice(0, 3), g.home_team.slice(0, 3), eastern(g.gameday, g.gametime)]);
  if (g.location === 'Home') atHome.add(g.away_team.slice(0, 3) + '@' + g.home_team.slice(0, 3));
}

// Game weather (29/12/2026, Trevor: "Plan the weather note on preview"; kept out of projections: wind and cold didn't hold up in the
// brain project's season tests). From the US National Weather Service (api.weather.gov: open data, free for any use; every call names
// our app; no NWS logo and nothing that hints they endorse us). Only games in the next 3 days at the 21 open-air stadiums (domes and
// retractable roofs skipped: nflverse doesn't know if a retractable roof is open until game day; games abroad skipped). Each game:
// [temperature °C, wind mph, chance of rain or snow %, 1 if snow is in the forecast] for the hour of kickoff. If the weather service
// can't be reached, the rest of the file is saved as usual.
const OPEN_AIR = { BAL:[39.278,-76.623], BUF:[42.774,-78.787], CAR:[35.226,-80.853], CHI:[41.862,-87.617], CIN:[39.095,-84.516], CLE:[41.506,-81.700],
  DEN:[39.744,-105.020], GB:[44.501,-88.062], JAX:[30.324,-81.637], KC:[39.049,-94.484], MIA:[25.958,-80.239], NE:[42.091,-71.264], NYG:[40.814,-74.075],
  NYJ:[40.814,-74.075], PHI:[39.901,-75.168], PIT:[40.447,-80.016], SEA:[47.595,-122.332], SF:[37.403,-121.969], TB:[27.976,-82.503], TEN:[36.166,-86.771], WAS:[38.908,-76.865] };
const NWS_HEAD = { 'User-Agent': 'FH Football hub (github.com/GrandLarsony88/FF-League-The-Hub)', Accept: 'application/geo+json' };
async function nws(u) { const r = await fetch(u, { headers: NWS_HEAD, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`weather.gov ${r.status}`); return r.json(); }
export function wxAt(periods, kick) {
  const t = Date.parse(kick), p = (periods || []).find(x => Date.parse(x.startTime) <= t && t < Date.parse(x.endTime)); if (!p) return null;
  const f = Number(p.temperature), c = p.temperatureUnit === 'C' ? f : (f - 32) * 5 / 9, wind = Math.max(0, ...String(p.windSpeed || '').match(/\d+/g)?.map(Number) || [0]);
  return [Math.round(c), wind, Math.round(Number(p.probabilityOfPrecipitation?.value) || 0), /snow|flurr|sleet|wintry/i.test(p.shortForecast || '') ? 1 : 0];
}
async function weather(games, now = Date.now()) {
  const out = {}, hourly = {};
  for (const G of Object.values(games)) for (const [a, h, kick] of G) { const k = Date.parse(kick), at = OPEN_AIR[h];
    if (!at || !atHome.has(a + '@' + h) || !(k > now) || k - now > 3 * 864e5) continue;
    try { hourly[h] = hourly[h] || (await nws((await nws(`https://api.weather.gov/points/${at[0]},${at[1]}`)).properties.forecastHourly)).properties.periods;
      const w = wxAt(hourly[h], kick); if (w) out[a + '@' + h] = w; } catch (e) { console.log('weather', h, e.message); } }
  return out;
}
const wx = process.env.NO_WX ? {} : await weather(games).catch(e => (console.log('weather:', e.message), {}));

// Weekly stats for brain 2.1.0 (29/12/2026, Trevor: "Port brain 2.1.0 from PR 8"): { "name|team": { week: [pass attempts, carries,
// targets, air yards, points without catches, catches] } }, from brain/build-stats.mjs (copied here so the Action needs no other file).
// Tested on seasons the brain never saw (tests/brain_seasons.js): start/sit right 68.7% -> 69.1% (2026, ppr), best 3 free agents
// about 1.4 points a week better. Same source, licence and credit as the rest of this file (nflverse, CC BY 4.0).
function statCells(line) { if (!line.includes('"')) return line.split(','); const c = []; let q = false, s = ''; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { c.push(s); s = ''; } else s += ch; } c.push(s); return c; }
function buildStats(text) {
  const [h, ...rows] = text.trim().split(/\r?\n/), at = Object.fromEntries(statCells(h).map((x, i) => [x, i])), P = {};
  for (const need of ['player_id', 'player_display_name', 'position', 'week', 'team', 'attempts', 'carries', 'targets', 'receiving_air_yards', 'receptions', 'passing_yards', 'rushing_yards', 'receiving_yards']) if (at[need] == null) throw new Error(`nflverse changed its file: no "${need}" column`);
  for (const line of rows) { const r = statCells(line), g = k => Number(r[at[k]]) || 0; if (r[at.season_type] !== 'REG' || !POS.has(r[at.position])) continue;
    const pts = g('passing_yards') * 0.04 + g('passing_tds') * 4 - g('passing_interceptions') * 2 + (g('rushing_yards') + g('receiving_yards')) * 0.1 + (g('rushing_tds') + g('receiving_tds') + g('special_teams_tds')) * 6 - 2 * (g('rushing_fumbles_lost') + g('receiving_fumbles_lost') + g('sack_fumbles_lost')) + 2 * (g('passing_2pt_conversions') + g('rushing_2pt_conversions') + g('receiving_2pt_conversions'));
    const e = P[r[at.player_id]] = P[r[at.player_id]] || { last: 0, w: {} }, w = g('week');
    if (w >= e.last) { e.last = w; e.k = key(r[at.player_display_name], r[at.team]); }   // a traded player is found under his newest team
    e.w[w] = [g('attempts'), g('carries'), g('targets'), g('receiving_air_yards'), Math.round(pts * 10) / 10, g('receptions')]; }
  return Object.fromEntries(Object.values(P).map(e => [e.k, e.w]));
}

const out = { source: 'nflverse (github.com/nflverse/nflverse-data), CC BY 4.0', read_at: new Date((preseason ? sch : inj).modified || Date.now()).toISOString(), season, week, ...(preseason ? { preseason: true } : {}), inj: injOut, snaps, sn, games, wx, wx_source: 'US National Weather Service (weather.gov)', st: preseason || !sts ? {} : buildStats(sts.text) };
if (!preseason && (!Object.keys(injOut).length || (!wks.length && !wk1))) throw new Error('Nothing read: not saving.');
const file = process.argv[2] || 'data/nfl.json', text = JSON.stringify(out);
if (existsSync(file) && readFileSync(file, 'utf8') === text) { console.log('No change.'); process.exit(0); }
mkdirSync(file.split('/').slice(0, -1).join('/') || '.', { recursive: true }); writeFileSync(file, text);
console.log(`Saved ${file}: week ${week}, ${Object.keys(injOut).length} on the report, snaps ${wks.length ? `weeks ${wks[0]}-${wks.at(-1)}` : 'none yet'}, ${Object.keys(out.st).length} players with weekly stats, weather for ${Object.keys(wx).length} games, ${text.length} bytes.`);

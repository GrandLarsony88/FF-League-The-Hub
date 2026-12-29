// FH Football hub: builds data/nfl.json from nflverse-data's free files (CC BY 4.0), run by a GitHub Action every 3 hours.
// Trevor 29/12/2026: EndzoneAPI ran out of credits; the relay's /nfl route reads this small file instead (EndzoneAPI is backup only).
// The output has exactly the shape the relay's /nfl route already sends, so the hub doesn't change:
//   { source, read_at, season, week, inj: { key: [status, injury, practice] }, snaps: { week: { key: pct } } (3 newest weeks),
//     sn: { key: [last game's share, average share of earlier games, games] }, games: { week: [[away, home, kickoff ISO]] },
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
const [inj, snp, sch, sts] = await Promise.all([get(`injuries/injuries_${season}.csv`), get(`snap_counts/snap_counts_${season}.csv`), get('schedules/games.csv'), get(`stats_player/stats_player_week_${season}.csv`)]);

// The injury report: the newest week in the file, fantasy positions only.
const I = csv(inj.text).filter(r => Number(r.season) === season);
const week = Math.max(...I.map(r => Number(r.week) || 0));
const injOut = {};
for (const r of I) if (Number(r.week) === week && POS.has(r.position) && r.full_name)
  injOut[key(r.full_name, r.team)] = [r.report_status || null, r.report_primary_injury || r.practice_primary_injury || null, r.practice_status || null];

// Snap shares: every week of the season, players with an offensive snap.
const byWeek = {};
for (const r of csv(snp.text)) {
  if (Number(r.season) !== season || !POS.has(r.position) || !r.player || !(Number(r.offense_snaps) > 0)) continue;
  (byWeek[r.week] = byWeek[r.week] || {})[key(r.player, r.team)] = Math.round((Number(r.offense_pct) || 0) * 100);
}
const wks = Object.keys(byWeek).map(Number).sort((a, b) => a - b), snaps = {}, all = {}, sn = {};
wks.slice(-3).forEach(w => snaps[w] = byWeek[w]);
wks.forEach(w => { for (const [k, v] of Object.entries(byWeek[w])) if (v > 0) (all[k] = all[k] || []).push(v); });
for (const [k, v] of Object.entries(all)) { const e = v.slice(0, -1); sn[k] = [v[v.length - 1] / 100, e.length ? Math.round(e.reduce((t, x) => t + x, 0) / e.length) / 100 : null, v.length]; }

// Games: last week, this week and next, with kickoff in UTC.
const games = {};
for (const g of csv(sch.text)) {
  const w = Number(g.week); if (Number(g.season) !== season || w < week - 1 || w > week + 1 || !g.away_team || !g.home_team) continue;
  (games[w] = games[w] || []).push([g.away_team.slice(0, 3), g.home_team.slice(0, 3), eastern(g.gameday, g.gametime)]);
}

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

// "wk" stays only while the live app (before brain 2.2.0) still reads it; remove it when 2.2.0 is live.
// Weekly points (29/12/2026, Trevor: "add nflverse weekly player stats to Hub projections, only if they test better"). The hub's
// brain only saw a player's points in weeks he was on a team in your leagues; filling the other weeks from these stats tested better
// on 2026, a season the brain was never tuned on (tests/brain_seasons.js with your leagues' weeks masked: start/sit right 67.5% ->
// 68.6% ppr, 64.9% -> 65.9% half; the 3 best free agents about 0.6 points a week more). Standard scoring, the same sum as that test;
// the hub adds half or a full point a catch. Keyed by the player's latest team.
const wkOut = {}, lastTeam = {}, rowsW = csv(sts.text).filter(r => Number(r.season) === season && r.season_type === 'REG' && POS.has(r.position) && r.player_display_name);
rowsW.sort((a, b) => Number(a.week) - Number(b.week)).forEach(r => lastTeam[r.player_id] = r.team);
for (const r of rowsW) { const g = k => Number(r[k]) || 0;
  const v = g('passing_yards') * 0.04 + g('passing_tds') * 4 - g('passing_interceptions') * 2 + (g('rushing_yards') + g('receiving_yards')) * 0.1 + (g('rushing_tds') + g('receiving_tds') + g('special_teams_tds')) * 6 - 2 * (g('rushing_fumbles_lost') + g('receiving_fumbles_lost') + g('sack_fumbles_lost')) + 2 * (g('passing_2pt_conversions') + g('rushing_2pt_conversions') + g('receiving_2pt_conversions'));
  (wkOut[key(r.player_display_name, lastTeam[r.player_id])] = wkOut[key(r.player_display_name, lastTeam[r.player_id])] || {})[r.week] = [Math.round(v * 10) / 10, g('receptions')]; }

const out = { source: 'nflverse (github.com/nflverse/nflverse-data), CC BY 4.0', read_at: new Date(inj.modified || Date.now()).toISOString(), season, week, inj: injOut, snaps, sn, games, wk: wkOut, st: buildStats(sts.text) };
if (!Object.keys(injOut).length || !wks.length) throw new Error('Nothing read: not saving.');
const file = process.argv[2] || 'data/nfl.json', text = JSON.stringify(out);
if (existsSync(file) && readFileSync(file, 'utf8') === text) { console.log('No change.'); process.exit(0); }
mkdirSync(file.split('/').slice(0, -1).join('/') || '.', { recursive: true }); writeFileSync(file, text);
console.log(`Saved ${file}: week ${week}, ${Object.keys(injOut).length} on the report, snaps weeks ${wks[0]}-${wks.at(-1)}, ${Object.keys(out.st).length} players with weekly stats, ${text.length} bytes.`);

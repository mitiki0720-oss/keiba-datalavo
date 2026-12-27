// 競馬HP（keiba-datalavo）中央競馬（JRA）データ生成スクリプト
//
// 役割:
//   JRA公式データベース（JRADB）の出馬表（accessD）・レース結果（accessS）・
//   オッズ（accessO、POST送信）を取得し、data/keiba/today.generated.json の
//   JRA会場分を更新する（NAR分は update-nar-data.mjs が担当し、本スクリプトは保持する）。
//
// CNAMEチェックコード:
//   Wayback Machine の実サンプル7,469件から解読した線形モデル
//   check = (Σ W[i] * ord(body[i])) mod 256（PC版 pw01 系、定数項0）。
//   2026-12-24にライブ検証済み（正コード=DB検索まで到達／誤コード=パラメータエラー）。
// オッズページのCNAMEは計算せず、各レースページ内に埋め込まれたリンクから抽出する。
//
// 開催（回・日）の特定:
//   data/keiba/jra-meetings.json に前回発見した開催を記録し、候補を優先的に試す。
//   見つからない会場は候補スキャン（回1〜6 × 日1〜12）で探索する。
//
// 使い方: node scripts/update-jra-data.mjs [YYYY-MM-DD]
//   引数省略時は日本時間の当日。JRA開催が無い日は何も変更しない。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { operationalDate } from './lib/operational-date.mjs';

const ROOT = path.resolve(process.cwd());
const DATA_DIR = path.join(ROOT, 'data', 'keiba');
const TODAY_PATH = path.join(DATA_DIR, 'today.generated.json');
const STATE_PATH = path.join(DATA_DIR, 'jra-meetings.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

const VENUES = {
  '01': { name: '札幌', code: 'jra-sapporo' },
  '02': { name: '函館', code: 'jra-hakodate' },
  '03': { name: '福島', code: 'jra-fukushima' },
  '04': { name: '新潟', code: 'jra-niigata' },
  '05': { name: '東京', code: 'jra-tokyo' },
  '06': { name: '中山', code: 'jra-nakayama' },
  '07': { name: '中京', code: 'jra-chukyo' },
  '08': { name: '京都', code: 'jra-kyoto' },
  '09': { name: '阪神', code: 'jra-hanshin' },
  '10': { name: '小倉', code: 'jra-kokura' },
};

// チェックコード重み（位置0〜28、ASCIIコード基準）
const CHECK_W = [0, 82, 0, 0, 132, 0, 0, 223, 0, 41, 74, 100, 0, 131, 7, 0, 49, 16, 115, 82, 181, 0, 0, 0, 0, 24, 123, 90, 189];
function checkCode(body) {
  let s = 0;
  for (let i = 0; i < 29; i++) s += CHECK_W[i] * body.charCodeAt(i);
  return (s % 256).toString(16).toUpperCase().padStart(2, '0');
}
function raceCname(page, venueCode, year, kai, day, raceNo, yyyymmdd) {
  const prefix = page === 'D' ? 'pw01dde' : 'pw01sde';
  const body = `${prefix}10${venueCode}${year}${String(kai).padStart(2, '0')}${String(day).padStart(2, '0')}${String(raceNo).padStart(2, '0')}${yyyymmdd}`;
  return `${body}/${checkCode(body)}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchSjis(url, options = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, ...options });
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  return new TextDecoder('shift-jis').decode(buf);
}
async function getPage(page, cname) {
  return fetchSjis(`https://www.jra.go.jp/JRADB/access${page}.html?CNAME=${encodeURIComponent(cname)}`);
}
async function postOdds(cname) {
  const body = new URLSearchParams({ CNAME: cname });
  return fetchSjis('https://www.jra.go.jp/JRADB/accessO.html', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
}

function stripTags(s) {
  return (s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
function toHalf(s) {
  return (s || '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/／/g, '/');
}
function pageKind(html) {
  if (!html) return 'error';
  if (html.includes('パラメータエラー')) return 'parameter-error';
  if (html.includes('ＤＢ検索エラー') || html.includes('DB検索エラー')) return 'notfound';
  if (html.includes('掲載は終了')) return 'closed';
  return 'ok';
}

// ---- 共通ヘッダー解析（accessD / accessS） ----
function parseHeader(html) {
  const out = {};
  let m = html.match(/(\d{4})年(\d{1,2})月(\d{1,2})日（[^）]*）\s*(\d+)回(.+?)(\d+)日/);
  if (m) {
    out.date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    out.kai = Number(m[4]); out.venueName = m[5].trim(); out.day = Number(m[6]);
  }
  m = html.match(/発走時刻：<strong>(\d{1,2})時(\d{2})分<\/strong>/);
  if (m) out.postTime = `${m[1].padStart(2, '0')}:${m[2]}`;
  const baba = html.match(/<div class="cell baba">([\s\S]*?)<\/ul>/);
  out.weather = null; out.trackBySurface = {};
  if (baba) {
    for (const li of baba[1].matchAll(/<span class="cap">([^<]+)<\/span><span class="txt">([^<]*)<\/span>/g)) {
      if (li[1] === '天候') out.weather = li[2].trim();
      else out.trackBySurface[li[1]] = li[2].trim();
    }
  }
  m = html.match(/<span class="race_name">([^<]+)<\/span>/);
  if (m) out.name = m[1].trim();
  m = html.match(/<div class="cell course">[\s\S]*?<\/span>([\d,]+)<span class="unit">メートル<\/span><span class="detail">（([^）]+)）<\/span>/);
  if (m) {
    out.distance = Number(m[1].replace(/,/g, ''));
    out.surface = m[2].startsWith('芝') ? '芝' : (m[2].startsWith('ダート') ? 'ダート' : m[2]);
    out.trackCondition = out.trackBySurface[out.surface] ?? null;
  }
  m = html.match(/doAction\('\/JRADB\/accessO\.html',\s*'(pw151ou[^']+)'\)/);
  if (m) out.oddsCname = m[1];
  return out;
}

function parseEntryRows(tableHtml) {
  const entries = [];
  for (const row of tableHtml.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const r = row[1];
    const cell = (cls) => {
      const mm = r.match(new RegExp(`<td class="${cls}">([\\s\\S]*?)</td>`));
      return mm ? mm[1] : '';
    };
    const num = stripTags(cell('num'));
    if (!/^\d+$/.test(num)) continue;
    const frameM = cell('waku').match(/waku\/(\d)\.png/);
    const hw = stripTags(cell('h_weight'));
    const hwM = hw.match(/^(\d+)(?:\(([+-]?\d+)\))?/);
    const placeTxt = stripTags(cell('place'));
    entries.push({
      frame: frameM ? Number(frameM[1]) : null,
      number: Number(num),
      name: stripTags(cell('horse')),
      sexAge: stripTags(cell('age')) || null,
      weight: stripTags(cell('weight')) ? Number(stripTags(cell('weight'))) : null,
      jockey: stripTags(cell('jockey')) || null,
      trainer: stripTags(cell('trainer')) || null,
      horseWeight: hwM ? Number(hwM[1]) : null,
      horseWeightDiff: hwM && hwM[2] !== undefined ? Number(hwM[2]) : null,
      finish: /^\d+$/.test(placeTxt) ? Number(placeTxt) : null,
      finishNote: placeTxt && !/^\d+$/.test(placeTxt) ? placeTxt : null,
      time: stripTags(cell('time')) || null,
      margin: toHalf(stripTags(cell('margin'))) || null,
      popularity: stripTags(cell('pop')) ? Number(stripTags(cell('pop'))) : null,
      last3f: stripTags(cell('f_time')) ? Number(stripTags(cell('f_time'))) : null,
    });
  }
  return entries;
}

const REFUND_TYPES = { win: '単勝', place: '複勝', wakuren: '枠連', wide: 'ワイド', umaren: '馬連', umatan: '馬単', trio: '３連複', tierce: '３連単' };
function parseResultPage(html) {
  const kind = pageKind(html);
  if (kind !== 'ok') return { error: kind };
  const out = { ...parseHeader(html) };
  const table = html.match(/<table class="basic narrow-xy striped">[\s\S]*?<\/table>/);
  out.entries = table ? parseEntryRows(table[0]) : [];
  out.finishOrder = out.entries.filter((e) => e.finish != null).sort((a, b) => a.finish - b.finish).map((e) => e.number);
  out.payouts = [];
  const refund = html.match(/<div class="refund_area[^"]*">([\s\S]*?)<div class="caution/);
  if (refund) {
    for (const li of refund[1].matchAll(/<li class="([a-z]+)">([\s\S]*?)(?=<li class=|<\/ul>)/g)) {
      const type = REFUND_TYPES[li[1]];
      if (!type) continue;
      for (const line of li[2].matchAll(/aria-label="([^"]+)"/g)) {
        const parts = line[1].split('、');
        if (parts.length < 3 || parts[1] === '発売なし') continue;
        out.payouts.push({
          betType: type,
          combination: parts[1].replace(/番/g, '-').replace(/・/g, '-').replace(/-$/, ''),
          payout: Number(parts[2].replace(/[^0-9]/g, '')),
          popularity: parts[3] ? Number(parts[3].replace(/[^0-9]/g, '')) : null,
        });
      }
    }
  }
  return out;
}

function parseEntriesPage(html) {
  const kind = pageKind(html);
  if (kind !== 'ok') return { error: kind };
  const out = { ...parseHeader(html) };
  // 出馬表の表は結果表と同系クラスを想定し、numセルを持つ表を拾う
  out.entries = [];
  for (const t of html.matchAll(/<table class="basic[^"]*">[\s\S]*?<\/table>/g)) {
    const rows = parseEntryRows(t[0]);
    if (rows.length > out.entries.length) out.entries = rows;
  }
  return out;
}

// ---- オッズ解析 ----
// 単勝・複勝（人気順）: 人気・馬番・単勝オッズ・複勝レンジ
function parseTanpukuPop(html) {
  const horses = new Map();
  const table = html.match(/<table class="basic narrow-xy tanpuku pop">[\s\S]*?<\/table>/);
  if (!table) return horses;
  for (const row of table[0].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const r = row[1];
    const cell = (cls) => {
      const mm = r.match(new RegExp(`<t[hd][^>]*class="${cls}"[^>]*>([\\s\\S]*?)</t[hd]>`));
      return mm ? mm[1] : '';
    };
    const num = stripTags(cell('num'));
    if (!/^\d+$/.test(num)) continue;
    const tan = stripTags(cell('odds_tan'));
    const fuku = cell('odds_fuku');
    const fmin = fuku.match(/<span class="min">([\d.]+)<\/span>/);
    const fmax = fuku.match(/<span class="max">([\d.]+)<\/span>/);
    horses.set(Number(num), {
      popularity: stripTags(cell('pop')) ? Number(stripTags(cell('pop'))) : null,
      winOdds: tan ? Number(tan) : null,
      placeMin: fmin ? Number(fmin[1]) : null,
      placeMax: fmax ? Number(fmax[1]) : null,
    });
  }
  return horses;
}

// 人気順ページ共通: 人気・組番・オッズの平表（複数テーブルに分割される場合がある）
function parsePopOdds(html) {
  const list = [];
  for (const t of html.matchAll(/<table class="basic[^"]*">[\s\S]*?<\/table>/g)) {
    if (!t[0].includes('class="pop"') && !t[0].includes('人気')) continue;
    for (const row of t[0].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const r = row[1];
      const pop = r.match(/<th[^>]*class="pop"[^>]*>(\d+)<\/th>/);
      const num = r.match(/<td class="num">([\d-]+)<\/td>/);
      const odds = r.match(/<td class="odds">(?:<strong[^>]*>)?([\d.]+)/);
      if (pop && num && odds) list.push({ combination: num[1], odds: Number(odds[1]), popularity: Number(pop[1]) });
    }
  }
  return list;
}

// オッズページ内の式別タブCNAMEをラベル付きで抽出（ou=馬番順 / op=人気順）
function extractOddsTabs(html) {
  const tabs = new Map(); // label -> {ou, op}
  for (const m of html.matchAll(/doAction\('\/JRADB\/accessO\.html',\s*'(pw15[0-9](?:ou|op)[^']+)'\)[^>]*>([^<]+)</g)) {
    const label = m[2].trim();
    if (!label) continue;
    const kind = /pw15[0-9]op/.test(m[1]) ? 'op' : 'ou';
    if (!tabs.has(label)) tabs.set(label, {});
    const t = tabs.get(label);
    if (!t[kind]) t[kind] = m[1];
  }
  return tabs;
}
function findToggleOp(html) {
  const m = html.match(/doAction\('\/JRADB\/accessO\.html',\s*'(pw15[0-9]op[^']+)'\)[^>]*>人気順</);
  return m ? m[1] : null;
}
const COMBO_LABELS = { '枠連': '枠連', '馬連': '馬連', 'ワイド': 'ワイド', '馬単': '馬単', '3連複': '３連複', '3連単': '３連単' };

// 馬番順ページ（行列形式）の組合せオッズ解析
//   馬連/ワイド/馬単: caption=第1馬番、行=第2馬番（馬連・ワイドは小さい順に正規化）
//   3連複: caption="a-b"、行=第3馬番
//   3連単: 直前の p_line（1着・2着）＋表の行=3着馬番
function parseMatrixOdds(html, type) {
  const list = [];
  const chunks = html.split(/<li>/);
  let pNums = [];
  for (const chunk of chunks) {
    const plines = [...chunk.matchAll(/<div class="cap"><span>([12])着<\/span><\/div><div class="num">(\d+)<\/div>/g)];
    if (plines.length) pNums = plines.map((x) => Number(x[2]));
    const table = chunk.match(/<table class="basic[^"]*">([\s\S]*?)<\/table>/);
    if (!table) continue;
    const capM = table[1].match(/<caption[^>]*>([\s\S]*?)<\/caption>/);
    const cap = capM ? stripTags(capM[1]) : '';
    for (const row of table[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const th = row[1].match(/<th[^>]*>(\d+)<\/th>/);
      if (!th) continue;
      const n = Number(th[1]);
      const td = row[1].match(/<td[^>]*>([\s\S]*?)<\/td>/);
      if (!td) continue;
      const min = td[1].match(/<span class="min">([\d.]+)<\/span>/);
      const max = td[1].match(/<span class="max">([\d.]+)<\/span>/);
      const plain = stripTags(td[1]).match(/^([\d.]+)$/);
      let odds = null, oddsMax;
      if (min) { odds = Number(min[1]); oddsMax = max ? Number(max[1]) : undefined; }
      else if (plain) odds = Number(plain[1]);
      if (odds == null) continue;
      let combination = null;
      if (type === '３連複') {
        const ab = cap.split('-').map(Number);
        if (ab.length === 2) combination = [...ab, n].sort((a, b) => a - b).join('-');
      } else if (type === '３連単') {
        if (pNums.length === 2) combination = [...pNums, n].join('-');
      } else if (type === '馬単' || type === '枠単') {
        if (/^\d+$/.test(cap)) combination = `${cap}-${n}`;
      } else {
        if (/^\d+$/.test(cap)) {
          const a = Number(cap);
          combination = [Math.min(a, n), Math.max(a, n)].join('-');
        }
      }
      if (combination) list.push({ combination, odds, ...(oddsMax !== undefined ? { oddsMax } : {}) });
    }
  }
  // 人気はオッズ昇順の順位（同点は同順位）で付ける
  const sorted = [...list].sort((a, b) => a.odds - b.odds);
  let rank = 0, prev = null;
  sorted.forEach((o, i) => { if (o.odds !== prev) { rank = i + 1; prev = o.odds; } o.popularity = rank; });
  return list;
}

async function fetchRaceOdds(oddsCname) {
  const odds = [];
  const first = await postOdds(oddsCname);
  if (!first || pageKind(first) !== 'ok') return { odds, tanpuku: new Map() };
  const tabs = extractOddsTabs(first);
  // 単勝・複勝: 人気順ページで人気付き、取れなければ馬番順で代替
  let tanpuku = new Map();
  const opCn = findToggleOp(first);
  if (opCn) {
    await sleep(100);
    const page = await postOdds(opCn);
    if (page && pageKind(page) === 'ok') tanpuku = parseTanpukuPop(page);
  }
  if (tanpuku.size === 0) {
    // 馬番順ページ（tanpuku表）から人気なしで読む
    const table = first.match(/<table class="basic narrow-xy tanpuku">[\s\S]*?<\/table>/);
    if (table) {
      for (const row of table[0].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
        const r = row[1];
        const cell = (cls) => { const mm = r.match(new RegExp(`<td class="${cls}">([\\s\\S]*?)</td>`)); return mm ? mm[1] : ''; };
        const num = stripTags(cell('num'));
        if (!/^\d+$/.test(num)) continue;
        const fuku = cell('odds_fuku');
        const fmin = fuku.match(/<span class="min">([\d.]+)<\/span>/);
        const fmax = fuku.match(/<span class="max">([\d.]+)<\/span>/);
        tanpuku.set(Number(num), {
          popularity: null,
          winOdds: stripTags(cell('odds_tan')) ? Number(stripTags(cell('odds_tan'))) : null,
          placeMin: fmin ? Number(fmin[1]) : null,
          placeMax: fmax ? Number(fmax[1]) : null,
        });
      }
      // 人気は単勝オッズ昇順で付ける
      const arr = [...tanpuku.entries()].filter(([, o]) => o.winOdds != null).sort((a, b) => a[1].winOdds - b[1].winOdds);
      let rank = 0, prev = null;
      arr.forEach(([num, o], i) => { if (o.winOdds !== prev) { rank = i + 1; prev = o.winOdds; } o.popularity = rank; });
    }
  }
  for (const [num, o] of tanpuku) {
    if (o.winOdds != null) odds.push({ betType: '単勝', combination: String(num), odds: o.winOdds, popularity: o.popularity });
    if (o.placeMin != null) odds.push({ betType: '複勝', combination: String(num), odds: o.placeMin, oddsMax: o.placeMax, popularity: o.popularity });
  }
  // 組合せ券種
  for (const [label, type] of Object.entries(COMBO_LABELS)) {
    const tab = tabs.get(label);
    if (!tab?.ou) continue;
    await sleep(100);
    const page = await postOdds(tab.ou);
    if (!page || pageKind(page) !== 'ok') continue;
    if (type === '３連単') {
      // ３連単だけは人気順ページ（上限100件）を使う
      const op = findToggleOp(page);
      if (op) {
        await sleep(100);
        const opPage = await postOdds(op);
        if (opPage && pageKind(opPage) === 'ok') {
          const list = parsePopOdds(opPage).slice(0, 100);
          for (const o of list) odds.push({ betType: type, ...o });
          continue;
        }
      }
    }
    for (const o of parseMatrixOdds(page, type)) odds.push({ betType: type, ...o });
  }
  return { odds, tanpuku };
}

// ---- 開催探索 ----
async function findMeeting(venueCode, dateStr, yyyymmdd, year, state) {
  const candidates = [];
  const last = state.venues?.[venueCode];
  if (last) {
    candidates.push([last.kai, last.day + 1], [last.kai, 1], [last.kai + 1, 1], [last.kai, last.day]);
  }
  for (const c of candidates) {
    const cn = raceCname('D', venueCode, year, c[0], c[1], 1, yyyymmdd);
    const html = await getPage('D', cn);
    if (html && pageKind(html) === 'ok') return { kai: c[0], day: c[1] };
    await sleep(60);
  }
  // フォールバック全スキャンは土日のみ。
  // 平日の無開催日に大量リクエストを送らないため（初回シードは土曜朝の自動実行で行われる）。
  // 年末等の平日開催は、前回開催からの候補（翌日・次回）で拾う。
  const jstDow = new Date(`${dateStr}T12:00:00+09:00`).toLocaleString('en-US', { timeZone: 'Asia/Tokyo', weekday: 'short' });
  if (!(jstDow === 'Sat' || jstDow === 'Sun')) {
    return null;
  }
  for (let kai = 1; kai <= 6; kai++) {
    for (let day = 1; day <= 12; day++) {
      if (candidates.some((c) => c[0] === kai && c[1] === day)) continue;
      const cn = raceCname('D', venueCode, year, kai, day, 1, yyyymmdd);
      const html = await getPage('D', cn);
      if (html && pageKind(html) === 'ok') return { kai, day };
      await sleep(40);
    }
  }
  return null;
}

function jstToday() {
  // 日本時間 02:00 で日付が切り替わる運用日を使う（HP・予想の切り替えと同じ）
  return operationalDate();
}

async function main() {
  const dateStr = process.argv[2] || jstToday();
  const yyyymmdd = dateStr.replace(/-/g, '');
  const year = dateStr.slice(0, 4);
  console.log(`[jra] target date: ${dateStr}`);

  let state = { venues: {}, meetings: {} };
  if (existsSync(STATE_PATH)) {
    try { state = JSON.parse(await readFile(STATE_PATH, 'utf8')); } catch { /* ignore */ }
  }
  state.venues = state.venues || {};
  state.meetings = state.meetings || {};

  const meetings = {};
  const cached = state.meetings[dateStr];
  for (const code of Object.keys(VENUES)) {
    if (cached?.[code]) { meetings[code] = cached[code]; continue; }
    const found = await findMeeting(code, dateStr, yyyymmdd, year, state);
    if (found) {
      meetings[code] = found;
      state.venues[code] = { ...found, date: dateStr };
      console.log(`[jra] ${VENUES[code].name}: ${found.kai}回${found.day}日`);
    }
  }
  if (Object.keys(meetings).length === 0) {
    // 状態ファイルは開催なしの日も必ず書く（ワークフローの git add 対象を常に実在させる）
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(STATE_PATH, JSON.stringify(state, null, 1));
    console.log('[jra] no JRA meetings today; nothing to do');
    return;
  }
  state.meetings[dateStr] = meetings;

  // 既存JSON読み込み（NAR分と前回JRA分の保持）
  let doc = null;
  if (existsSync(TODAY_PATH)) {
    try { doc = JSON.parse(await readFile(TODAY_PATH, 'utf8')); } catch { doc = null; }
  }
  if (!doc || doc.date !== dateStr) {
    doc = { version: 1, generatedAt: null, date: dateStr, source: 'mixed', oddsNote: 'JRA: ３連単オッズは人気上位100件のみ収録。複勝・ワイドはレンジの下限値（oddsMaxが上限）。NAR: ３連単は人気上位100件のみ', venues: [] };
  }
  const prevJra = new Map();
  for (const v of doc.venues || []) {
    if (v.sourceType === 'JRA') for (const r of v.races || []) prevJra.set(`${v.venueCode}#${r.raceNo}`, r);
  }
  doc.venues = (doc.venues || []).filter((v) => v.sourceType !== 'JRA');

  for (const [code, mtg] of Object.entries(meetings)) {
    const venue = { venueCode: VENUES[code].code, venueName: VENUES[code].name, sourceType: 'JRA', races: [] };
    for (let raceNo = 1; raceNo <= 12; raceNo++) {
      const sHtml = await getPage('S', raceCname('S', code, year, mtg.kai, mtg.day, raceNo, yyyymmdd));
      const s = sHtml ? parseResultPage(sHtml) : { error: 'error' };
      let race = null;
      if (!s.error && s.entries?.length) {
        race = {
          raceNo,
          postTime: s.postTime || null,
          name: s.name || null,
          surface: s.surface || null,
          distance: s.distance || null,
          weather: s.weather ?? null,
          trackCondition: s.trackCondition ?? null,
          entriesCount: s.entries.length,
          entries: s.entries.map((e) => ({
            frame: e.frame, number: e.number, name: e.name, sexAge: e.sexAge, weight: e.weight,
            jockey: e.jockey, trainer: e.trainer, horseWeight: e.horseWeight,
            odds: null, popularity: e.popularity,
            finish: e.finish, finishNote: e.finishNote, time: e.time, margin: e.margin, last3f: e.last3f,
          })),
          result: { finishOrder: s.finishOrder, payouts: s.payouts },
          odds: [],
          _oddsCname: s.oddsCname || null,
        };
      } else {
        const dHtml = await getPage('D', raceCname('D', code, year, mtg.kai, mtg.day, raceNo, yyyymmdd));
        const d = dHtml ? parseEntriesPage(dHtml) : { error: 'error' };
        if (d.error) {
          if (raceNo > 1) break;
          continue;
        }
        race = {
          raceNo,
          postTime: d.postTime || null,
          name: d.name || null,
          surface: d.surface || null,
          distance: d.distance || null,
          weather: d.weather ?? null,
          trackCondition: d.trackCondition ?? null,
          entriesCount: d.entries.length,
          entries: d.entries.map((e) => ({
            frame: e.frame, number: e.number, name: e.name, sexAge: e.sexAge, weight: e.weight,
            jockey: e.jockey, trainer: e.trainer, horseWeight: e.horseWeight,
            odds: null, popularity: null,
            finish: null, finishNote: null, time: null, margin: null, last3f: null,
          })),
          result: null,
          odds: [],
          _oddsCname: d.oddsCname || null,
        };
      }
      // オッズ: 結果確定済みで前回分があれば再取得しない
      const prev = prevJra.get(`${venue.venueCode}#${raceNo}`);
      if (race.result && prev?.odds?.length) {
        race.odds = prev.odds;
        for (const e of race.entries) {
          const o = prev.odds.find((x) => x.betType === '単勝' && x.combination === String(e.number));
          if (o) { e.odds = o.odds; if (e.popularity == null) e.popularity = o.popularity; }
        }
      } else if (race._oddsCname) {
        const { odds, tanpuku } = await fetchRaceOdds(race._oddsCname);
        race.odds = odds;
        for (const e of race.entries) {
          const t = tanpuku.get(e.number);
          if (t) { e.odds = t.winOdds; if (e.popularity == null) e.popularity = t.popularity; }
        }
      }
      delete race._oddsCname;
      venue.races.push(race);
      await sleep(80);
    }
    if (venue.races.length) doc.venues.push(venue);
    console.log(`[jra] ${venue.venueName}: ${venue.races.length} races`);
  }

  // 会場順: NAR（既存順）→ JRA（場コード順）を維持しつつ日付で安定させる
  doc.generatedAt = new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(TODAY_PATH, JSON.stringify(doc));
  await writeFile(STATE_PATH, JSON.stringify(state, null, 1));
  const total = doc.venues.reduce((a, v) => a + (v.races?.length || 0), 0);
  console.log(`[jra] wrote ${TODAY_PATH}: venues=${doc.venues.length} races=${total}`);
}

main().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
// update-nar-data.mjs
// 地方競馬（NAR）公式サイトのCSVダウンロード（プログラム取得が公式に許可された機能）から
// 当日分のレース情報・オッズを取得し、HP用JSON（data/keiba/today.generated.json）を生成する。
//
// 取得元（公式・許可済み）:
//   レース情報: https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload?type=daily
//   オッズ情報: https://www.keiba.go.jp/KeibaWeb/DataDownload/OddsDataDownload?type=daily
//   ※頻度上限は当日=2分に1回まで（公式説明書FAQ）。このスクリプトは1回の実行で各1回だけ取得する。
//
// 使い方:
//   node scripts/update-nar-data.mjs                      … 公式サイトから取得して生成
//   node scripts/update-nar-data.mjs --local <dir>        … <dir> 内のCSV（またはZIP）から生成（開発・検証用）
//   node scripts/update-nar-data.mjs --out <path>         … 出力先変更（既定: data/keiba/today.generated.json）
//
// 外部依存なし（CSVパース・ZIP解凍とも自前実装、ZIP展開は Node 標準 zlib を使用）。

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carryOverJra } from './lib/carry-over-jra.mjs';

const RACE_URL = 'https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload?type=daily';
const ODDS_URL = 'https://www.keiba.go.jp/KeibaWeb/DataDownload/OddsDataDownload?type=daily';

// ---------------------------------------------------------------------------
// オッズ収録の制限（重要：無言の欠落を避けるため明記）
//   当日 odds.csv は約7万行あり、その大半が３連単（約4.8万行）。
//   全券種・全組合せをJSONに入れると数MB級になりHPの読み込みが重くなるため、
//   ３連単だけ「人気順の上位 TRIFECTA_TOP 件」に制限する。
//   それ以外の券種（単勝・複勝・枠複・枠単・馬複・馬単・ワイド・３連複）は全組合せを収録する。
//   制限した事実は出力JSONの oddsNote にも残す。
// ---------------------------------------------------------------------------
const TRIFECTA_TOP = 100;

// 取消・除外等を表す着差列のステータス文字列（精査済み事実：専用項目はなく着差列に入る）
const STATUS_MARGINS = new Set(['出走取消', '競走除外', '競走中止', '競走取止め']);

// 競馬場名 → venueCode（CSVに場コードがないため、場名から決定的に変換する自前マスタ）
const VENUE_CODES = {
  '帯広': 'obihiro',
  '門別': 'monbetsu',
  '盛岡': 'morioka',
  '水沢': 'mizusawa',
  '浦和': 'urawa',
  '船橋': 'funabashi',
  '大井': 'ooi',
  '川崎': 'kawasaki',
  '金沢': 'kanazawa',
  '笠松': 'kasamatsu',
  '名古屋': 'nagoya',
  '園田': 'sonoda',
  '姫路': 'himeji',
  '高知': 'kochi',
  '佐賀': 'saga',
};

// ---------------------------------------------------------------------------
// 最小CSVパーサ（引用符・改行・BOM対応）
// ---------------------------------------------------------------------------
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 1 || (r.length === 1 && r[0] !== ''));
}

function toObjects(rows) {
  const header = rows[0];
  return rows.slice(1).map(r => {
    const o = {};
    header.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
}

// ---------------------------------------------------------------------------
// 最小ZIPリーダ（中央ディレクトリ方式、store/deflate のみ対応）
// ---------------------------------------------------------------------------
function unzipEntries(buf) {
  // End of Central Directory を末尾から探す
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP: EOCD not found');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP: bad central directory');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    // ローカルヘッダから実データ位置を求める
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(comp);
    else if (method === 8) data = inflateRawSync(comp);
    else throw new Error(`ZIP: unsupported method ${method} (${name})`);
    files.set(name, data);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ---------------------------------------------------------------------------
// 取得（公式サイト or ローカル）
// ---------------------------------------------------------------------------
async function fetchZip(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'keiba-datalavo-generator (personal use)' } });
  if (!res.ok) throw new Error(`fetch failed ${res.status}: ${url}`);
  return unzipEntries(Buffer.from(await res.arrayBuffer()));
}

function pickCsv(files, suffix) {
  for (const [name, data] of files) {
    if (basename(name).endsWith(suffix)) return data.toString('utf8');
  }
  throw new Error(`CSV not found: *${suffix}`);
}

function loadLocalDir(dir) {
  // dir 配下を再帰的に走査し、対象CSV（またはZIP）を集める
  const found = new Map();
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.csv')) found.set(name, readFileSync(p, 'utf8'));
      else if (name.endsWith('.zip')) {
        for (const [zn, zd] of unzipEntries(readFileSync(p))) found.set(basename(zn), zd.toString('utf8'));
      }
    }
  };
  walk(dir);
  const get = (suffix) => {
    for (const [name, text] of found) if (name.endsWith(suffix)) return text;
    throw new Error(`local CSV not found: *${suffix} in ${dir}`);
  };
  return get;
}

// ---------------------------------------------------------------------------
// 変換ヘルパ
// ---------------------------------------------------------------------------
const numOrNull = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s === '' || s === '－' || s === '-' || s === '計不') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const strOrNull = (v) => {
  const s = (v ?? '').toString().trim();
  return s === '' ? null : s;
};
// 発走時刻 "1045" → "10:45"
const postTime = (v) => {
  const s = (v ?? '').toString().trim();
  if (!/^\d{3,4}$/.test(s)) return strOrNull(s);
  const t = s.padStart(4, '0');
  return `${t.slice(0, 2)}:${t.slice(2)}`;
};
// 負担重量：数値なら数値、減量記号付き（例 "☆630"）なら文字列のまま
const weightVal = (v) => {
  const s = (v ?? '').toString().trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
};

const raceKey = (venue, date, raceNo) => `${venue}|${date}|${raceNo}`;

// payback 1行 → payouts 配列（同着等で複数行ある場合は呼び出し側でマージ）
function paybackRowToPayouts(r) {
  const out = [];
  const add = (betType, comboParts, payout, popularity) => {
    const pay = numOrNull(payout);
    if (pay === null) return;
    const combo = comboParts.map(x => (x ?? '').toString().trim()).filter(x => x !== '');
    if (combo.length === 0) return; // 中止（全額返還）行は組番が空 → 収録しない
    out.push({ betType, combination: combo.join('-'), payout: pay, popularity: numOrNull(popularity) });
  };
  add('単勝', [r['単勝組番']], r['単勝払戻金（円）'], r['単勝人気']);
  for (let i = 1; i <= 3; i++) {
    add('複勝', [r[`複勝組番${i}`]], r[`複勝払戻金${i}（円）`], r[`複勝人気${i}`]);
  }
  add('枠複', [r['枠複組番1'], r['枠複組番2']], r['枠複払戻金（円）'], r['枠複人気']);
  add('枠単', [r['枠単組番1'], r['枠単組番2']], r['枠単払戻金（円）'], r['枠単人気']);
  add('馬複', [r['馬複組番1'], r['馬複組番2']], r['馬複払戻金（円）'], r['馬複人気1']);
  add('馬単', [r['馬単組番1'], r['馬単組番2']], r['馬単払戻金（円）'], r['馬単人気1']);
  for (let i = 1; i <= 3; i++) {
    add('ワイド', [r[`ワイド組番${i}馬番1`], r[`ワイド組番${i}馬番2`]], r[`ワイド払戻金${i}（円）`], r[`ワイド人気${i}`]);
  }
  add('３連複', [r['３連複組番馬番1'], r['３連複組番馬番2'], r['３連複組番馬番3']], r['３連複払戻金（円）'], r['３連複人気']);
  add('３連単', [r['３連単組番馬番1'], r['３連単組番馬番2'], r['３連単組番馬番3']], r['３連単払戻金（円）'], r['３連単人気']);
  return out;
}

// ---------------------------------------------------------------------------
// メイン変換
// ---------------------------------------------------------------------------
function buildJson({ racelistCsv, horselistCsv, paybackCsv, oddsCsv }) {
  const racelist = toObjects(parseCsv(racelistCsv));
  const horselist = toObjects(parseCsv(horselistCsv));
  const payback = toObjects(parseCsv(paybackCsv));
  const oddsRows = toObjects(parseCsv(oddsCsv));

  // 対象日（当日ファイルは単一日。最頻の日付を採用）
  const dateCount = new Map();
  for (const r of racelist) dateCount.set(r['競走年月日'], (dateCount.get(r['競走年月日']) || 0) + 1);
  const ymd = [...dateCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

  // 馬リストをレースキーで索引
  const horsesByRace = new Map();
  for (const h of horselist) {
    const k = raceKey(h['競馬場'], h['競走年月日'], h['レース番号']);
    if (!horsesByRace.has(k)) horsesByRace.set(k, []);
    horsesByRace.get(k).push(h);
  }

  // 払戻をレースキーでマージ（同着=複数行に対応）
  const payoutsByRace = new Map();
  for (const p of payback) {
    const k = raceKey(p['競馬場'], p['競走年月日'], p['レース番号']);
    const arr = payoutsByRace.get(k) || [];
    arr.push(...paybackRowToPayouts(p));
    payoutsByRace.set(k, arr);
  }

  // オッズをレースキーで索引（単勝は馬ごとの表示にも使う）
  const oddsByRace = new Map();
  const winOddsByRace = new Map(); // raceKey -> Map(馬番 -> {odds, popularity})
  for (const o of oddsRows) {
    const k = raceKey(o['競馬場'], o['競走年月日'], o['レース番号']);
    if (!oddsByRace.has(k)) oddsByRace.set(k, []);
    oddsByRace.get(k).push(o);
    if (o['賭式'] === '単勝') {
      if (!winOddsByRace.has(k)) winOddsByRace.set(k, new Map());
      winOddsByRace.get(k).set((o['番号1'] || '').trim(), {
        odds: numOrNull(o['オッズ']),
        popularity: numOrNull(o['人気']),
      });
    }
  }

  const venuesMap = new Map();
  for (const r of racelist) {
    const venueName = r['競馬場'];
    const k = raceKey(venueName, r['競走年月日'], r['レース番号']);
    const horses = (horsesByRace.get(k) || []).slice().sort((a, b) => Number(a['馬番']) - Number(b['馬番']));
    const winOdds = winOddsByRace.get(k) || new Map();

    const entries = horses.map(h => {
      const marginRaw = (h['着差'] || '').trim();
      const isStatus = STATUS_MARGINS.has(marginRaw);
      const finishNum = numOrNull(h['着順']);
      const win = winOdds.get((h['馬番'] || '').trim());
      return {
        frame: numOrNull(h['枠番']),
        number: numOrNull(h['馬番']),
        name: strOrNull(h['馬名']),
        sexAge: strOrNull(`${(h['性'] || '').trim()}${(h['齢'] || '').trim()}`),
        weight: weightVal(h['負担重量']),
        jockey: strOrNull(h['騎手名']),
        trainer: strOrNull(h['調教師']),
        horseWeight: numOrNull(h['馬体重']),
        odds: win ? win.odds : null,
        popularity: win ? win.popularity : numOrNull(h['人気']),
        finish: isStatus ? marginRaw : finishNum,
        time: isStatus ? null : strOrNull(h['タイム']),
        margin: isStatus ? null : strOrNull(h['着差']),
        // 成績系（公式CSVの直接項目。予想の評価材料として追加 2026-12-24 工程4）
        careerRecord: strOrNull(h['全成績']),
        venueRecord: strOrNull(h['当競馬場成績']),
        distanceRecord: strOrNull(h['うち当距離成績']),
        bestTime: strOrNull(h['最高タイム']),
      };
    });

    // 結果：数値の着順が1頭でもあれば確定扱い。全頭が「競走取止め」等の中止レースは result: null
    let result = null;
    const finished = entries.filter(e => typeof e.finish === 'number');
    if (finished.length > 0) {
      const order = finished.slice()
        .sort((a, b) => (a.finish - b.finish) || (a.number - b.number))
        .map(e => e.number);
      result = { finishOrder: order, payouts: payoutsByRace.get(k) || [] };
    }

    // オッズ（券種別・全組合せ。ただし３連単のみ人気上位 TRIFECTA_TOP 件に制限）
    const rawOdds = oddsByRace.get(k) || [];
    const trifecta = rawOdds.filter(o => o['賭式'] === '３連単')
      .sort((a, b) => (numOrNull(a['人気']) ?? 1e9) - (numOrNull(b['人気']) ?? 1e9))
      .slice(0, TRIFECTA_TOP);
    const odds = rawOdds.filter(o => o['賭式'] !== '３連単').concat(trifecta).map(o => {
      const combo = [o['番号1'], o['番号2'], o['番号3']]
        .map(x => (x ?? '').toString().trim()).filter(x => x !== '').join('-');
      const item = {
        betType: o['賭式'],
        combination: combo,
        odds: numOrNull(o['オッズ']),
        popularity: numOrNull(o['人気']),
      };
      const max = numOrNull(o['オッズ（最大）']);
      if (max !== null) item.oddsMax = max; // 複勝・ワイドのレンジ表示（最大値）がある場合のみ
      return item;
    });

    const race = {
      raceNo: numOrNull(r['レース番号']),
      postTime: postTime(r['発走時刻']),
      name: strOrNull(r['レース名']),
      surface: strOrNull(r['芝ダート区分']),
      courseDirection: strOrNull(r['回り']),
      distance: numOrNull(r['距離']),
      weather: strOrNull(r['天候']),
      trackCondition: strOrNull(r['馬場']),
      entriesCount: numOrNull(r['頭数']) ?? entries.length,
      entries,
      result,
      odds,
    };

    if (!venuesMap.has(venueName)) {
      venuesMap.set(venueName, {
        venueCode: VENUE_CODES[venueName] || venueName,
        venueName,
        sourceType: venueName === '帯広' ? 'BANEI' : 'NAR',
        races: [],
      });
    }
    venuesMap.get(venueName).races.push(race);
  }

  const venues = [...venuesMap.values()];
  for (const v of venues) v.races.sort((a, b) => a.raceNo - b.raceNo);

  const nowJst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const generatedAt = nowJst.toISOString().replace('Z', '+09:00');

  return {
    version: 1,
    generatedAt,
    date,
    source: 'nar-official-csv',
    oddsNote: `３連単オッズは人気上位${TRIFECTA_TOP}件のみ収録（他券種は全組合せ）`,
    venues,
  };
}

// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const localIdx = args.indexOf('--local');
  const outIdx = args.indexOf('--out');
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : join(repoRoot, 'data/keiba/today.generated.json');

  let texts;
  if (localIdx >= 0) {
    const get = loadLocalDir(args[localIdx + 1]);
    texts = {
      racelistCsv: get('_racelist.csv'),
      horselistCsv: get('_horselist.csv'),
      paybackCsv: get('_payback.csv'),
      oddsCsv: get('_odds.csv'),
    };
  } else {
    const [raceFiles, oddsFiles] = await Promise.all([fetchZip(RACE_URL), fetchZip(ODDS_URL)]);
    texts = {
      racelistCsv: pickCsv(raceFiles, '_racelist.csv'),
      horselistCsv: pickCsv(raceFiles, '_horselist.csv'),
      paybackCsv: pickCsv(raceFiles, '_payback.csv'),
      oddsCsv: pickCsv(oddsFiles, '_odds.csv'),
    };
  }

  let json = buildJson(texts);
  // 中央(JRA)の開催場は別ワークフローが書き込む。上書きで消さないよう、同日分を引き継ぐ。
  let existing = null;
  try { existing = JSON.parse(readFileSync(outPath, 'utf8')); } catch { /* 無ければ引き継ぎなし */ }
  json = carryOverJra(json, existing);
  mkdirSync(dirname(outPath), { recursive: true });
  // 生成JSONは機械可読専用（HPがfetchして読む）のため、サイズ削減を優先しインデントなしで書く
  writeFileSync(outPath, JSON.stringify(json) + '\n', 'utf8');

  const raceCount = json.venues.reduce((s, v) => s + v.races.length, 0);
  const horseCount = json.venues.reduce((s, v) => s + v.races.reduce((a, r) => a + r.entries.length, 0), 0);
  const resultCount = json.venues.reduce((s, v) => s + v.races.filter(r => r.result).length, 0);
  console.log(`wrote ${outPath}`);
  console.log(`date=${json.date} venues=${json.venues.length} races=${raceCount} horses=${horseCount} racesWithResult=${resultCount}`);
}

main().catch(err => { console.error(err); process.exit(1); });

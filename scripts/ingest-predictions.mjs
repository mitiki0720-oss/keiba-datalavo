// 競馬予想txt（1R=1ファイル）を取り込み、公開JSON
// data/keiba/predictions.generated.json（recordListのみ・compact）へ反映する。
//
// 使い方:
//   node scripts/ingest-predictions.mjs <txtファイル> [追加のtxt...]
//   node scripts/ingest-predictions.mjs --dir <予想フォルダ>   （*.txt を全部）
//   オプション: --out <出力先JSON>  --now <ISO時刻>（テスト用に保存時刻を固定）
//
// 仕様（競馬予想ルール v1.0／prediction-format.md v0.1）:
// - 固定ヘッダーと【買い目】行を厳密パースし、構造化ticketsを正本として保存する。
// - 正式（analysisTimeClass=PRE_START）は tickets と投資額を持つ。
// - 発走後参考（それ以外）は predictionScope=reference とし、tickets は空・
//   投資0で保存する（原文 predictionText には元の買い目が残るが、精算には使わない）。
// - recordedSavedAt は取り込み（＝公開生成）の実時刻。締切（発走時刻）より
//   前に保存された正式分だけ recordedSaveState=validated になる。
// - QAに失敗したファイルは取り込まず、理由を表示して終了コード1で終わる。
// - 運用日（日本時間 現在−2時間の日付。02:00で切り替わる）より前の日付の記録は、
//   取り込みのたびに公開JSONから削除する（未来日は残す）。

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { operationalDate } from './lib/operational-date.mjs';

const TICKET_RE = /^(\d{2}) \| 3連単 \| (\d{1,2}-\d{1,2}-\d{1,2}) \| (厚め|本線|穴|大穴)$/;
const TIER_ORDER = { '厚め': 0, '本線': 1, '穴': 2, '大穴': 3 };
const ENTRY_RE = /^\d+ \| \d+ \| /;

function nowJstIso(d = new Date()) {
  // ISO 8601 with +09:00 offset
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${jst.getUTCFullYear()}-${p(jst.getUTCMonth() + 1)}-${p(jst.getUTCDate())}` +
    `T${p(jst.getUTCHours())}:${p(jst.getUTCMinutes())}:${p(jst.getUTCSeconds())}+09:00`;
}

function fail(msg) {
  console.error('QA NG: ' + msg);
  process.exitCode = 1;
  return null;
}

function parsePrediction(text, fileName) {
  const lines = text.split(/\r?\n/);
  // タイトル行 【YYYY-MM-DD 会場名 ○R】
  const titleLine = lines.find((l) => /^【\d{4}-\d{2}-\d{2} .+ \d+R】$/.test(l.trim()));
  if (!titleLine) return fail(`${fileName}: タイトル行が見つからない`);
  const tm = titleLine.trim().match(/^【(\d{4}-\d{2}-\d{2}) (.+) (\d+)R】$/);
  const title = { date: tm[1], venue: tm[2], raceNo: Number(tm[3]) };

  // 固定ヘッダー（最初のセクション見出しまで）
  const header = {};
  for (const l of lines) {
    if (/^【.+】$/.test(l.trim()) && !/^\【\d/.test(l.trim())) break;
    const m = l.match(/^([a-zA-Z]+):\s*(.+)$/);
    if (m) header[m[1]] = m[2].trim();
  }
  const need = ['date', 'venue', 'venueCode', 'sourceType', 'race', 'postTime',
    'purchasePoints', 'investmentYen', 'analysisTimeClass'];
  for (const k of need) {
    if (!header[k]) return fail(`${fileName}: ヘッダー ${k} がない`);
  }
  const raceNo = Number(header.race.replace('R', ''));
  if (header.date !== title.date || header.venue !== title.venue || raceNo !== title.raceNo) {
    return fail(`${fileName}: ヘッダーとタイトル行が不一致`);
  }
  const purchasePoints = Number(header.purchasePoints);
  const investmentYen = Number(header.investmentYen);
  if (investmentYen !== purchasePoints * 100) {
    return fail(`${fileName}: investmentYen (${investmentYen}) != purchasePoints×100 (${purchasePoints * 100})`);
  }

  // セクション分割
  const sections = {};
  let cur = null;
  for (const l of lines) {
    const sm = l.trim().match(/^【(出走表|馬場・コース|展開|買い目|設計メモ)】$/);
    if (sm) { cur = sm[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(l);
  }
  if (!sections['買い目'] || !sections['出走表'] || !sections['設計メモ']) {
    return fail(`${fileName}: 必須セクション不足`);
  }

  // 出走表の頭数（取消後）
  const entriesCount = sections['出走表'].filter((l) => ENTRY_RE.test(l.trim())).length;
  const expectedPoints = Math.min(entriesCount, 15);
  if (purchasePoints !== expectedPoints) {
    return fail(`${fileName}: purchasePoints (${purchasePoints}) != min(出走頭数 ${entriesCount}, 15)`);
  }

  // 買い目（厳密パース）
  const ticketLines = sections['買い目'].map((l) => l.trim()).filter((l) => l !== '');
  const tickets = [];
  let lastTier = -1;
  for (let i = 0; i < ticketLines.length; i++) {
    const m = ticketLines[i].match(TICKET_RE);
    if (!m) return fail(`${fileName}: 買い目行が形式不一致: ${ticketLines[i]}`);
    if (Number(m[1]) !== i + 1) return fail(`${fileName}: 買い目連番が ${i + 1} でない: ${ticketLines[i]}`);
    if (TIER_ORDER[m[3]] < lastTier) return fail(`${fileName}: 区分の並び順が不正: ${ticketLines[i]}`);
    lastTier = TIER_ORDER[m[3]];
    tickets.push({ no: Number(m[1]), betType: '3連単', combination: m[2], tier: m[3] });
  }
  if (tickets.length !== purchasePoints) {
    return fail(`${fileName}: 買い目行数 (${tickets.length}) != purchasePoints (${purchasePoints})`);
  }
  const combos = new Set(tickets.map((t) => t.combination));
  if (combos.size !== tickets.length) return fail(`${fileName}: 買い目に重複あり`);

  // 設計メモから race_id と レース名
  const memo = sections['設計メモ'].join('\n');
  const ridM = memo.match(/race_id:\s*(\S+)/);
  if (!ridM) return fail(`${fileName}: 設計メモに race_id がない`);
  const raceId = ridM[1];
  const expectedId = `${header.sourceType}-${header.date}-${header.venueCode}-${raceNo}`;
  if (raceId !== expectedId) {
    return fail(`${fileName}: race_id (${raceId}) != 期待値 (${expectedId})`);
  }
  const nameM = memo.match(/レース名：(.+)/);
  const raceName = nameM ? nameM[1].replace(/（.*$/, '').trim() : null;

  return {
    raceId,
    date: header.date,
    venue: header.venue,
    venueCode: header.venueCode,
    sourceType: header.sourceType,
    raceNo,
    raceName,
    postTime: header.postTime,
    analysisTimeClass: header.analysisTimeClass,
    purchasePoints,
    investmentYen,
    tickets,
    predictionText: text.replace(/\r\n/g, '\n').trim() + '\n',
    sourceFile: fileName,
  };
}

function main() {
  const args = process.argv.slice(2);
  let out = 'data/keiba/predictions.generated.json';
  let nowIso = null;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') out = args[++i];
    else if (args[i] === '--now') nowIso = args[++i];
    else if (args[i] === '--dir') {
      const dir = args[++i];
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) {
        files.push(join(dir, f));
      }
    } else files.push(args[i]);
  }
  if (!files.length) {
    console.error('使い方: node scripts/ingest-predictions.mjs <txt...> | --dir <folder>');
    process.exit(1);
  }
  const savedAt = nowIso || nowJstIso();

  let existing = { version: 1, generatedAt: null, recordList: [] };
  if (existsSync(out)) {
    try { existing = JSON.parse(readFileSync(out, 'utf8')); } catch { /* 新規扱い */ }
  }
  const byId = new Map((existing.recordList || []).map((r) => [r.raceId, r]));

  for (const f of files) {
    const parsed = parsePrediction(readFileSync(f, 'utf8'), basename(f));
    if (!parsed) continue;
    const cutoff = `${parsed.date}T${parsed.postTime}:00+09:00`;
    const formal = parsed.analysisTimeClass === 'PRE_START';
    const rec = {
      raceId: parsed.raceId,
      date: parsed.date,
      venueName: parsed.venue,
      venueCode: parsed.venueCode,
      sourceType: parsed.sourceType,
      raceNo: parsed.raceNo,
      raceName: parsed.raceName,
      postTime: parsed.postTime,
      cutoff,
      predictionScope: formal ? 'formal' : 'reference',
      analysisTimeClass: parsed.analysisTimeClass,
      purchasePoints: formal ? parsed.purchasePoints : 0,
      investmentYen: formal ? parsed.investmentYen : 0,
      nominalPoints: parsed.purchasePoints,
      nominalInvestmentYen: parsed.investmentYen,
      tickets: formal ? parsed.tickets : [],
      predictionText: parsed.predictionText,
      recordedSavedAt: savedAt,
      recordedSaveState: formal && savedAt < cutoff ? 'validated' : null,
      sourceFile: parsed.sourceFile,
    };
    byId.set(rec.raceId, rec);
    console.log(`OK: ${rec.raceId} (${rec.predictionScope}` +
      (rec.predictionScope === 'formal' ? `, ${rec.tickets.length}点, ${rec.investmentYen}円` : '') + ')');
  }
  if (process.exitCode) {
    console.error('QA失敗があったため、出力は書き換えていません');
    return;
  }
  const opDate = operationalDate(nowIso ? new Date(nowIso).getTime() : Date.now());
  const pruned = [...byId.values()].filter((r) => r.date < opDate);
  for (const r of pruned) byId.delete(r.raceId);
  if (pruned.length) console.log(`PRUNED: 運用日 ${opDate} より前の ${pruned.length} 件を公開JSONから削除`);
  const recordList = [...byId.values()].sort((a, b) =>
    (a.date + a.venueCode + String(a.raceNo).padStart(2, '0')) <
    (b.date + b.venueCode + String(b.raceNo).padStart(2, '0')) ? -1 : 1);
  const outData = { version: 1, generatedAt: savedAt, recordList };
  writeFileSync(out, JSON.stringify(outData));
  console.log(`WROTE: ${out} (${recordList.length} records, ${JSON.stringify(outData).length} bytes)`);
}

main();

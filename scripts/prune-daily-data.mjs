// 毎日 JST 02:00 に走る掃除。運用日より前のデータをHP用JSONから消す。
//   - data/keiba/predictions.generated.json : date < 運用日 の記録を削除（未来日は残す）
//   - data/keiba/today.generated.json       : date < 運用日 なら空のデータ（venues なし）にする
// 使い方: node scripts/prune-daily-data.mjs [--now <ISO時刻>]   （--now はテスト用）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operationalDate } from './lib/operational-date.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const nowIdx = args.indexOf('--now');
const now = nowIdx >= 0 ? new Date(args[nowIdx + 1]).getTime() : Date.now();
if (Number.isNaN(now)) { console.error('--now の時刻が読めません'); process.exit(1); }
const opDate = operationalDate(now);
const stamp = new Date(now + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
console.log(`operational date: ${opDate}`);

const predPath = join(root, 'data/keiba/predictions.generated.json');
if (existsSync(predPath)) {
  const doc = JSON.parse(readFileSync(predPath, 'utf8'));
  const before = (doc.recordList || []).length;
  doc.recordList = (doc.recordList || []).filter((r) => r && r.date >= opDate);
  const removed = before - doc.recordList.length;
  if (removed > 0) {
    doc.generatedAt = stamp;
    writeFileSync(predPath, JSON.stringify(doc));
  }
  console.log(`predictions: ${before} -> ${doc.recordList.length} (removed ${removed})`);
}

const todayPath = join(root, 'data/keiba/today.generated.json');
if (existsSync(todayPath)) {
  const doc = JSON.parse(readFileSync(todayPath, 'utf8'));
  if (doc.date && doc.date < opDate) {
    const empty = { version: 1, generatedAt: stamp, date: opDate, source: doc.source || 'mixed', oddsNote: doc.oddsNote || '', venues: [] };
    writeFileSync(todayPath, JSON.stringify(empty));
    console.log(`today: ${doc.date} -> reset to ${opDate} (no venues)`);
  } else {
    console.log(`today: ${doc.date} kept`);
  }
}

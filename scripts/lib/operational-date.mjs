// 運用日（operational date）: 日本時間で「現在 − 2時間」の日付。
// 日本時間の 02:00 に日付が切り替わる（00:00〜01:59 は前日扱い）。
// 画面・予想の取り込み・毎日の掃除・JRA更新が、すべて同じ計算を使う。
export function operationalDate(now = Date.now()) {
  // UTC + 9時間(JST) − 2時間 = UTC + 7時間
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

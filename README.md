# keiba-datalavo
KURARI DATA LAVO - Horse Racing Edition (JRA/NAR race data, predictions and review)

## 公開するデータは「当日分だけ」
- 日付の切り替えは **日本時間 02:00**（00:00〜01:59 は前日扱い）。`scripts/lib/operational-date.mjs` に計算をまとめ、画面・予想の取り込み・毎日の掃除・JRA更新が同じ計算を使う。
- 画面（`assets/app.js`）は、今日のデータと今日の予想だけを表示する。02:00を過ぎると自動で読み直す。
- 毎日 02:00 に `reset-keiba-daily-feeds` が、前日までの予想と今日のレースをJSONから消す（`scripts/prune-daily-data.mjs`）。
- 予想の取り込み（`scripts/ingest-predictions.mjs`）も、運用日より前の記録は取り込みのたびに消す（未来日は残す）。
- 過去分の控えはリポジトリの外に保管する前提（Gitの履歴には残る）。

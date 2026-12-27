// 地方(NAR)の更新は today.generated.json を丸ごと作り直す。
// その際、同じ日付の既存ファイルに入っている中央(JRA)の開催場が消えないよう引き継ぐ。
// 日付が違う(日替わり)場合や、JRAが無い場合は何もしない。
export function carryOverJra(json, existing) {
  if (!json || !existing || existing.date !== json.date || !Array.isArray(existing.venues)) return json;
  const jra = existing.venues.filter((v) => v && v.sourceType === 'JRA');
  if (!jra.length) return json;
  return { ...json, venues: [...json.venues.filter((v) => v.sourceType !== 'JRA'), ...jra] };
}

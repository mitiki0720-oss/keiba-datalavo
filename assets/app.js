/* KURARI DATA LAVO - HORSE RACING EDITION (static, no build)
   Data: data/keiba/today.generated.json / data/keiba/predictions.generated.json
   Missing fields are treated as absent (never fatal). */
(function () {
  "use strict";

  var PAGES = ["dashboard-page", "races-page", "prediction-page", "review-page"];
  var TODAY_URL = "data/keiba/today.generated.json";
  var PREDICTIONS_URL = "data/keiba/predictions.generated.json";

  var state = {
    today: null,
    todayError: null,
    predictions: null,
    predictionsLoaded: false,
    venueIndex: 0,
    raceIndex: 0,
    opDate: null, // 運用日（日本時間 現在−2時間の日付。02:00で切り替わる）
    predType: "all", // all | JRA | NAR | BANEI
    predVenue: null, // "sourceType|venueName"
    predRace: null, // raceNo
  };

  function $(id) { return document.getElementById(id); }
  // 運用日: 日本時間で「現在−2時間」の日付（UTC+7時間）。00:00〜01:59は前日扱い。
  function operationalDate() {
    return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  }
  state.opDate = operationalDate();
  function esc(s) {
    if (s === null || s === undefined) return "";
    return String(s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function val(v, fallback) {
    return (v === null || v === undefined || v === "") ? (fallback || "―") : v;
  }
  function has(v) { return !(v === null || v === undefined || v === ""); }
  function yen(n) { return Number(n || 0).toLocaleString("ja-JP") + "円"; }
  function signedYen(n) { return (n > 0 ? "+" : "") + yen(n); }
  function sourceBadge(sourceType) {
    if (sourceType === "BANEI") return ' <span class="badge badge-banei">ばんえい</span>';
    if (sourceType === "JRA") return ' <span class="badge">中央</span>';
    if (sourceType === "NAR") return ' <span class="badge badge-nar">地方</span>';
    return "";
  }
  function typeClass(sourceType) {
    return sourceType === "NAR" ? "t-nar" : (sourceType === "BANEI" ? "t-banei" : "");
  }
  function formatDateTime(iso) {
    if (!iso) return "―";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function emptyState(msg) {
    return '<div class="empty-state">' + esc(msg) + "</div>";
  }
  function metaText() {
    return "対象日：" + val(state.today && state.today.date) +
      "／生成時刻：" + formatDateTime(state.today && state.today.generatedAt);
  }

  /* ---------- live clock (JST) ---------- */
  function startClock() {
    var dEl = $("clock-date"), tEl = $("clock-time");
    if (!dEl || !tEl || !window.Intl || !Intl.DateTimeFormat) return;
    var dateFmt = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", weekday: "short",
    });
    var timeFmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    });
    function tick() {
      if (operationalDate() !== state.opDate) { location.reload(); return; } // 02:00で今日が変わったら読み直す
      var now = new Date();
      dEl.textContent = dateFmt.format(now);
      tEl.textContent = timeFmt.format(now);
    }
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- routing ---------- */
  function currentPage() {
    var h = (location.hash || "").replace(/^#/, "");
    return PAGES.indexOf(h) >= 0 ? h : "dashboard-page";
  }
  function renderRoute() {
    var page = currentPage();
    PAGES.forEach(function (p) {
      var el = $(p);
      if (el) el.hidden = p !== page;
    });
    var links = document.querySelectorAll("[data-nav]");
    for (var i = 0; i < links.length; i++) {
      var on = links[i].getAttribute("data-nav") === page;
      links[i].classList.toggle("active", on);
      if (on) links[i].setAttribute("aria-current", "page");
      else links[i].removeAttribute("aria-current");
    }
    if (page === "prediction-page") loadPredictions();
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", renderRoute);

  /* ---------- data ---------- */
  function fetchJson(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function loadToday() {
    return fetchJson(TODAY_URL).then(function (data) {
      // 運用日と違う日のデータは表示しない（前日分は02:00で画面から消える）
      state.today = (data && data.date === state.opDate) ? data : null;
    }).catch(function (err) {
      state.todayError = err;
      state.today = null;
    }).then(function () {
      renderDashboard();
      renderToday();
      renderReview();
      fetchPredictions().then(renderReview);
    });
  }

  function venues() {
    return (state.today && Array.isArray(state.today.venues)) ? state.today.venues : [];
  }
  function racesOf(venue) {
    return (venue && Array.isArray(venue.races)) ? venue.races : [];
  }

  /* ---------- Dashboard ---------- */
  function statCard(label, value, unit, sub, cls) {
    return '<div class="stat"><div class="stat-label">' + esc(label) + "</div>" +
      '<div class="stat-value' + (cls ? " " + cls : "") + '">' + value +
      (unit ? "<small>" + esc(unit) + "</small>" : "") + "</div>" +
      (sub ? '<div class="stat-sub">' + esc(sub) + "</div>" : "") + "</div>";
  }

  function renderDashboard() {
    var meta = $("dashboard-meta");
    var box = $("dashboard-content");
    if (!box) return;
    if (state.todayError || !state.today) {
      if (meta) meta.textContent = "本日のデータはまだ生成されていません。";
      box.innerHTML = emptyState("本日のレースデータはまだありません。データが生成されると、ここに今日の開催場が表示されます。");
      return;
    }
    if (meta) meta.textContent = metaText();
    var vs = venues();
    if (!vs.length) {
      box.innerHTML = emptyState("本日の開催はありません。");
      return;
    }
    var total = 0, jra = 0, nar = 0, banei = 0;
    vs.forEach(function (v) {
      total += racesOf(v).length;
      if (v.sourceType === "JRA") jra++;
      else if (v.sourceType === "BANEI") banei++;
      else nar++;
    });
    var parts = [];
    if (jra) parts.push("中央 " + jra);
    if (nar) parts.push("地方 " + nar);
    if (banei) parts.push("ばんえい " + banei);

    var html = '<div class="stat-grid">' +
      statCard("TODAY VENUES", vs.length, "場", parts.join("／")) +
      statCard("TOTAL RACES", total, "R", "全開催場の合計") +
      statCard("BREAKDOWN", jra + " / " + nar + (banei ? " / " + banei : ""), "",
        "中央 / 地方" + (banei ? " / ばんえい" : "")) +
      "</div>";

    html += '<div class="section"><div class="section-head">' +
      '<span class="section-eyebrow">TODAY\'S VENUES</span>' +
      '<h3 class="section-title">今日の開催場</h3>' +
      '<p class="section-note">開催場をひらくと、そのまま出走表へ進めます。</p></div>' +
      '<div class="card-grid">';
    vs.forEach(function (v, i) {
      var races = racesOf(v);
      var times = races.map(function (r) { return r && r.postTime; }).filter(Boolean).sort();
      var first = times.length ? times[0] : "―";
      var last = times.length ? times[times.length - 1] : "―";
      html += '<a class="venue-card ' + typeClass(v.sourceType) + '" href="#races-page" data-venue-link="' + i + '">' +
        "<h3>" + esc(val(v.venueName, "開催場")) + sourceBadge(v.sourceType) + "</h3>" +
        '<div class="venue-big">' + races.length + "<small>レース</small></div>" +
        '<div class="venue-times"><span class="chip">最初の発走 <b>' + esc(first) + "</b></span>" +
        '<span class="chip">最終発走 <b>' + esc(last) + "</b></span></div>" +
        '<span class="venue-go" aria-hidden="true">→</span></a>';
    });
    html += "</div></div>";
    box.innerHTML = html;
  }

  /* ---------- Today ---------- */
  function renderToday() {
    var meta = $("today-meta");
    var box = $("today-content");
    if (!box) return;
    if (state.todayError || !state.today) {
      if (meta) meta.textContent = "本日のデータはまだ生成されていません。";
      box.innerHTML = emptyState("本日のレースデータはまだありません。");
      return;
    }
    if (meta) meta.textContent = metaText();
    var vs = venues();
    if (!vs.length) {
      box.innerHTML = emptyState("本日の開催はありません。");
      return;
    }
    if (state.venueIndex >= vs.length) state.venueIndex = 0;
    var venue = vs[state.venueIndex];
    var races = racesOf(venue);
    if (state.raceIndex >= races.length) state.raceIndex = 0;

    var html = '<div class="section"><div class="section-head">' +
      '<span class="section-eyebrow">PICK A TRACK</span>' +
      '<h3 class="section-title">開催場を選ぶ</h3></div>' +
      '<div class="tabs" role="group" aria-label="開催場">';
    vs.forEach(function (v, i) {
      html += '<button type="button" class="tab" data-venue="' + i + '" aria-pressed="' + (i === state.venueIndex) + '">' +
        esc(val(v.venueName, "開催場")) + sourceBadge(v.sourceType) + "</button>";
    });
    html += "</div></div>";

    html += '<div class="section"><div class="section-head">' +
      '<span class="section-eyebrow">PICK A RACE</span>' +
      '<h3 class="section-title">レースを選ぶ</h3></div>';
    if (!races.length) {
      html += emptyState("このレースの情報はまだありません。") + "</div>";
    } else {
      html += '<div class="race-tabs" role="group" aria-label="レース">';
      races.forEach(function (r, i) {
        r = r || {};
        html += '<button type="button" class="race-tab' + (r.result ? " done" : "") + '" data-race="' + i +
          '" aria-pressed="' + (i === state.raceIndex) + '">' +
          '<span class="rn">' + esc(r.raceNo != null ? r.raceNo : (i + 1)) + 'R</span>' +
          '<span class="rt">' + esc(val(r.postTime)) + "</span></button>";
      });
      html += "</div></div>";
      html += '<div class="panel">' + raceDetailHtml(venue, races[state.raceIndex]) + "</div>";
    }
    box.innerHTML = html;
  }

  function raceDetailHtml(venue, race) {
    race = race || {};
    var entries = Array.isArray(race.entries) ? race.entries : [];
    var chips = [];
    chips.push('<span class="chip">発走 <b>' + esc(val(race.postTime)) + "</b></span>");
    if (has(race.surface) || has(race.distance)) {
      chips.push('<span class="chip"><b>' + esc(has(race.surface) ? race.surface : "") + " " +
        (has(race.distance) ? esc(race.distance) + "m" : "") + "</b></span>");
    }
    if (has(race.courseDirection)) chips.push('<span class="chip">回り <b>' + esc(race.courseDirection) + "</b></span>");
    if (has(race.weather)) chips.push('<span class="chip">天候 <b>' + esc(race.weather) + "</b></span>");
    if (has(race.trackCondition)) chips.push('<span class="chip">馬場 <b>' + esc(race.trackCondition) + "</b></span>");
    chips.push('<span class="chip">出走頭数 <b>' +
      (race.entriesCount != null ? esc(race.entriesCount) : entries.length) + "</b></span>");
    var head = '<div class="race-head"><h3>' +
      esc(val(venue.venueName, "")) + " " + esc(race.raceNo != null ? race.raceNo + "R" : "") +
      (race.name ? " " + esc(race.name) : "") + sourceBadge(venue.sourceType) + "</h3>" +
      '<div class="race-chips">' + chips.join("") + "</div></div>";
    if (!entries.length) {
      return head + "<br>" + emptyState("出走表はまだ公開されていません。");
    }
    var rows = entries.map(function (e) {
      e = e || {};
      var finished = e.finish !== null && e.finish !== undefined && e.finish !== "";
      var f = Number(e.frame);
      var wakuCls = (f >= 1 && f <= 8) ? " w" + f : "";
      function cell(v, cls) {
        var empty = !has(v);
        return "<td" + (cls || empty ? ' class="' + ((cls || "") + (empty ? " muted" : "")).trim() + '"' : "") + ">" +
          esc(val(v)) + "</td>";
      }
      return "<tr" + (finished ? ' class="finished"' : "") + ">" +
        '<td><span class="waku' + wakuCls + '">' + esc(val(e.frame)) + "</span></td>" +
        '<td><span class="umaban">' + esc(val(e.number)) + "</span></td>" +
        '<td class="horse">' + esc(val(e.name)) + "</td>" +
        cell(e.sexAge) + cell(e.weight, "num") + cell(e.jockey) + cell(e.trainer) +
        cell(e.horseWeight, "num") + cell(e.odds, "num") + cell(e.popularity, "num") +
        cell(e.finish, "fin") +
        "</tr>";
    }).join("");
    return head +
      '<div class="table-wrap" style="margin-top:16px"><table class="entries"><thead><tr>' +
      "<th>枠</th><th>馬番</th><th>馬名</th><th>性齢</th><th class=\"num\">斤量</th>" +
      "<th>騎手</th><th>調教師</th><th class=\"num\">馬体重</th><th class=\"num\">単勝オッズ</th>" +
      "<th class=\"num\">人気</th><th>着順</th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
      (state.today && state.today.oddsNote ? '<p class="note-line" style="margin-top:12px">' + esc(state.today.oddsNote) + "</p>" : "");
  }

  /* ---------- Prediction (recordList only; records dict is never read) ---------- */
  function fetchPredictions() {
    if (state.predictionsLoaded) return Promise.resolve();
    state.predictionsLoaded = true;
    return fetchJson(PREDICTIONS_URL).then(function (data) {
      state.predictions = data || {};
    }).catch(function () {
      state.predictions = null;
    });
  }
  function loadPredictions() {
    fetchPredictions().then(renderPredictions);
  }
  function predictionRecords() {
    var list = (state.predictions && Array.isArray(state.predictions.recordList))
      ? state.predictions.recordList : [];
    return list.filter(function (r) { return r && r.date === state.opDate; });
  }
  function tierClass(t) {
    if (t === "本線") return "tier-honsen";
    if (t === "厚め") return "tier-atsume";
    if (t === "穴") return "tier-ana";
    if (t === "大穴") return "tier-oana";
    return "tier-atsume";
  }
  function typeLabel(t) {
    return t === "JRA" ? "中央" : (t === "NAR" ? "地方" : (t === "BANEI" ? "ばんえい" : t));
  }

  function typeOrder(t) { return t === "JRA" ? 0 : (t === "NAR" ? 1 : 2); }

  function parseSections(text) {
    // 【見出し】で区切る。先頭の【日付 会場 R】は見出し扱い(head)にする。
    var out = [];
    var re = /^【(.+?)】[ \t]*$/gm;
    var m, last = null;
    while ((m = re.exec(text)) !== null) {
      if (last) last.body = text.slice(last.start, m.index).replace(/^\s+|\s+$/g, "");
      last = { title: m[1], start: re.lastIndex, body: "" };
      out.push(last);
    }
    if (last) last.body = text.slice(last.start).replace(/^\s+|\s+$/g, "");
    return out;
  }

  function entriesTableHtml(body) {
    var rows = body.split("\n").map(function (l) { return l.replace(/^\s+|\s+$/g, ""); }).filter(Boolean);
    var parsed = rows.map(function (l) { return l.split(" | "); });
    // 8項目未満の行がある場合は表にせず原文のまま出す
    if (!parsed.length || parsed.some(function (p) { return p.length < 9; })) return null;
    var html = '<div class="table-wrap"><table class="entries pred-entries"><thead><tr>' +
      "<th>馬番</th><th>枠</th><th>馬名</th><th>印</th><th>性齢</th><th>斤量</th><th>騎手</th><th>調教師</th><th>成績・人気など</th>" +
      "</tr></thead><tbody>";
    parsed.forEach(function (p) {
      var w = Number(p[1]);
      var mark = p[3] || "";
      // 9番目の項目は全行「未取得」だったため表示しない(原文コピーには残る)
      var rest = p.slice(9).map(function (s) { return "<span>" + esc(s) + "</span>"; }).join("");
      html += "<tr>" +
        '<td><span class="umaban">' + esc(p[0]) + "</span></td>" +
        '<td><span class="waku w' + (w >= 1 && w <= 8 ? w : 1) + '">' + esc(p[1]) + "</span></td>" +
        '<td class="horse">' + esc(p[2]) + "</td>" +
        '<td><span class="mk mk-' + (mark === "◎" ? "a" : mark === "○" ? "b" : mark === "▲" ? "c" : mark === "☆" ? "d" : mark === "△" ? "e" : "x") + '">' + esc(mark) + "</span></td>" +
        "<td>" + esc(p[4]) + "</td><td>" + esc(p[5]) + "</td><td>" + esc(p[6]) + "</td><td>" + esc(p[7]) + "</td>" +
        '<td class="rest">' + rest + "</td></tr>";
    });
    return html + "</tbody></table></div>";
  }

  function renderPredictions() {
    var meta = $("prediction-meta");
    var box = $("prediction-content");
    if (!box) return;
    var all = predictionRecords();
    if (meta) {
      meta.textContent = "対象日：" + state.opDate +
        (state.predictions && state.predictions.generatedAt
          ? "／生成時刻：" + formatDateTime(state.predictions.generatedAt) : "");
    }
    if (!all.length) {
      box.innerHTML = emptyState("本日の予想はまだありません。");
      return;
    }
    var types = [];
    all.forEach(function (r) { if (r.sourceType && types.indexOf(r.sourceType) < 0) types.push(r.sourceType); });
    types.sort(function (a, b) { return typeOrder(a) - typeOrder(b); });
    if (state.predType !== "all" && types.indexOf(state.predType) < 0) state.predType = "all";
    var list = all.filter(function (r) {
      return state.predType === "all" || r.sourceType === state.predType;
    });

    // 会場ごとにまとめる(JRA→NAR→ばんえい、同種は初出順)
    var order = [], byVenue = {};
    list.forEach(function (r) {
      var key = (r.sourceType || "") + "|" + (r.venueName || "");
      if (!byVenue[key]) { byVenue[key] = []; order.push(key); }
      byVenue[key].push(r);
    });
    order.sort(function (a, b) { return typeOrder(a.split("|")[0]) - typeOrder(b.split("|")[0]); });
    order.forEach(function (k) {
      byVenue[k].sort(function (a, b) { return (a.raceNo || 0) - (b.raceNo || 0); });
    });
    if (!byVenue[state.predVenue]) { state.predVenue = order[0]; state.predRace = null; }
    var recs = byVenue[state.predVenue];
    var cur = recs.filter(function (r) { return r.raceNo === state.predRace; })[0];
    if (!cur) { cur = recs[0]; state.predRace = cur.raceNo; }

    var formalN = list.filter(function (r) { return r.predictionScope === "formal"; }).length;
    var html = '<div class="stat-grid">' +
      statCard("PREDICTIONS", list.length, "R", "本日の予想レース数") +
      statCard("VENUES", order.length, "場", "予想のある開催場") +
      statCard("FORMAL", formalN, "R", "締切前に保存した正式分") +
      "</div>";

    html += '<div class="panel toolbar"><div class="section-head"><span class="section-eyebrow">QUICK SELECT</span>' +
      '<h3 class="section-title">開催場とレースを選ぶ</h3>' +
      '<p class="section-note">開催場とレースを選ぶと、買い目と予想の中身が下に表示されます。日本時間の午前2時に前日分は消えます。</p></div>' +
      '<div class="filter-row"><span class="filter-label">TYPE</span>' +
      '<button type="button" class="tab" data-ptype="all" aria-pressed="' + (state.predType === "all") + '">すべて</button>';
    types.forEach(function (t) {
      html += '<button type="button" class="tab" data-ptype="' + esc(t) + '" aria-pressed="' + (state.predType === t) + '">' +
        esc(typeLabel(t)) + "</button>";
    });
    html += '</div><div class="filter-row"><span class="filter-label">VENUE</span></div><div class="pv-grid">';
    order.forEach(function (key) {
      var rs = byVenue[key];
      var times = rs.map(function (r) { return r.postTime; }).filter(Boolean).sort();
      html += '<button type="button" class="pv-card ' + typeClass(rs[0].sourceType) + '" data-pvenue="' + esc(key) + '" aria-pressed="' + (key === state.predVenue) + '">' +
        '<span class="pv-name">' + esc(val(rs[0].venueName, "開催場")) + sourceBadge(rs[0].sourceType) + "</span>" +
        '<span class="pv-count">' + rs.length + "<small>R 予想</small></span>" +
        '<span class="pv-time">' + esc(times.length ? times[0] + "〜" + times[times.length - 1] : "―") + "</span></button>";
    });
    html += '</div><div class="filter-row"><span class="filter-label">RACE</span></div><div class="race-tabs">';
    recs.forEach(function (r) {
      html += '<button type="button" class="race-tab" data-prace="' + esc(r.raceNo) + '" aria-pressed="' + (r.raceNo === state.predRace) + '">' +
        '<span class="rn">' + esc(r.raceNo) + 'R</span><span class="rt">' + esc(val(r.postTime)) + "</span></button>";
    });
    html += "</div></div>";

    html += predDetailHtml(cur);
    box.innerHTML = html;
  }

  function predDetailHtml(rec) {
    var formal = rec.predictionScope === "formal";
    var scopeBadge = formal ? '<span class="badge badge-formal">正式</span>' : '<span class="badge badge-ref">参考</span>';
    var stateBadge = rec.recordedSaveState === "validated" ? '<span class="badge">締切前保存</span>' : "";

    // ---- 左: 買い目 ----
    var left = '<div class="panel pred-left"><div class="section-head"><span class="section-eyebrow">TICKETS</span>' +
      '<h3 class="section-title">買い目</h3></div>' +
      '<div class="pred-race-title"><b>' + esc(val(rec.venueName, "")) + " " + esc(rec.raceNo) + "R</b>" +
      (rec.raceName ? "<span>" + esc(rec.raceName) + "</span>" : "") + "</div>" +
      '<div class="pred-badges">' + sourceBadge(rec.sourceType) + scopeBadge + stateBadge + "</div>" +
      '<div class="info-grid">' +
      infoCell("発走", val(rec.postTime)) +
      infoCell(formal ? "買い目点数" : "名目点数", (formal ? val(rec.purchasePoints, 0) : (rec.nominalPoints || 0)) + "点") +
      infoCell(formal ? "投資" : "名目投資", yen(formal ? rec.investmentYen : rec.nominalInvestmentYen)) +
      infoCell("保存", formatDateTime(rec.recordedSavedAt)) + "</div>";
    if (!formal) left += '<p class="note-line">発走後に保存した参考分です。成績の精算対象外です。</p>';

    var tickets = Array.isArray(rec.tickets) ? rec.tickets : [];
    if (tickets.length) {
      var tiers = [], by = {};
      tickets.forEach(function (t) {
        var k = (t && t.tier) || "";
        if (!by[k]) { by[k] = []; tiers.push(k); }
        by[k].push(t || {});
      });
      left += '<div class="tier-chips">' + tiers.map(function (k) {
        return '<span class="tier ' + tierClass(k) + '">' + esc(k || "区分なし") + " " + by[k].length + "点</span>";
      }).join("") + "</div>";
      tiers.forEach(function (k) {
        left += '<div class="tk-group"><div class="tk-head"><span class="tier ' + tierClass(k) + '">' + esc(k || "区分なし") +
          '</span><span class="tk-n">' + by[k].length + "点</span></div><ul class=\"tk-list\">" +
          by[k].map(function (t) {
            return '<li class="tk"><span class="tn">' + esc(t.no != null ? ("0" + t.no).slice(-2) : "") + "</span>" +
              '<span class="tc">' + esc(t.combination || "") + "</span>" +
              '<span class="tb">' + esc(t.betType || "") + "</span></li>";
          }).join("") + "</ul></div>";
      });
    } else {
      left += '<p class="note-line">この予想には買い目がありません。</p>';
    }
    left += "</div>";

    // ---- 右: 予想の中身 ----
    var body = rec.predictionText || rec.text || "";
    var right = '<div class="panel pred-right"><div class="pred-right-head"><div class="section-head">' +
      '<span class="section-eyebrow">RACE MATERIAL</span><h3 class="section-title">出走表と予想の中身</h3></div>' +
      (body ? '<button type="button" class="copy-btn" data-copy="' + esc(rec.raceId || "") + '">原文をまるごとコピー</button>' : "") + "</div>";
    if (!body) {
      right += emptyState("このレースの予想原文は保存されていません。");
    } else {
      var secs = parseSections(body);
      var shown = 0;
      secs.forEach(function (s, i) {
        if (i === 0) return;             // 先頭【日付 会場 R】は左の見出しと重複
        if (s.title === "買い目") return; // 左の買い目と重複(原文コピーには含まれる)
        shown++;
        if (s.title === "出走表") {
          var tbl = entriesTableHtml(s.body);
          right += '<section class="pm-sec"><h4>' + esc(s.title) + "</h4>" +
            (tbl || '<pre class="raw-text">' + esc(s.body) + "</pre>") + "</section>";
        } else if (s.title === "設計メモ") {
          right += '<details class="raw"><summary>設計メモ・読み込み証跡をひらく</summary><div class="raw-body"><div class="pm-text">' +
            esc(s.body) + "</div></div></details>";
        } else {
          right += '<section class="pm-sec"><h4>' + esc(s.title) + '</h4><div class="pm-text">' + esc(s.body) + "</div></section>";
        }
      });
      if (!shown) right += '<pre class="raw-text">' + esc(body) + "</pre>";
    }
    right += "</div>";
    return '<div class="pred-grid">' + left + right + "</div>";
  }

  function infoCell(label, value) {
    return '<div class="info-cell"><span class="info-label">' + esc(label) + '</span><span class="info-value">' + esc(value) + "</span></div>";
  }

  /* ---------- Review (results & payouts from today feed) ---------- */
  function payoutText(p) {
    if (p === null || p === undefined) return "";
    if (typeof p !== "object") return String(p);
    var parts = [];
    var type = p.betType || p.type || p.name;
    var comb = p.combination || p.numbers || p.combo;
    if (Array.isArray(comb)) comb = comb.join("-");
    var amount = p.payout != null ? p.payout : (p.amount != null ? p.amount : p.payoutYen);
    var pop = p.popularity;
    if (type) parts.push(String(type));
    if (comb) parts.push(String(comb));
    if (amount != null) parts.push(Number(amount).toLocaleString("ja-JP") + "円");
    if (pop != null) parts.push(pop + "番人気");
    return parts.length ? parts.join(" ") : JSON.stringify(p);
  }

  /* 精算は構造化ticketsを正本にする（原文パースはしない）。
     正式分だけを対象にし、参考分は成績へ混ぜない。 */
  function settlementHtml() {
    if (!state.predictionsLoaded) return "";
    var list = predictionRecords();
    var resultMap = {};
    venues().forEach(function (v) {
      racesOf(v).forEach(function (r) {
        if (r && r.result) resultMap[(v.venueCode || "") + "-" + r.raceNo] = r.result;
      });
    });
    var formal = list.filter(function (r) { return r && r.predictionScope === "formal"; });
    var reference = list.filter(function (r) { return r && r.predictionScope !== "formal"; });
    var lines = "";
    var settled = 0, hits = 0, pending = 0, invSum = 0, paySum = 0;
    formal.forEach(function (rec) {
      var title = esc([rec.venueName, rec.raceNo != null ? rec.raceNo + "R" : ""]
        .filter(Boolean).join(" "));
      var result = rec.date === (state.today && state.today.date)
        ? resultMap[(rec.venueCode || "") + "-" + rec.raceNo] : null;
      if (!result || !Array.isArray(result.finishOrder) || result.finishOrder.length < 3) {
        pending++;
        lines += '<div class="result-item wait"><div class="result-title">' + title +
          ' <span class="verdict v-wait">結果待ち</span></div></div>';
        return;
      }
      var winCombo = result.finishOrder.slice(0, 3).join("-");
      var tickets = Array.isArray(rec.tickets) ? rec.tickets : [];
      var hit = tickets.some(function (t) { return t && t.combination === winCombo; });
      var payout = 0;
      if (hit) {
        var pe = (Array.isArray(result.payouts) ? result.payouts : []).filter(function (p) {
          return p && p.betType === "３連単" && p.combination === winCombo;
        })[0];
        payout = pe ? Number(pe.payout) || 0 : 0;
      }
      settled++;
      if (hit) hits++;
      invSum += Number(rec.investmentYen) || 0;
      paySum += payout;
      var balance = payout - (Number(rec.investmentYen) || 0);
      lines += '<div class="result-item ' + (hit ? "hit" : "miss") + '"><div class="result-title">' + title +
        ' <span class="verdict ' + (hit ? "v-hit" : "v-miss") + '">' + (hit ? "的中" : "不的中") + "</span></div>" +
        '<div class="result-line">3連単 <b>' + esc(winCombo) + "</b></div>" +
        '<div class="result-line">投資 <b>' + yen(rec.investmentYen) + "</b>／払戻 <b>" + yen(payout) +
        "</b>／収支 <b class=\"" + (balance > 0 ? "plus" : (balance < 0 ? "minus" : "")) + '">' + signedYen(balance) + "</b></div></div>";
    });

    var html = '<div class="section"><div class="section-head">' +
      '<span class="section-eyebrow">SETTLEMENT</span>' +
      '<h3 class="section-title">予想の精算（正式分）</h3>' +
      '<p class="section-note">締切前に保存した正式な予想だけを、買い目の記録をもとに精算しています。</p></div>';
    if (!formal.length) {
      html += emptyState("正式予想はまだありません。");
    } else {
      if (settled) {
        var bal = paySum - invSum;
        html += '<div class="stat-grid five">' +
          statCard("RACES", settled, "R", "確定分") +
          statCard("HITS", hits, "R", "的中") +
          statCard("HIT RATE", (hits / settled * 100).toFixed(1), "%", "的中率") +
          statCard("RETURN RATE", invSum ? (paySum / invSum * 100).toFixed(1) : "―", invSum ? "%" : "", "回収率（払戻÷投資）") +
          statCard("BALANCE", signedYen(bal).replace("円", ""), "円", "投資 " + yen(invSum) + "／払戻 " + yen(paySum),
            bal > 0 ? "plus" : (bal < 0 ? "minus" : "")) +
          "</div>";
      }
      html += '<div class="result-list">' + lines + "</div>";
      if (pending) html += '<p class="note-line">結果待ち：' + pending + "R</p>";
    }
    if (reference.length) {
      html += '<p class="note-line">参考 ' + reference.length + "件（発走後参考は正式成績に含めません）</p>";
    }
    return html + "</div>";
  }

  function renderReview() {
    var meta = $("review-meta");
    var box = $("review-content");
    if (!box) return;
    if (state.todayError || !state.today) {
      if (meta) meta.textContent = "本日のデータはまだ生成されていません。";
      box.innerHTML = emptyState("結果データはまだありません。");
      return;
    }
    if (meta) meta.textContent = metaText();
    var vs = venues();
    var any = false;
    var html = "";
    vs.forEach(function (v) {
      var items = "";
      racesOf(v).forEach(function (r) {
        if (!r || !r.result) return;
        any = true;
        var fo = Array.isArray(r.result.finishOrder) ? r.result.finishOrder : [];
        var order = fo.length
          ? '<div class="order">' + fo.map(function (n) { return '<span class="o">' + esc(n) + "</span>"; }).join("<i>→</i>") + "</div>"
          : '<div class="result-line">着順：―</div>';
        var payouts = Array.isArray(r.result.payouts) ? r.result.payouts : [];
        var pHtml = payouts.map(function (p) {
          return '<div class="payout-line">' + esc(payoutText(p)) + "</div>";
        }).join("");
        items += '<div class="result-item"><div class="result-title">' +
          esc(r.raceNo != null ? r.raceNo + "R" : "") + (r.name ? " " + esc(r.name) : "") + "</div>" +
          order + pHtml + "</div>";
      });
      if (items) {
        html += '<div class="section"><h3 class="pred-venue">' + esc(val(v.venueName, "開催場")) +
          sourceBadge(v.sourceType) + '</h3><div class="result-list">' + items + "</div></div>";
      }
    });
    box.innerHTML = settlementHtml() +
      (any
        ? '<div class="section"><div class="section-head"><span class="section-eyebrow">RESULTS</span>' +
          '<h3 class="section-title">確定したレース結果</h3></div></div>' + html
        : emptyState("確定した結果はまだありません。レース終了後にここへ表示されます。"));
  }

  /* ---------- interactions (event delegation; survives re-render) ---------- */
  function copyText(text, btn) {
    function done(ok) {
      var old = btn.getAttribute("data-label") || btn.textContent;
      btn.setAttribute("data-label", old);
      btn.textContent = ok ? "コピーしました" : "コピーできませんでした";
      setTimeout(function () { btn.textContent = old; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta); done(ok);
      } catch (e) { done(false); }
    }
  }

  function onClick(ev) {
    var t = ev.target.closest ? ev.target.closest("[data-venue-link],[data-venue],[data-race],[data-ptype],[data-pvenue],[data-prace],[data-copy]") : null;
    if (!t) return;
    if (t.hasAttribute("data-venue-link")) {
      state.venueIndex = Number(t.getAttribute("data-venue-link")) || 0;
      state.raceIndex = 0;
      renderToday();
    } else if (t.hasAttribute("data-venue")) {
      state.venueIndex = Number(t.getAttribute("data-venue")) || 0;
      state.raceIndex = 0;
      renderToday();
    } else if (t.hasAttribute("data-race")) {
      state.raceIndex = Number(t.getAttribute("data-race")) || 0;
      renderToday();
    } else if (t.hasAttribute("data-ptype")) {
      state.predType = t.getAttribute("data-ptype");
      renderPredictions();
    } else if (t.hasAttribute("data-pvenue")) {
      state.predVenue = t.getAttribute("data-pvenue");
      state.predRace = null;
      renderPredictions();
    } else if (t.hasAttribute("data-prace")) {
      state.predRace = Number(t.getAttribute("data-prace"));
      renderPredictions();
    } else if (t.hasAttribute("data-copy")) {
      var id = t.getAttribute("data-copy");
      var rec = predictionRecords().filter(function (r) { return r && r.raceId === id; })[0];
      var text = rec ? (rec.predictionText || rec.text || "") : "";
      if (text) copyText(text, t);
    }
  }

  /* ---------- init ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    document.addEventListener("click", onClick);
    startClock();
    renderRoute();
    loadToday();
  });
})();

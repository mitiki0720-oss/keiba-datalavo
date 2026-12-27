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
    reviewVenue: null, // venueCode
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
  function winPayoutOf(result, combo) {
    var pe = (Array.isArray(result.payouts) ? result.payouts : []).filter(function (p) {
      return p && p.betType === "３連単" && p.combination === combo;
    })[0];
    return pe ? (Number(pe.payout) || 0) : null;
  }

  // 1レースぶんの結果。rec=正式予想(なければnull)、result=当日フィードの結果(なければnull)
  function settleRace(rec, result) {
    var out = { rec: rec, result: result, status: "none", combo: "", hit: false, invest: 0, payout: 0, balance: 0, winPay: null, hitTickets: [] };
    var done = !!(result && Array.isArray(result.finishOrder) && result.finishOrder.length >= 3);
    if (done) {
      out.combo = result.finishOrder.slice(0, 3).join("-");
      out.winPay = winPayoutOf(result, out.combo);
    }
    if (!rec) { out.status = done ? "result-only" : "none"; return out; }
    out.invest = Number(rec.investmentYen) || 0;
    if (!done) { out.status = "wait"; return out; }
    var tickets = Array.isArray(rec.tickets) ? rec.tickets : [];
    out.hitTickets = tickets.filter(function (t) { return t && t.combination === out.combo; });
    out.hit = out.hitTickets.length > 0;
    out.payout = out.hit ? (out.winPay || 0) : 0;
    out.balance = out.payout - out.invest;
    out.status = out.hit ? "hit" : "miss";
    return out;
  }

  function reviewModel() {
    var todayDate = state.today && state.today.date;
    var formal = predictionRecords().filter(function (r) { return r && r.predictionScope === "formal"; });
    var reference = predictionRecords().filter(function (r) { return r && r.predictionScope !== "formal"; });
    var recMap = {};
    formal.forEach(function (r) { recMap[(r.venueCode || "") + "-" + r.raceNo] = r; });
    var vm = venues().map(function (v) {
      var races = racesOf(v).slice().sort(function (a, b) { return (a.raceNo || 0) - (b.raceNo || 0); });
      var rows = [];
      var seen = {};
      races.forEach(function (r) {
        var key = (v.venueCode || "") + "-" + r.raceNo;
        seen[key] = true;
        var rec = recMap[key] || null;
        if (rec && rec.date !== todayDate) rec = null;
        var s = settleRace(rec, r.result || null);
        s.raceNo = r.raceNo; s.name = r.name || (rec && rec.raceName) || ""; s.postTime = r.postTime || (rec && rec.postTime) || "";
        rows.push(s);
      });
      var m = { venue: v, key: v.venueCode || v.venueName, rows: rows, preds: 0, settled: 0, hits: 0, wait: 0, results: 0, planned: 0, inv: 0, pay: 0 };
      rows.forEach(function (s) {
        if (s.result && s.status !== "none") m.results++;
        if (!s.rec) return;
        m.preds++; m.planned += s.invest;
        if (s.status === "wait") m.wait++;
        else { m.settled++; m.inv += s.invest; m.pay += s.payout; if (s.hit) m.hits++; }
      });
      return m;
    });
    var tot = { preds: 0, settled: 0, hits: 0, wait: 0, results: 0, planned: 0, inv: 0, pay: 0 };
    vm.forEach(function (m) { Object.keys(tot).forEach(function (k) { tot[k] += m[k]; }); });
    // 会場に紐づかない正式予想(今日のフィードに無いレース)は「結果待ち」として数える
    var matched = 0;
    vm.forEach(function (m) { matched += m.preds; });
    var orphan = formal.filter(function (r) { return r.date === todayDate; }).length - matched;
    if (orphan > 0) { tot.preds += orphan; tot.wait += orphan; }
    return { vm: vm, tot: tot, formalN: formal.length, referenceN: reference.length, orphan: orphan > 0 ? orphan : 0 };
  }

  function pct(a, b) { return b ? (a / b * 100).toFixed(1) + "%" : "―"; }
  function balCls(n) { return n > 0 ? "plus" : (n < 0 ? "minus" : ""); }
  function miniStat(label, value, sub, cls) {
    return '<div class="mini"><span class="mini-label">' + esc(label) + '</span><span class="mini-value ' + (cls || "") + '">' + esc(value) +
      '</span><span class="mini-sub">' + esc(sub || "") + "</span></div>";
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
    if (!vs.length) { box.innerHTML = emptyState("本日の開催はありません。"); return; }
    if (!state.predictionsLoaded) { box.innerHTML = emptyState("予想データを読み込んでいます…"); return; }

    var M = reviewModel(), t = M.tot;
    if (!M.vm.some(function (m) { return m.key === state.reviewVenue; })) state.reviewVenue = M.vm[0].key;
    var bal = t.pay - t.inv;

    // ---- 今日の結果整理 ----
    var html = '<div class="panel"><div class="section-head"><span class="section-eyebrow">REVIEW WORKBENCH</span>' +
      '<h3 class="section-title">今日の結果整理</h3>' +
      '<p class="section-note">締切前に保存した正式な予想を、公式結果と同じレース単位で照合します。結果待ちは成績に含めません。</p></div>' +
      '<div class="info-grid four">' +
      infoCell("対象日", val(state.today.date)) +
      infoCell("対象会場", vs.length + "場") +
      infoCell("正式予想", t.preds + "R") +
      infoCell("結果確定", t.settled + "R") +
      infoCell("結果待ち", t.wait + "R") +
      infoCell("参考(対象外)", M.referenceN + "件") +
      infoCell("結果のあるR", t.results + "R") +
      infoCell("取得外の予想", M.orphan + "R") + "</div></div>";

    // ---- 実予想成績 ----
    html += '<div class="section"><div class="section-head"><span class="section-eyebrow">PERFORMANCE</span>' +
      '<h3 class="section-title">実予想成績</h3><p class="section-note">結果が確定したレースだけを集計します。</p></div>' +
      '<div class="stat-grid four">' +
      statCard("SETTLED", t.settled, "R", "結果確定（予想 " + t.preds + "R）") +
      statCard("HITS", t.hits, "R", "的中") +
      statCard("HIT RATE", t.settled ? (t.hits / t.settled * 100).toFixed(1) : "―", t.settled ? "%" : "", "的中率") +
      statCard("RETURN RATE", t.inv ? (t.pay / t.inv * 100).toFixed(1) : "―", t.inv ? "%" : "", "回収率（払戻÷投資）") +
      statCard("INVESTED", t.inv.toLocaleString("ja-JP"), "円", "確定分の投資") +
      statCard("PAYOUT", t.pay.toLocaleString("ja-JP"), "円", "確定分の払戻") +
      statCard("BALANCE", signedYen(bal).replace("円", ""), "円", "払戻 − 投資", balCls(bal)) +
      statCard("PLANNED", t.planned.toLocaleString("ja-JP"), "円", "予定投資（結果待ち含む）") +
      "</div></div>";

    // ---- 会場別レビュー ----
    html += '<div class="section"><div class="section-head"><span class="section-eyebrow">VENUE CARDS</span>' +
      '<h3 class="section-title">会場別レビュー</h3><p class="section-note">会場カードを選ぶと、下にレースごとの結果が出ます。</p></div><div class="rv-grid">';
    M.vm.forEach(function (m) {
      var b = m.pay - m.inv;
      html += '<button type="button" class="rv-card ' + typeClass(m.venue.sourceType) + '" data-rvenue="' + esc(m.key) + '" aria-pressed="' + (m.key === state.reviewVenue) + '">' +
        '<span class="rv-top"><span class="rv-name">' + esc(val(m.venue.venueName, "開催場")) + sourceBadge(m.venue.sourceType) + "</span>" +
        (m.key === state.reviewVenue ? '<span class="rv-sel">選択中</span>' : "") + "</span>" +
        '<span class="rv-chips"><span class="chip">予想 <b>' + m.preds + "R</b></span>" +
        '<span class="chip">' + (m.settled ? "結果 <b>" + m.settled + "R</b>" : "結果待ち") + "</span></span>" +
        '<span class="rv-stats">' +
        miniStat("的中", m.hits + "/" + m.settled + "R", m.settled ? pct(m.hits, m.settled) : "評価対象なし") +
        miniStat("収支", m.settled ? signedYen(b) : "--", "確定実績のみ", m.settled ? balCls(b) : "") +
        miniStat("予定投資", m.planned.toLocaleString("ja-JP") + "円", "結果待ち含む") +
        miniStat("結果確定", m.settled + "/" + m.preds + "R", m.wait + "R待ち") +
        "</span></button>";
    });
    html += "</div></div>";

    // ---- 選択した会場の詳細 ----
    var cur = M.vm.filter(function (m) { return m.key === state.reviewVenue; })[0];
    var items = "";
    cur.rows.forEach(function (s) {
      if (s.status === "none") return;
      var badge = s.status === "hit" ? '<span class="verdict v-hit">的中</span>'
        : s.status === "miss" ? '<span class="verdict v-miss">不的中</span>'
        : s.status === "wait" ? '<span class="verdict v-wait">結果待ち</span>'
        : '<span class="verdict v-none">予想なし</span>';
      var cells = s.status === "wait" ? '<div class="rr-cell"><span>投資（予定）</span><b>' + yen(s.invest) + "</b></div>" : "";
      if (s.status !== "wait") cells += '<div class="rr-cell"><span>着順</span><b class="rr-order">' + (s.combo ? esc(s.combo) : "--") + "</b></div>" +
        '<div class="rr-cell"><span>3連単払戻</span><b>' + (s.winPay != null ? yen(s.winPay) : "--") + "</b></div>";
      if (s.rec && s.status !== "wait") {
        cells += '<div class="rr-cell"><span>投資</span><b>' + yen(s.invest) + "</b></div>" +
          '<div class="rr-cell"><span>払戻</span><b>' + (s.status === "wait" ? "--" : yen(s.payout)) + "</b></div>" +
          '<div class="rr-cell"><span>収支</span><b class="' + (s.status === "wait" ? "" : balCls(s.balance)) + '">' + (s.status === "wait" ? "--" : signedYen(s.balance)) + "</b></div>" +
          '<div class="rr-cell"><span>当たり買い目</span><b>' +
          (s.hit ? esc(s.hitTickets.map(function (x) { return x.combination + (x.tier ? "（" + x.tier + "）" : ""); }).join(" / ")) : "--") + "</b></div>";
      }
      items += '<div class="rr-card ' + s.status + '"><div class="rr-head"><span class="rr-r">' + esc(s.raceNo) + "R</span>" + badge + "</div>" +
        (s.name ? '<div class="rr-name">' + esc(s.name) + "</div>" : "") + '<div class="rr-grid">' + cells + "</div></div>";
    });
    html += '<div class="section"><div class="rv-detail-head"><div class="section-head"><span class="section-eyebrow">SELECTED VENUE</span>' +
      '<h3 class="section-title">' + esc(val(cur.venue.venueName, "開催場")) + " / " + esc(val(state.today.date)) + "</h3></div>" +
      '<div class="rv-detail-chips"><span class="chip">予想 <b>' + cur.preds + "R</b></span><span class=\"chip\">予定投資 <b>" + cur.planned.toLocaleString("ja-JP") +
      "円</b></span><span class=\"chip\">結果確定 <b>" + cur.settled + "R</b></span></div></div>" +
      (items ? '<div class="rr-list">' + items + "</div>" : emptyState("この会場の確定結果・予想はまだありません。")) + "</div>";
    if (M.referenceN) html += '<p class="note-line">参考 ' + M.referenceN + "件（発走後の参考分は正式成績に含めません）</p>";
    box.innerHTML = html;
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
    var t = ev.target.closest ? ev.target.closest("[data-venue-link],[data-venue],[data-race],[data-ptype],[data-pvenue],[data-prace],[data-rvenue],[data-copy]") : null;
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
    } else if (t.hasAttribute("data-rvenue")) {
      state.reviewVenue = t.getAttribute("data-rvenue");
      renderReview();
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

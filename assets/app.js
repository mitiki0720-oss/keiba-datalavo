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
    predDate: null, // null = latest date, "all" = every date
    predType: "all", // all | JRA | NAR | BANEI
  };

  function $(id) { return document.getElementById(id); }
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
      state.today = data || {};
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
    return (state.predictions && Array.isArray(state.predictions.recordList))
      ? state.predictions.recordList : [];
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

  function renderPredictions() {
    var meta = $("prediction-meta");
    var box = $("prediction-content");
    if (!box) return;
    var all = predictionRecords();
    if (meta) {
      meta.textContent = state.predictions && state.predictions.generatedAt
        ? "生成時刻：" + formatDateTime(state.predictions.generatedAt) : "";
    }
    if (!all.length) {
      box.innerHTML = emptyState("予想はまだありません。");
      return;
    }

    // filters
    var dates = [];
    all.forEach(function (r) { if (r && r.date && dates.indexOf(r.date) < 0) dates.push(r.date); });
    dates.sort().reverse();
    var types = [];
    all.forEach(function (r) { if (r && r.sourceType && types.indexOf(r.sourceType) < 0) types.push(r.sourceType); });
    if (state.predDate === null || (state.predDate !== "all" && dates.indexOf(state.predDate) < 0)) {
      state.predDate = dates[0] || "all";
    }
    var list = all.filter(function (r) {
      if (!r) return false;
      if (state.predDate !== "all" && r.date !== state.predDate) return false;
      if (state.predType !== "all" && r.sourceType !== state.predType) return false;
      return true;
    });

    var html = '<div class="panel toolbar">' +
      '<div class="filter-row"><span class="filter-label">DATE</span>';
    dates.forEach(function (d) {
      var n = all.filter(function (r) { return r && r.date === d; }).length;
      html += '<button type="button" class="tab" data-pdate="' + esc(d) + '" aria-pressed="' + (state.predDate === d) + '">' +
        esc(d) + ' <span class="badge">' + n + "件</span></button>";
    });
    html += '<button type="button" class="tab" data-pdate="all" aria-pressed="' + (state.predDate === "all") + '">すべて</button></div>';
    html += '<div class="filter-row"><span class="filter-label">TYPE</span>' +
      '<button type="button" class="tab" data-ptype="all" aria-pressed="' + (state.predType === "all") + '">すべて</button>';
    types.forEach(function (t) {
      html += '<button type="button" class="tab" data-ptype="' + esc(t) + '" aria-pressed="' + (state.predType === t) + '">' +
        esc(typeLabel(t)) + "</button>";
    });
    html += "</div>" +
      '<p class="note-line">表示中 ' + list.length + "件／全 " + all.length + "件。正式＝締切前に保存した予想、参考＝発走後に保存した参考分です。</p></div>";

    if (!list.length) {
      box.innerHTML = html + emptyState("条件に合う予想はありません。");
      return;
    }

    // group: date desc -> venue (first appearance) -> raceNo asc
    var byDate = {};
    list.forEach(function (r) { (byDate[r.date] = byDate[r.date] || []).push(r); });
    Object.keys(byDate).sort().reverse().forEach(function (d) {
      var order = [];
      var byVenue = {};
      byDate[d].forEach(function (r) {
        var key = (r.sourceType || "") + "|" + (r.venueName || "");
        if (!byVenue[key]) { byVenue[key] = []; order.push(key); }
        byVenue[key].push(r);
      });
      html += '<div class="date-block"><h3 class="date-title">' + esc(d) + "</h3>";
      order.forEach(function (key) {
        var recs = byVenue[key].slice().sort(function (a, b) { return (a.raceNo || 0) - (b.raceNo || 0); });
        html += '<h4 class="pred-venue">' + esc(val(recs[0].venueName, "開催場")) + sourceBadge(recs[0].sourceType) + "</h4>" +
          '<div class="pred-list">' + recs.map(predCardHtml).join("") + "</div>";
      });
      html += "</div>";
    });
    box.innerHTML = html;
  }

  function predCardHtml(rec) {
    var formal = rec.predictionScope === "formal";
    var scopeBadge = formal
      ? '<span class="badge badge-formal">正式</span>'
      : '<span class="badge badge-ref">参考</span>';
    var stateBadge = rec.recordedSaveState === "validated"
      ? '<span class="badge">締切前保存</span>' : "";
    var chips = [];
    chips.push('<span class="chip">発走 <b>' + esc(val(rec.postTime)) + "</b></span>");
    if (formal) {
      chips.push('<span class="chip">買い目 <b>' + esc(val(rec.purchasePoints, 0)) + "点</b></span>");
      chips.push('<span class="chip">投資 <b>' + yen(rec.investmentYen) + "</b></span>");
    } else {
      chips.push('<span class="chip">名目 <b>' + esc(rec.nominalPoints || 0) + "点</b></span>");
      chips.push('<span class="chip">精算対象外（発走後の参考）</span>');
    }
    chips.push('<span class="chip">保存 <b>' + esc(formatDateTime(rec.recordedSavedAt)) + "</b></span>");

    var ticketsHtml = "";
    if (formal && Array.isArray(rec.tickets) && rec.tickets.length) {
      ticketsHtml = '<div class="tickets">' + rec.tickets.map(function (t) {
        t = t || {};
        return '<span class="ticket"><span class="tn">' + esc(t.no != null ? ("0" + t.no).slice(-2) : "") +
          '</span><span class="tc">' + esc(t.combination || "") + "</span>" +
          '<span class="tier ' + tierClass(t.tier) + '">' + esc(t.tier || "") + "</span>" +
          (t.betType && t.betType !== "3連単" ? '<span class="tn">' + esc(t.betType) + "</span>" : "") + "</span>";
      }).join("") + "</div>";
    }
    var body = rec.predictionText || rec.text || "";
    var raw = body
      ? '<details class="raw"><summary>予想素材の原文をひらく</summary><div class="raw-body">' +
        '<button type="button" class="copy-btn" data-copy="' + esc(rec.raceId || "") + '">原文をコピー</button>' +
        '<pre class="raw-text">' + esc(body) + "</pre></div></details>"
      : "";
    return '<article class="pred-card"><div class="pred-top">' +
      '<span class="pred-r">' + esc(rec.raceNo != null ? rec.raceNo : "") + "R</span>" +
      '<span class="pred-name">' + esc(rec.raceName || "") + "</span>" +
      scopeBadge + stateBadge + "</div>" +
      '<div class="pred-chips">' + chips.join("") + "</div>" + ticketsHtml + raw + "</article>";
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
    var t = ev.target.closest ? ev.target.closest("[data-venue-link],[data-venue],[data-race],[data-pdate],[data-ptype],[data-copy]") : null;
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
    } else if (t.hasAttribute("data-pdate")) {
      state.predDate = t.getAttribute("data-pdate");
      renderPredictions();
    } else if (t.hasAttribute("data-ptype")) {
      state.predType = t.getAttribute("data-ptype");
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

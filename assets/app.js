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
  function sourceBadge(sourceType) {
    if (sourceType === "BANEI") return ' <span class="badge badge-banei">ばんえい</span>';
    if (sourceType === "JRA") return ' <span class="badge">中央</span>';
    if (sourceType === "NAR") return ' <span class="badge">地方</span>';
    return "";
  }
  function formatDateTime(iso) {
    if (!iso) return "―";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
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
      links[i].classList.toggle("active", links[i].getAttribute("data-nav") === page);
    }
    if (page === "prediction-page") loadPredictions();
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

  function emptyState(msg) {
    return '<div class="empty-state">' + esc(msg) + "</div>";
  }

  /* ---------- Dashboard ---------- */
  function renderDashboard() {
    var meta = $("dashboard-meta");
    var box = $("dashboard-content");
    if (!box) return;
    if (state.todayError || !state.today) {
      if (meta) meta.textContent = "本日のデータはまだ生成されていません。";
      box.innerHTML = emptyState("本日のレースデータはまだありません。データが生成されると、ここに今日の開催場が表示されます。");
      return;
    }
    if (meta) {
      meta.textContent = "対象日：" + val(state.today.date) + "／生成時刻：" + formatDateTime(state.today.generatedAt);
    }
    var vs = venues();
    if (!vs.length) {
      box.innerHTML = emptyState("本日の開催はありません。");
      return;
    }
    var html = '<div class="card-grid">';
    vs.forEach(function (v, i) {
      var races = racesOf(v);
      var times = races.map(function (r) { return r && r.postTime; }).filter(Boolean).sort();
      var first = times.length ? times[0] : "―";
      var last = times.length ? times[times.length - 1] : "―";
      html += '<a class="card-link" href="#races-page" data-venue-link="' + i + '">' +
        '<div class="card"><h3>' + esc(val(v.venueName, "開催場")) + sourceBadge(v.sourceType) + "</h3>" +
        '<p class="card-lines">レース数：<strong>' + races.length + "</strong><br>" +
        "最初の発走：" + esc(first) + "<br>最終発走：" + esc(last) + "</p></div></a>";
    });
    html += "</div>";
    box.innerHTML = html;
    var links = box.querySelectorAll("[data-venue-link]");
    for (var i = 0; i < links.length; i++) {
      links[i].addEventListener("click", function () {
        state.venueIndex = Number(this.getAttribute("data-venue-link")) || 0;
        state.raceIndex = 0;
        renderToday();
      });
    }
  }

  /* ---------- Today ---------- */
  function renderToday() {
    var meta = $("today-meta");
    var box = $("today-content");
    var vSel = $("venue-select");
    var rSel = $("race-select");
    if (!box || !vSel || !rSel) return;
    if (state.todayError || !state.today) {
      if (meta) meta.textContent = "本日のデータはまだ生成されていません。";
      vSel.innerHTML = ""; rSel.innerHTML = "";
      box.innerHTML = emptyState("本日のレースデータはまだありません。");
      return;
    }
    if (meta) meta.textContent = "対象日：" + val(state.today.date) + "／生成時刻：" + formatDateTime(state.today.generatedAt);
    var vs = venues();
    if (!vs.length) {
      vSel.innerHTML = ""; rSel.innerHTML = "";
      box.innerHTML = emptyState("本日の開催はありません。");
      return;
    }
    if (state.venueIndex >= vs.length) state.venueIndex = 0;
    vSel.innerHTML = vs.map(function (v, i) {
      return '<option value="' + i + '"' + (i === state.venueIndex ? " selected" : "") + ">" +
        esc(val(v.venueName, "開催場")) + (v.sourceType === "BANEI" ? "（ばんえい）" : "") + "</option>";
    }).join("");
    var races = racesOf(vs[state.venueIndex]);
    if (state.raceIndex >= races.length) state.raceIndex = 0;
    rSel.innerHTML = races.map(function (r, i) {
      var label = (r && r.raceNo != null ? r.raceNo + "R" : (i + 1) + "R") +
        (r && r.postTime ? " " + r.postTime : "") + (r && r.name ? " " + r.name : "");
      return '<option value="' + i + '"' + (i === state.raceIndex ? " selected" : "") + ">" + esc(label) + "</option>";
    }).join("");
    var race = races[state.raceIndex];
    if (!race) { box.innerHTML = emptyState("レースが選択されていません。"); return; }
    box.innerHTML = raceDetailHtml(vs[state.venueIndex], race);
  }

  function raceDetailHtml(venue, race) {
    var entries = Array.isArray(race.entries) ? race.entries : [];
    var head = '<div class="race-head"><h3>' +
      esc(val(venue.venueName, "")) + " " + esc(race.raceNo != null ? race.raceNo + "R" : "") +
      (race.name ? " " + esc(race.name) : "") + sourceBadge(venue.sourceType) + "</h3><p>" +
      "発走：" + esc(val(race.postTime)) +
      "／" + esc(val(race.surface)) + " " + (race.distance != null ? esc(race.distance) + "m" : "―") +
      "／天候：" + esc(val(race.weather)) +
      "／馬場：" + esc(val(race.trackCondition)) +
      (race.courseDirection ? "／回り：" + esc(race.courseDirection) : "") +
      "／出走頭数：" + (race.entriesCount != null ? esc(race.entriesCount) : entries.length) +
      "</p></div>";
    if (!entries.length) {
      return head + emptyState("出走表はまだ公開されていません。");
    }
    var rows = entries.map(function (e) {
      e = e || {};
      var finished = e.finish !== null && e.finish !== undefined && e.finish !== "";
      return "<tr" + (finished ? ' class="finished"' : "") + ">" +
        "<td>" + esc(val(e.frame)) + "</td>" +
        "<td>" + esc(val(e.number)) + "</td>" +
        "<td>" + esc(val(e.name)) + "</td>" +
        "<td>" + esc(val(e.sexAge)) + "</td>" +
        '<td class="num">' + esc(val(e.weight)) + "</td>" +
        "<td>" + esc(val(e.jockey)) + "</td>" +
        "<td>" + esc(val(e.trainer)) + "</td>" +
        '<td class="num">' + esc(val(e.horseWeight)) + "</td>" +
        '<td class="num">' + esc(val(e.odds)) + "</td>" +
        '<td class="num">' + esc(val(e.popularity)) + "</td>" +
        "<td>" + esc(val(e.finish)) + "</td>" +
        "</tr>";
    }).join("");
    return head +
      '<div class="table-wrap"><table class="entries"><thead><tr>' +
      "<th>枠</th><th>馬番</th><th>馬名</th><th>性齢</th><th class=\"num\">斤量</th>" +
      "<th>騎手</th><th>調教師</th><th class=\"num\">馬体重</th><th class=\"num\">単勝オッズ</th>" +
      "<th class=\"num\">人気</th><th>着順</th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>";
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
  function renderPredictions() {
    var meta = $("prediction-meta");
    var box = $("prediction-content");
    if (!box) return;
    var list = predictionRecords();
    if (meta) {
      meta.textContent = state.predictions && state.predictions.generatedAt
        ? "生成時刻：" + formatDateTime(state.predictions.generatedAt) : "";
    }
    if (!list.length) {
      box.innerHTML = emptyState("予想はまだありません。");
      return;
    }
    box.innerHTML = list.map(function (rec) {
      rec = rec || {};
      var formal = rec.predictionScope === "formal";
      var title = [rec.date, rec.venueName, rec.raceNo != null ? rec.raceNo + "R" : "",
        rec.raceName || ""].filter(Boolean).join(" ");
      var scopeBadge = formal
        ? ' <span class="badge">正式</span>'
        : ' <span class="badge badge-ref">参考</span>';
      var stateBadge = rec.recordedSaveState === "validated"
        ? ' <span class="badge">締切前保存</span>' : "";
      var metaLine = formal
        ? (rec.purchasePoints + "点／投資 " + Number(rec.investmentYen || 0).toLocaleString("ja-JP") + "円")
        : ("名目 " + (rec.nominalPoints || 0) + "点（発走後参考のため精算対象外）");
      var head = "<strong>" + esc(title) + "</strong>" + sourceBadge(rec.sourceType) +
        scopeBadge + stateBadge + "<br>" +
        '<span class="prediction-meta">' + esc(metaLine) +
        "／発走：" + esc(val(rec.postTime)) +
        "／保存：" + esc(formatDateTime(rec.recordedSavedAt)) + "</span>";
      var ticketsHtml = "";
      if (formal && Array.isArray(rec.tickets) && rec.tickets.length) {
        ticketsHtml = '<div class="tickets">' + rec.tickets.map(function (t) {
          return esc((t.no != null ? ("0" + t.no).slice(-2) : "") + " | " + (t.betType || "") +
            " | " + (t.combination || "") + " | " + (t.tier || ""));
        }).join("<br>") + "</div>";
      }
      var body = rec.predictionText || rec.text || "";
      return '<div class="prediction-item">' + head + ticketsHtml +
        '<div class="prediction-text">' + esc(body) + "</div></div>";
    }).join("");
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
    var yen = function (n) { return Number(n || 0).toLocaleString("ja-JP") + "円"; };
    var lines = "";
    var settled = 0, hits = 0, pending = 0, invSum = 0, paySum = 0;
    formal.forEach(function (rec) {
      var title = esc([rec.venueName, rec.raceNo != null ? rec.raceNo + "R" : ""]
        .filter(Boolean).join(" "));
      var result = rec.date === (state.today && state.today.date)
        ? resultMap[(rec.venueCode || "") + "-" + rec.raceNo] : null;
      if (!result || !Array.isArray(result.finishOrder) || result.finishOrder.length < 3) {
        pending++;
        lines += '<div class="result-item"><span class="race-title">' + title +
          "</span><br>結果待ち</div>";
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
      lines += '<div class="result-item"><span class="race-title">' + title + "</span><br>" +
        (hit ? "🎯 的中" : "😢 不的中") + "（3連単 " + esc(winCombo) + "）<br>" +
        "投資：" + yen(rec.investmentYen) + "／払戻：" + yen(payout) +
        "／収支：" + (balance > 0 ? "+" : "") + yen(balance) + "</div>";
    });
    var html = '<div class="venue-block"><h3>予想の精算（正式分）</h3><div class="result-list">';
    if (!formal.length) {
      html += '<div class="result-item">正式予想はまだありません。</div>';
    } else {
      html += lines;
      if (settled) {
        var bal = paySum - invSum;
        html += '<div class="result-item"><span class="race-title">合計（確定分）</span><br>' +
          "対象：" + settled + "R／的中：" + hits + "R／投資：" + yen(invSum) +
          "／払戻：" + yen(paySum) + "／収支：" + (bal > 0 ? "+" : "") + yen(bal) + "</div>";
      }
      if (pending) {
        html += '<div class="result-item">結果待ち：' + pending + "R</div>";
      }
    }
    html += "</div>";
    if (reference.length) {
      html += '<p class="prediction-meta">参考 ' + reference.length +
        "件（発走後参考は正式成績に含めません）</p>";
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
    if (meta) meta.textContent = "対象日：" + val(state.today.date) + "／生成時刻：" + formatDateTime(state.today.generatedAt);
    var vs = venues();
    var any = false;
    var html = "";
    vs.forEach(function (v) {
      var items = "";
      racesOf(v).forEach(function (r) {
        if (!r || !r.result) return;
        any = true;
        var order = Array.isArray(r.result.finishOrder) ? r.result.finishOrder.join(" → ") : "―";
        var payouts = Array.isArray(r.result.payouts) ? r.result.payouts : [];
        var pHtml = payouts.map(function (p) {
          return '<div class="payout-line">' + esc(payoutText(p)) + "</div>";
        }).join("");
        items += '<div class="result-item"><span class="race-title">' +
          esc(r.raceNo != null ? r.raceNo + "R" : "") + (r.name ? " " + esc(r.name) : "") +
          "</span><br>着順：" + esc(order) + pHtml + "</div>";
      });
      if (items) {
        html += '<div class="venue-block"><h3>' + esc(val(v.venueName, "開催場")) +
          sourceBadge(v.sourceType) + '</h3><div class="result-list">' + items + "</div></div>";
      }
    });
    box.innerHTML = settlementHtml() +
      (any ? html : emptyState("確定した結果はまだありません。レース終了後にここへ表示されます。"));
  }

  /* ---------- init ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    var vSel = $("venue-select");
    var rSel = $("race-select");
    if (vSel) vSel.addEventListener("change", function () {
      state.venueIndex = Number(vSel.value) || 0;
      state.raceIndex = 0;
      renderToday();
    });
    if (rSel) rSel.addEventListener("change", function () {
      state.raceIndex = Number(rSel.value) || 0;
      renderToday();
    });
    renderRoute();
    loadToday();
  });
})();

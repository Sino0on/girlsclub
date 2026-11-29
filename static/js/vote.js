(function () {
  "use strict";

  var root = document.getElementById("vote");
  if (!root) return;
  var STATE_URL = root.dataset.stateUrl;
  var CAST_URL = root.dataset.castUrl;
  var csrf = (root.querySelector("[name=csrfmiddlewaretoken]") || {}).value || "";
  var POLL_MS = 2000;

  var statusEl = document.getElementById("voteStatus");
  var totalEl = document.getElementById("voteTotal");
  var mineEl = document.getElementById("voteMine");
  var cards = Array.prototype.slice.call(root.querySelectorAll(".contestant"));
  var byId = {};
  cards.forEach(function (c) { byId[c.dataset.id] = c; });

  var status = root.dataset.status;
  var deadline = root.dataset.secondsLeft ? Date.now() + Number(root.dataset.secondsLeft) * 1000 : null;

  // ---- per-browser memory of "I voted for X" (convenience only; the
  // server is what actually enforces one vote per ticket) ----
  var voted = false;
  function lockVoted() { voted = true; renderStatus(); }
  function remember(id) { try { localStorage.setItem("gc_vote", String(id)); } catch (e) {} }
  function recalled() { try { return localStorage.getItem("gc_vote"); } catch (e) { return null; } }

  function plural(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return "голос";
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "голоса";
    return "голосов";
  }

  function fmt(sec) {
    sec = Math.max(0, Math.ceil(sec));
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  }

  function renderStatus() {
    var text, cls = status;
    if (status === "open") {
      text = "Голосование идёт";
      if (deadline) {
        var left = (deadline - Date.now()) / 1000;
        if (left <= 0) { text = "Голосование завершено"; cls = "closed"; }
        else text += " · осталось " + fmt(left);
      }
    } else if (status === "closed") text = "Голосование завершено";
    else text = "Голосование скоро начнётся";
    statusEl.textContent = text;
    statusEl.className = "vote__status vote__status--" + cls;
    var canVote = cls === "open" && !voted;
    cards.forEach(function (c) { c.querySelector(".js-vote").disabled = !canVote; });
    root.classList.toggle("is-closed", cls === "closed");
  }

  function renderCounts(data) {
    if (!data.show_counts) return;
    var total = data.total || 0, max = 0;
    data.contestants.forEach(function (c) { if (c.votes > max) max = c.votes; });
    data.contestants.forEach(function (c) {
      var card = byId[c.id];
      if (!card) return;
      var pct = total ? Math.round((c.votes / total) * 100) : 0;
      var votesEl = card.querySelector(".js-votes");
      if (votesEl.textContent !== String(c.votes)) {
        votesEl.textContent = c.votes;
        card.classList.remove("is-bump"); void card.offsetWidth; card.classList.add("is-bump");
      }
      card.querySelector(".js-word").textContent = plural(c.votes);
      card.querySelector(".js-pct").textContent = pct;
      card.querySelector(".contestant__bar span").style.width = pct + "%";
      card.classList.toggle("is-leader", max > 0 && c.votes === max);
    });
    if (totalEl) totalEl.textContent = total;
  }

  function poll() {
    fetch(STATE_URL, { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        status = data.status;
        deadline = data.seconds_left != null ? Date.now() + data.seconds_left * 1000 : null;
        renderCounts(data);
        renderStatus();
      })
      .catch(function () {})
      .then(function () { setTimeout(poll, document.hidden ? POLL_MS * 3 : POLL_MS); });
  }

  function showMine() {
    var id = root.dataset.mine || recalled(), card = id && byId[id];
    if (id) voted = true;
    if (!card) return;
    mineEl.hidden = false;
    mineEl.textContent = "Вы проголосовали за " + card.dataset.name + " ✦";
    cards.forEach(function (c) { c.classList.toggle("is-mine", c === card); });
  }

  // ---- bottom sheet ----
  var sheet = document.getElementById("vsheet");
  var sheetTitle = document.getElementById("vsheetTitle");
  var stepPick = document.getElementById("vsheetPick");
  var stepBusy = document.getElementById("vsheetBusy");
  var stepResult = document.getElementById("vsheetResult");
  var iconEl = document.getElementById("vsheetIcon");
  var msgEl = document.getElementById("vsheetMsg");
  var doneBtn = document.getElementById("vsheetDone");
  var chosen = null;

  function step(el) {
    [stepPick, stepBusy, stepResult].forEach(function (s) { s.hidden = s !== el; });
  }

  function openSheet(card) {
    chosen = card;
    sheetTitle.textContent = card.dataset.name;
    step(stepPick);
    sheet.hidden = false;
    document.body.classList.add("vsheet-open");
  }
  function closeSheet() {
    sheet.hidden = true;
    document.body.classList.remove("vsheet-open");
  }

  function result(ok, message) {
    step(stepResult);
    iconEl.className = "vsheet__icon vsheet__icon--" + (ok ? "ok" : "bad");
    iconEl.textContent = ok ? "✓" : "!";
    msgEl.textContent = message;
    doneBtn.hidden = false;
  }

  root.addEventListener("click", function (e) {
    var btn = e.target.closest(".js-vote");
    if (btn && !btn.disabled) openSheet(btn.closest(".contestant"));
  });
  sheet.addEventListener("click", function (e) { if (e.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

  document.getElementById("vsheetConfirm").addEventListener("click", function () {
    if (!chosen) return;
    step(stepBusy);
    var body = new FormData();
    body.append("contestant", chosen.dataset.id);
    fetch(CAST_URL, { method: "POST", headers: { "X-CSRFToken": csrf }, body: body, credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.ok || data.reason === "used") {
          if (data.ok) { remember(data.contestant); showMine(); }
          lockVoted();
        }
        result(!!data.ok, data.message);
      })
      .catch(function () { result(false, "Ошибка связи. Попробуйте ещё раз."); });
  });

  // ---- photo viewer: tap a photo to open it full screen; tap the photo
  // again to zoom in 2.5x around that point (drag/scroll to look around),
  // tap again to zoom out; × or Esc closes ----
  var lb = document.getElementById("lightbox");
  var lbStage = document.getElementById("lightboxStage");
  var lbImg = document.getElementById("lightboxImg");
  var lbName = document.getElementById("lightboxName");
  var lbHint = document.getElementById("lightboxHint");
  var ZOOM = 2.5;

  function lbZoom(on, x, y) {
    if (!on) {
      lb.classList.remove("is-zoomed");
      lbImg.style.width = lbImg.style.height = "";
      lbStage.scrollTo(0, 0);
      lbHint.textContent = "Нажмите на фото, чтобы приблизить";
      return;
    }
    var r = lbImg.getBoundingClientRect();
    var fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
    var w = r.width * ZOOM, h = r.height * ZOOM;
    lb.classList.add("is-zoomed");
    lbImg.style.width = w + "px";
    lbImg.style.height = h + "px";
    lbStage.scrollLeft = fx * w - lbStage.clientWidth / 2;
    lbStage.scrollTop = fy * h - lbStage.clientHeight / 2;
    lbHint.textContent = "Листайте, чтобы рассмотреть · нажмите, чтобы отдалить";
  }
  function lbOpen(btn) {
    lbImg.src = btn.dataset.src;
    lbImg.alt = btn.closest(".contestant").dataset.name;
    lbName.textContent = lbImg.alt;
    lbZoom(false);
    lb.hidden = false;
    document.body.classList.add("vsheet-open");
  }
  function lbClose() {
    lb.hidden = true;
    lbZoom(false);
    document.body.classList.remove("vsheet-open");
  }
  root.addEventListener("click", function (e) {
    var z = e.target.closest(".js-zoom");
    if (z) lbOpen(z);
  });
  lbImg.addEventListener("click", function (e) {
    e.stopPropagation();
    lbZoom(!lb.classList.contains("is-zoomed"), e.clientX, e.clientY);
  });
  lbStage.addEventListener("click", function (e) { if (e.target === lbStage) lbClose(); });
  document.getElementById("lightboxClose").addEventListener("click", lbClose);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !lb.hidden) lbClose(); });

  setInterval(renderStatus, 1000);
  showMine();
  renderStatus();
  poll();
})();

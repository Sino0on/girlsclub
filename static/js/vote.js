(function () {
  "use strict";

  var root = document.getElementById("vote");
  if (!root) return;
  var STATE_URL = root.dataset.stateUrl;
  var CAST_URL = root.dataset.castUrl;
  var csrf = (root.querySelector("[name=csrfmiddlewaretoken]") || {}).value || "";
  var TOKEN_RE = /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/;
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
    var canVote = cls === "open";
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
    var id = recalled(), card = id && byId[id];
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
  var fileInput = document.getElementById("vsheetFile");
  var iconEl = document.getElementById("vsheetIcon");
  var msgEl = document.getElementById("vsheetMsg");
  var againBtn = document.getElementById("vsheetAgain");
  var doneBtn = document.getElementById("vsheetDone");
  var chosen = null;

  function step(el) {
    [stepPick, stepBusy, stepResult].forEach(function (s) { s.hidden = s !== el; });
  }

  function openSheet(card) {
    chosen = card;
    sheetTitle.textContent = card.dataset.name;
    step(stepPick);
    fileInput.value = "";
    sheet.hidden = false;
    document.body.classList.add("vsheet-open");
  }
  function closeSheet() {
    sheet.hidden = true;
    document.body.classList.remove("vsheet-open");
  }

  function result(ok, message, retry) {
    step(stepResult);
    iconEl.className = "vsheet__icon vsheet__icon--" + (ok ? "ok" : "bad");
    iconEl.textContent = ok ? "✓" : "!";
    msgEl.textContent = message;
    againBtn.hidden = !retry;
    doneBtn.hidden = false;
  }

  root.addEventListener("click", function (e) {
    var btn = e.target.closest(".js-vote");
    if (btn && !btn.disabled) openSheet(btn.closest(".contestant"));
  });
  sheet.addEventListener("click", function (e) { if (e.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });
  againBtn.addEventListener("click", function () { step(stepPick); fileInput.value = ""; fileInput.click(); });

  // Decode the QR in the browser: draw the photo onto a canvas at a few
  // sizes (big photos make jsQR slow, tiny QRs in a full screenshot need
  // the full size) and take the first hit.
  function decodeFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var canvas = document.createElement("canvas");
        var ctx = canvas.getContext("2d", { willReadFrequently: true });
        var longest = Math.max(img.naturalWidth, img.naturalHeight);
        var sizes = [1200, 1800, 800, 2600].map(function (s) { return Math.min(s, longest); });
        var tried = {};
        for (var i = 0; i < sizes.length; i++) {
          var scale = sizes[i] / longest;
          var w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
          if (tried[w]) continue;
          tried[w] = true;
          canvas.width = w; canvas.height = h;
          ctx.drawImage(img, 0, 0, w, h);
          var code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" });
          if (code && code.data) return resolve(code.data);
        }
        reject(new Error("no_qr"));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("bad_image")); };
      img.src = url;
    });
  }

  fileInput.addEventListener("change", function () {
    var file = fileInput.files && fileInput.files[0];
    if (!file || !chosen) return;
    step(stepBusy);
    decodeFile(file)
      .then(function (text) {
        var m = text.match(TOKEN_RE);
        if (!m) throw new Error("not_ticket");
        return fetch(CAST_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
          body: JSON.stringify({ token: m[1], contestant: chosen.dataset.id }),
        }).then(function (r) { return r.json(); });
      })
      .then(function (data) {
        if (data.ok) {
          remember(data.contestant);
          showMine();
          result(true, data.message, false);
        } else {
          result(false, data.message, data.reason === "not_found");
        }
      })
      .catch(function (err) {
        var msg = {
          no_qr: "Не удалось найти QR-код на фото. Попробуйте скриншот покрупнее, где QR виден целиком.",
          not_ticket: "Это не QR-код билета Girls Club.",
          bad_image: "Не удалось открыть файл. Выберите фото или скриншот.",
        }[err && err.message] || "Ошибка связи. Попробуйте ещё раз.";
        result(false, msg, true);
      });
  });

  setInterval(renderStatus, 1000);
  renderStatus();
  showMine();
  poll();
})();

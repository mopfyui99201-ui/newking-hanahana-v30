(function () {
  "use strict";

  var CROWN_KEYS = [
    "hanahana-v30-state-v1",
    "hanahana-v30-history",
    "hanahana-v30-muted",
    "hanahana-v30-gemini-key",
    "hanahana-v30-openai-key"
  ];

  function isNonEmptyRaw(raw) {
    if (raw === null || raw === undefined) return false;
    var s = String(raw).trim();
    return !!s && s !== "null" && s !== "undefined" && s !== "[]" && s !== "{}";
  }

  function decodeVal(raw) {
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }

  function encodeVal(val) {
    return typeof val === "string" ? val : JSON.stringify(val);
  }

  function exportAll() {
    var crown = {};
    var count = 0;
    CROWN_KEYS.forEach(function (k) {
      try {
        var r = localStorage.getItem(k);
        if (!isNonEmptyRaw(r)) return;
        if (k === "hanahana-v30-muted" || k === "hanahana-v30-gemini-key" || k === "hanahana-v30-openai-key") {
          crown[k] = r;
        } else {
          crown[k] = decodeVal(r);
        }
        count++;
      } catch (e) { /* noop */ }
    });
    return {
      payload: {
        format: "kairi_vip_crown_transfer_v1",
        version: 1,
        exportedAt: new Date().toISOString(),
        source: "legacy",
        crown: crown
      },
      count: count
    };
  }

  function importAll(text) {
    var parsed;
    try {
      parsed = JSON.parse(String(text || "").trim());
    } catch (e) {
      return { ok: false, error: "JSONの形式が正しくありません。" };
    }
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "引き継ぎデータの形式が不正です。" };
    }
    var count = 0;
    if (Array.isArray(parsed)) {
      localStorage.setItem("hanahana-v30-history", encodeVal(parsed));
      count++;
    } else if (parsed.format === "kairi_vip_crown_transfer_v1") {
      if (parsed.crown && typeof parsed.crown === "object" && !Array.isArray(parsed.crown)) {
        Object.keys(parsed.crown).forEach(function (k) {
          if (CROWN_KEYS.indexOf(k) !== -1 && parsed.crown[k] != null) {
            localStorage.setItem(k, encodeVal(parsed.crown[k]));
            count++;
          }
        });
      }
    } else {
      var hit = false;
      CROWN_KEYS.forEach(function (k) {
        if (parsed[k] !== undefined) {
          localStorage.setItem(k, encodeVal(parsed[k]));
          count++;
          hit = true;
        }
      });
      if (!hit && (typeof parsed.activeTab === "string" || (parsed.tabs && typeof parsed.tabs === "object"))) {
        localStorage.setItem("hanahana-v30-state-v1", encodeVal(parsed));
        count++;
      }
    }
    if (count === 0) {
      return { ok: false, error: "取り込めるデータが見つかりませんでした。" };
    }
    return { ok: true, count: count };
  }

  function mountUi() {
    if (document.getElementById("kairi-crown-transfer-footer")) return;

    var footer = document.createElement("div");
    footer.id = "kairi-crown-transfer-footer";
    footer.style.cssText = "text-align:center;padding:12px 12px 24px;opacity:0.72;";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "kairi-crown-transfer-open";
    btn.textContent = "📦 データ引き継ぎコード（出力／読込）";
    btn.style.cssText = "background:rgba(255,255,255,0.05);color:#b9ae98;border:1px solid rgba(245,197,66,0.26);border-radius:8px;padding:6px 12px;font-size:11px;cursor:pointer;";
    footer.appendChild(btn);
    document.body.appendChild(footer);

    var modal = document.createElement("div");
    modal.id = "kairi-crown-transfer-modal";
    modal.style.cssText = "display:none;position:fixed;inset:0;background:rgba(5,5,8,0.78);z-index:9999;align-items:center;justify-content:center;padding:16px;";
    modal.innerHTML =
      '<div style="width:100%;max-width:480px;background:#14151a;color:#f2ead8;border:1px solid rgba(245,197,66,0.36);border-radius:14px;padding:16px;box-shadow:0 20px 50px rgba(0,0,0,0.6);font-family:inherit;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
      '<strong style="font-size:14px;color:#f5c542;">📦 CROWN COUNTER データ引き継ぎ（JSON）</strong>' +
      '<button type="button" id="kct-close" style="border:0;background:transparent;color:inherit;font-size:16px;cursor:pointer;">✕</button>' +
      "</div>" +
      '<p style="font-size:12px;opacity:0.8;margin:0 0 10px;line-height:1.5;">カウント履歴・機種設定・収支データをまとめて出力／復元できます（別ブラウザ移行用の予備コード）。</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
      '<button type="button" id="kct-export" style="border:0;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:700;cursor:pointer;background:#f5c542;color:#140c02;">📤 コード出力＆コピー</button>' +
      '<button type="button" id="kct-import" style="border:0;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:700;cursor:pointer;background:#c8161e;color:#fff;">📥 貼り付けたコードを読込</button>' +
      "</div>" +
      '<textarea id="kct-area" placeholder="出力されたJSONコード、または貼り付けるコードをここに入力" style="width:100%;min-height:105px;border-radius:8px;padding:8px;font-size:11px;font-family:monospace;border:1px solid rgba(255,255,255,0.16);background:#070709;color:#f2ead8;box-sizing:border-box;"></textarea>' +
      '<div id="kct-msg" style="font-size:12px;margin-top:6px;min-height:1.2em;"></div>' +
      "</div>";
    document.body.appendChild(modal);

    var area = document.getElementById("kct-area");
    var msg = document.getElementById("kct-msg");

    btn.onclick = function () {
      msg.textContent = "";
      modal.style.display = "flex";
    };
    document.getElementById("kct-close").onclick = function () {
      modal.style.display = "none";
    };
    modal.onclick = function (e) {
      if (e.target === modal) modal.style.display = "none";
    };
    document.getElementById("kct-export").onclick = function () {
      var res = exportAll();
      var json = JSON.stringify(res.payload);
      area.value = json;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(json).then(function () {
          msg.style.color = "#4dffb8";
          msg.textContent = "✅ 出力＆コピー完了（CROWN: " + res.count + "件）";
        }).catch(function () {
          msg.textContent = "出力しました。欄内のコードを全選択してコピーしてください。";
        });
      } else {
        msg.textContent = "出力しました。欄内のコードを全選択してコピーしてください。";
      }
    };
    document.getElementById("kct-import").onclick = function () {
      var res = importAll(area.value);
      if (!res.ok) {
        msg.style.color = "#f87171";
        msg.textContent = "❌ " + res.error;
        return;
      }
      msg.style.color = "#4dffb8";
      msg.textContent = "✅ 読み込みました（" + res.count + "件）。再読み込みします…";
      setTimeout(function () { location.reload(); }, 600);
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountUi);
  } else {
    mountUi();
  }
})();

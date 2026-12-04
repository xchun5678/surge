// 拼多多诊断7（临时）— 只盯两个接口，只观察、绝不改数据
// diag3 已确认：老接口 /api/alexa/homepage/hub 仍在被调用（低频），
// 但 v3 为何没清掉视频标签还差最后一锤。diag4 对该响应报全量关键信息：
// ① body 字节数（验 v3 的 max-size=1MB 是否被撑爆导致脚本被跳过）
// ② bottom_tabs / buffer_bottom_tabs 每项的 link 原值（验 link 是否已变成完整 URL）
// ③ result 顶层字段（验 bottom_tabs 是否已消失/改名）
// 顺带报个人中心 personal_center 的顶层字段与已知广告键是否存在。
(function () {
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n) + "…" : s; }

  function tabsReport(tabs) {
    if (!Array.isArray(tabs)) return "无";
    var parts = [];
    for (var i = 0; i < tabs.length && i < 8; i++) {
      var t = tabs[i];
      if (isObj(t)) {
        var title = "";
        var tk = ["name", "title", "text", "tab_name", "label"];
        for (var j = 0; j < tk.length; j++) { if (typeof t[tk[j]] === "string" && t[tk[j]]) { title = t[tk[j]]; break; } }
        if (typeof t.link === "string") parts.push((title ? title + "=" : "") + trunc(t.link, 55));
        else parts.push("?{" + Object.keys(t).slice(0, 5).join(",") + "}");
      } else parts.push("?" + typeof t);
    }
    return "[" + tabs.length + "] " + parts.join(" | ");
  }

  function notifyOnce(path, msg) {
    try {
      var key = "pdd_diag7_seen", store = {};
      try { store = JSON.parse($persistentStore.read(key) || "{}"); } catch (e) { store = {}; }
      var sig = path + "=>" + msg;
      if (store[path] === sig) return;
      store[path] = sig;
      $persistentStore.write(JSON.stringify(store), key);
      $notification.post("PDD 诊断7", path, msg);
    } catch (e) {}
  }

  try {
    if (typeof $request === "undefined" || typeof $response === "undefined") { $done({}); return; }
    var status = Number($response.status);
    if (status < 200 || status >= 300) { $done({}); return; }
    var url;
    try { url = new URL($request.url); } catch (e) { $done({}); return; }
    var host = url.hostname.toLowerCase();
    if (host !== "api.pinduoduo.com" && host !== "api.yangkeduo.com") {
      var headers = $request.headers || {}, hh = "";
      for (var k in headers) { if (String(k).toLowerCase() === "host") { hh = String(headers[k]).trim().toLowerCase(); break; } }
      if (!/^(api\.(?:pinduoduo|yangkeduo)\.com)(?::[0-9]{1,5})?$/.test(hh)) { $done({}); return; }
    }
    var path = url.pathname;
    var body = $response.body;
    if (typeof body !== "string" || !body) { $done({}); return; }
    var data;
    try { data = JSON.parse(body); } catch (e) { notifyOnce(path, "非 JSON，长度 " + body.length); $done({}); return; }
    if (!isObj(data)) { $done({}); return; }

    var msg;
    if (path.indexOf("personal_center") !== -1) {
      var has = function (o, k2) { return isObj(o) && Object.prototype.hasOwnProperty.call(o, k2) ? "有" : "无"; };
      msg = "长度 " + body.length + " | 顶层: " + Object.keys(data).slice(0, 18).join(",")
        + " | 广告键: monthly_card_entrance=" + has(data, "monthly_card_entrance")
        + ", personal_center_style_v2_vo=" + has(data, "personal_center_style_v2_vo")
        + ", icon_set=" + has(data, "icon_set");
    } else {
      var root = isObj(data.result) ? data.result : data;
      msg = "长度 " + body.length + " | result字段: " + Object.keys(root).slice(0, 15).join(",")
        + " | bottom_tabs: " + tabsReport(root.bottom_tabs)
        + " | buffer: " + tabsReport(root.buffer_bottom_tabs);
    }
    notifyOnce(path, msg);
    $done({});
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

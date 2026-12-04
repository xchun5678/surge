// 拼多多诊断（临时）— Surge http-response，只观察、绝不改数据
// 目的：看清首页 hub 响应里导航标签（bottom_tabs）的真实结构（link 值/字段名），
// 以及个人中心新接口（aquarius personal_center）的顶层字段，定位 v3 失灵原因。
// 同一路径同一内容只通知一次（内容变了才再报）。
(function () {
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function tabsSummary(tabs) {
    if (!Array.isArray(tabs)) return "无此字段";
    if (!tabs.length) return "空数组";
    var parts = [];
    for (var i = 0; i < tabs.length && i < 10; i++) {
      var t = tabs[i];
      if (isObj(t) && typeof t.link === "string") parts.push(t.link);
      else if (isObj(t)) parts.push("?{" + Object.keys(t).slice(0, 6).join(",") + "}");
      else parts.push("?" + typeof t);
    }
    return parts.join(" | ");
  }

  function keysSummary(o, n) {
    if (!isObj(o)) return "非对象";
    return Object.keys(o).slice(0, n).join(",");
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
    try { data = JSON.parse(body); } catch (e) {
      notifyOnce(path, "响应非 JSON，长度 " + body.length);
      $done({}); return;
    }
    if (!isObj(data)) { $done({}); return; }
    var msg;
    if (path.indexOf("personal") !== -1) {
      msg = "顶层字段: " + keysSummary(data, 15);
      if (isObj(data.result)) msg += " || result字段: " + keysSummary(data.result, 15);
    } else {
      var root = isObj(data.result) ? data.result : data;
      if (Array.isArray(root.bottom_tabs) || Array.isArray(root.buffer_bottom_tabs)) {
        msg = "bottom: " + tabsSummary(root.bottom_tabs) + " || buffer: " + tabsSummary(root.buffer_bottom_tabs);
      } else {
        msg = "无 bottom_tabs，result 顶层字段: " + keysSummary(root, 15);
      }
    }
    notifyOnce(path, msg);
    $done({});
  } catch (e) {
    try { $done({}); } catch (_) {}
  }

  function notifyOnce(path, msg) {
    try {
      var key = "pdd_diag1_seen";
      var store = {};
      try { store = JSON.parse($persistentStore.read(key) || "{}"); } catch (e) { store = {}; }
      var sig = path + "=>" + msg;
      if (store[path] === sig) return;
      store[path] = sig;
      $persistentStore.write(JSON.stringify(store), key);
      $notification.post("PDD 诊断", path, msg);
    } catch (e) {}
  }
})();

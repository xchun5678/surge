// 拼多多诊断2（临时）— Surge http-response，只观察、绝不改数据
// diag1 已确认：首页接口换成 /api/alexa/cells/hub/v3，result={has_more,data,org}，无 bottom_tabs。
// diag2 任务：① 深挖 cells 结构（data 里每个 cell 的类型签名）；
// ② 在响应里全图搜索"标签数组"（成员带 .html 的 link），报告它藏在哪个字段路径；
// ③ 个人中心 personal_center 继续报顶层字段。同一路径同一内容只通知一次。
(function () {
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function linkOf(t) { return (isObj(t) && typeof t.link === "string") ? t.link : null; }

  function tabsSummary(tabs) {
    var parts = [];
    for (var i = 0; i < tabs.length && i < 10; i++) {
      var l = linkOf(tabs[i]);
      parts.push(l !== null ? l : "?(无link)");
    }
    return parts.join(" | ");
  }

  // 全图搜索标签数组：返回 {path, links} 或 null
  function huntTabs(root) {
    var found = null, budget = 600;
    function isTabArray(a) {
      if (!Array.isArray(a) || a.length < 2) return false;
      var n = 0;
      for (var i = 0; i < a.length; i++) { var l = linkOf(a[i]); if (l !== null && /\.html$/.test(l)) n++; }
      return n >= 2;
    }
    function walk(node, path, depth) {
      if (found || budget-- <= 0 || depth > 5 || node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        if (isTabArray(node)) { found = { path: path, links: tabsSummary(node) }; return; }
        for (var i = 0; i < node.length && i < 30; i++) walk(node[i], path + "[" + i + "]", depth + 1);
        return;
      }
      for (var k in node) {
        if (k === "bottom_tabs" || k === "buffer_bottom_tabs") {
          if (Array.isArray(node[k])) { found = { path: path + "." + k, links: tabsSummary(node[k]) }; return; }
        }
        walk(node[k], path + "." + k, depth + 1);
        if (found) return;
      }
    }
    walk(root, "$", 0);
    return found;
  }

  function cellSignatures(data) {
    if (Array.isArray(data)) {
      var keys = ["type", "cell_type", "cellType", "name", "template", "biz_type", "id"];
      var out = [];
      for (var i = 0; i < data.length && i < 24; i++) {
        var c = data[i], sig = null;
        if (isObj(c)) {
          for (var j = 0; j < keys.length; j++) {
            if (typeof c[keys[j]] === "string" && c[keys[j]]) { sig = c[keys[j]]; break; }
            if (typeof c[keys[j]] === "number") { sig = keys[j] + "=" + c[keys[j]]; break; }
          }
          if (sig === null) sig = "{" + Object.keys(c).slice(0, 3).join(",") + "}";
        } else sig = typeof c;
        out.push(sig);
      }
      return "cells[" + data.length + "]: " + out.join(" · ");
    }
    if (isObj(data)) return "data 是对象，字段: " + Object.keys(data).slice(0, 15).join(",");
    return "data 类型: " + typeof data;
  }

  function keysSummary(o, n) { return isObj(o) ? Object.keys(o).slice(0, n).join(",") : "非对象"; }

  function notifyOnce(path, msg) {
    try {
      var key = "pdd_diag2_seen", store = {};
      try { store = JSON.parse($persistentStore.read(key) || "{}"); } catch (e) { store = {}; }
      var sig = path + "=>" + msg;
      if (store[path] === sig) return;
      store[path] = sig;
      $persistentStore.write(JSON.stringify(store), key);
      $notification.post("PDD 诊断2", path, msg);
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
    try { data = JSON.parse(body); } catch (e) { notifyOnce(path, "响应非 JSON，长度 " + body.length); $done({}); return; }
    if (!isObj(data)) { $done({}); return; }

    var hunt = huntTabs(data);
    var msg;
    if (path.indexOf("cells") !== -1) {
      var root = isObj(data.result) ? data.result : data;
      msg = cellSignatures(root.data);
      msg += hunt ? " || 找到标签数组 @ " + hunt.path + ": " + hunt.links : " || 未找到标签数组";
    } else if (path.indexOf("personal") !== -1) {
      msg = "顶层字段: " + keysSummary(data, 15);
      if (isObj(data.result)) msg += " || result字段: " + keysSummary(data.result, 15);
      if (hunt) msg += " || 标签数组 @ " + hunt.path + ": " + hunt.links;
    } else {
      msg = hunt ? "找到标签数组 @ " + hunt.path + ": " + hunt.links
                 : "未找到标签数组，顶层字段: " + keysSummary(isObj(data.result) ? data.result : data, 15);
    }
    notifyOnce(path, msg);
    $done({});
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

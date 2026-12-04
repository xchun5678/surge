// 拼多多诊断6（临时）— 全 API 撒网，只观察、绝不改数据
// diag1-5 已确认：homepage/hub 仍在但低频；cells/hub/v3 是首页商品流（goods_list），不含标签；
// 多次冷启动 Surge 请求记录里拼多多 HTTP 请求为 0，疑流量走 QUIC（域名级拦截未拦住，疑裸 IP QUIC）。
// diag6：模块层全局拦 QUIC 逼全部流量回落 TCP，再监看全部 /api/ 响应，
// 用字符串预筛 + 全图搜索找“导航标签数组”（成员带 .html 链接，或键名含 tab/bottom/nav 的数组），
// 找到才通知；商品流类接口（cells/search/order/goods）排除，避免误报。
// dunkirk/polemon 这类配置型接口直接报顶层字段。同一路径同一内容只通知一次。
(function () {
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  var LINK_KEYS = ["link", "url", "jump_url", "target", "page_url", "link_url", "uri"];
  function linkVal(t) {
    if (!isObj(t)) return null;
    for (var i = 0; i < LINK_KEYS.length; i++) {
      var v = t[LINK_KEYS[i]];
      if (typeof v === "string" && (/\.html($|\?)/.test(v) || /^(pdd|pinduoduo):\/\//.test(v))) return v;
    }
    return null;
  }
  function sigOf(t) {
    var l = linkVal(t);
    if (l !== null) return l;
    if (isObj(t)) return "{" + Object.keys(t).slice(0, 4).join(",") + "}";
    return typeof t;
  }
  function isTabArray(a) {
    if (!Array.isArray(a) || a.length < 2) return false;
    var n = 0;
    for (var i = 0; i < a.length; i++) if (linkVal(a[i]) !== null) n++;
    return n >= 2;
  }
  function hunt(root) {
    var found = null, budget = 900;
    function walk(node, path, depth) {
      if (found || budget-- <= 0 || depth > 6 || node === null || typeof node !== "object") return;
      var i, k;
      if (Array.isArray(node)) {
        if (isTabArray(node)) {
          var items = [];
          for (i = 0; i < node.length && i < 8; i++) items.push(sigOf(node[i]));
          found = { path: path, items: items.join(" | ") };
          return;
        }
        for (i = 0; i < node.length && i < 30; i++) walk(node[i], path + "[" + i + "]", depth + 1);
        return;
      }
      for (k in node) {
        var v = node[k];
        if (/tab|bottom|nav/i.test(k) && Array.isArray(v) && v.length >= 2) {
          var items2 = [];
          for (i = 0; i < v.length && i < 8; i++) items2.push(sigOf(v[i]));
          found = { path: path + "." + k, items: items2.join(" | ") };
          return;
        }
        walk(v, path + "." + k, depth + 1);
        if (found) return;
      }
    }
    walk(root, "$", 0);
    return found;
  }

  function keysSummary(o, n) { return isObj(o) ? Object.keys(o).slice(0, n).join(",") : "非对象"; }

  function notifyOnce(path, msg) {
    try {
      var key = "pdd_diag6_seen", store = {};
      try { store = JSON.parse($persistentStore.read(key) || "{}"); } catch (e) { store = {}; }
      var sig = path + "=>" + msg;
      if (store[path] === sig) return;
      store[path] = sig;
      $persistentStore.write(JSON.stringify(store), key);
      $notification.post("PDD 诊断6", path, msg);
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
    if (path.indexOf("/api/") !== 0) { $done({}); return; }
    var body = $response.body;
    if (typeof body !== "string" || !body) { $done({}); return; }

    // 配置型接口与个人中心：直接报顶层字段
    if (path.indexOf("dunkirk") !== -1 || path.indexOf("polemon") !== -1 || path.indexOf("personal_center") !== -1) {
      var d0;
      try { d0 = JSON.parse(body); } catch (e) { $done({}); return; }
      if (isObj(d0)) {
        var m0 = "顶层字段: " + keysSummary(d0, 15);
        if (isObj(d0.result)) m0 += " || result字段: " + keysSummary(d0.result, 15);
        notifyOnce(path, m0);
      }
      $done({}); return;
    }

    // 商品流类接口排除，避免把商品数组误报成标签
    if (path.indexOf("cells") !== -1 || path.indexOf("/search") !== -1 ||
        path.indexOf("order") !== -1 || path.indexOf("goods") !== -1) { $done({}); return; }

    // 字符串预筛：不含标签特征的响应直接放行，不解析
    if (body.indexOf(".html") === -1 && body.indexOf("bottom") === -1 && body.indexOf("_tab") === -1) { $done({}); return; }

    var data;
    try { data = JSON.parse(body); } catch (e) { $done({}); return; }
    if (!isObj(data)) { $done({}); return; }
    var f = hunt(data);
    if (f) notifyOnce(path, "标签数组 @ " + f.path + ": " + f.items);
    $done({});
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

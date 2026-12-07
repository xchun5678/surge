// 拼多多去广告（自制版）v13 — Surge http-response
// v11（2026-12-06）：v10 真机复发定位——标签疑似搭 app-prefetch 等预取
// 通道下发，而预取聚合响应常把子配置打包成「字符串里嵌的 JSON」，v10 的
// 巡扫只进对象/数组、进不了字符串，等于眼睁睁放行且不留痕。v11 对策：
// ① 字符串深扫：值字符串含标签标志时尝试解析为 JSON、在里面照常巡扫清洗、
//    变了才重序列化写回，报告标注「字符串内」与路径；
// ② 诊断自报：正文带标签标志但全程没洗动任何东西时，发一次性诊断通知，
//    带 host+path 与标志周围的原文片段，把藏身形状报出来。
// 原则：只删广告字段，不改响应结构、不喂空响应、不写存储、不发请求；
// 任何异常（非 JSON、服务器错误、结构不认识）一律原样放行（fail-open）。
// 沿革：v4 全局拦 QUIC 逼流量回落 HTTPS；v5 标签按 link 文件名匹配+特征兜底；
// v6 主机认定放宽到官方全部域名、自报去重改签名集合；v7 模块 MITM 放宽到
// 官方全部域名通配；v8 脚本匹配放宽到全部 /api/ 路径做 bottom_tabs 巡扫、
// max-size 提至 10MB。
// v9（2026-12-06）：真机实证——v8 上线后两套标签结构经 hub 下发均被洗
// （报告 5→3），但用户杀 App 数次后视频标签仍复活，且复活前后请求记录里
// 没有新的 hub 请求。说明渲染用的标签还有第二份来源：可能藏在 hub 响应里
// 另一个键名下，也可能搭别的接口下发、键名不叫 bottom_tabs。v9 对策：
// ① 巡扫从「认键名」升级为「认形状」：任意层级、任意键名的数组，只要
//    形状像标签栏（≥2 个 .html 链接且含 ≥2 个核心标签；或 ≤8 项、≥3 个
//    链接且含视频类标签）就按同一规则过滤；
// ② 解析门槛放宽：正文含 pdd_live_tab_list（视频标签的 link 标志）也会
//    解析巡扫，哪怕键名完全陌生；
// ③ 在非常规位置（键名不是 bottom_tabs/buffer_bottom_tabs）摘到标签时，
//    报告带 JSON 路径（如 result.tab_bar_vo），把第二份来源的藏身处报出来。
(function () {
  var ROUTES = {
    "/api/alexa/homepage/hub": "home",
    "/api/philo/personal/hub": "personal",
    "/api/oak/integration/render": "integration",
    "/api/aristotle/order_list_v4": "orderlist",
    "/search": "search"
  };
  var KEEP_TABS = ["index.html", "chat_list.html", "personal.html"];
  var CUR_HOST = "";
  var CUR_PATH = "";
  var CUR_LABEL = "";
  var LABEL_PREFIX = "";

  function resolveRoute(pathname) {
    if (ROUTES[pathname]) return ROUTES[pathname];
    if (/\/personal_center$/.test(pathname)) return "personal";
    if (/\/homepage\/hub$/.test(pathname)) return "home";
    if (pathname.indexOf("/order/") === 0) return "order";
    return "";
  }

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function delPath(root, path) {
    var keys = path.split("."), node = root, i;
    for (i = 0; i < keys.length - 1; i++) {
      if (!isObj(node)) return;
      node = node[keys[i]];
    }
    if (isObj(node)) delete node[keys[keys.length - 1]];
  }

  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n) + "…" : s; }

  function reportOnce(storeKey, sig, title, body) {
    // v13（2026-12-07）：用户要求不要弹窗——通知总开关关闭，清洗逻辑不变。
    return;
    try {
      if (typeof $notification === "undefined" || typeof $persistentStore === "undefined") return;
      var seen = [];
      try {
        var raw = $persistentStore.read(storeKey) || "";
        if (raw) { try { seen = JSON.parse(raw); } catch (e) { seen = [raw]; } }
        if (!Array.isArray(seen)) seen = [String(seen)];
      } catch (e) {}
      if (seen.indexOf(sig) !== -1) return;
      seen.push(sig);
      while (seen.length > 20) seen.shift();
      try { $persistentStore.write(JSON.stringify(seen), storeKey); } catch (e) {}
      $notification.post(title, "", body);
    } catch (e) {}
  }

  function baseName(link) {
    var s = String(link).split(/[?#]/)[0];
    var idx = s.lastIndexOf("/");
    return (idx >= 0 ? s.slice(idx + 1) : s).toLowerCase();
  }

  function tabTitle(t) {
    var tk = ["name", "title", "text", "tab_name", "label"];
    for (var i = 0; i < tk.length; i++) { if (typeof t[tk[i]] === "string" && t[tk[i]]) return t[tk[i]]; }
    return "";
  }

  function videoish(t) {
    if (!isObj(t)) return false;
    var hay = ((typeof t.link === "string" ? baseName(t.link) : "") + " " + tabTitle(t)).toLowerCase();
    return hay.indexOf("video") !== -1 || hay.indexOf("live") !== -1 || hay.indexOf("多多视频") !== -1;
  }

  function filterTabs(tabs) {
    if (!Array.isArray(tabs) || !tabs.length) return tabs;
    var coreFound = 0, i, item;
    for (i = 0; i < tabs.length; i++) {
      item = tabs[i];
      if (isObj(item) && typeof item.link === "string" && KEEP_TABS.indexOf(baseName(item.link)) !== -1) coreFound++;
    }
    var result, removed = 0;
    if (coreFound >= 2) {
      result = tabs.filter(function (t) {
        if (!isObj(t) || typeof t.link !== "string") return true;
        return KEEP_TABS.indexOf(baseName(t.link)) !== -1;
      });
      removed = tabs.length - result.length;
    } else {
      result = tabs.filter(function (t) {
        if (!isObj(t)) return true;
        if (videoish(t)) { removed++; return false; }
        return true;
      });
      if (!removed) result = tabs;
    }
    var hasVideo = false;
    for (i = 0; i < tabs.length; i++) { if (videoish(tabs[i])) { hasVideo = true; break; } }
    if (removed > 0 || hasVideo) {
      try {
        var parts = [];
        for (var r = 0; r < tabs.length && r < 8; r++) {
          var rt = tabs[r];
          if (isObj(rt)) parts.push((tabTitle(rt) ? tabTitle(rt) + "=" : "") + (typeof rt.link === "string" ? trunc(rt.link, 50) : "?无link"));
          else parts.push("?" + typeof rt);
        }
        var isHub = /\/homepage\/hub$/.test(CUR_PATH);
        reportOnce("pdd_clean13" + "_tabs",
          CUR_HOST + "|" + CUR_PATH + "|" + CUR_LABEL + "|" + parts.join("|"),
          "PDD v13 标签报告",
          (isHub ? "" : "⚠非hub通道 ") + "[" + tabs.length + "→" + result.length + "] @" + CUR_HOST + " " + CUR_PATH + (CUR_LABEL || LABEL_PREFIX ? " 位置:" + LABEL_PREFIX + CUR_LABEL : "") + " " + parts.join(" | "));
      } catch (e) {}
    }
    return result;
  }

  // 数组是否「形状像标签栏」：成员多为带 .html link 的对象。
  function isTabSet(arr) {
    if (!Array.isArray(arr) || arr.length < 2) return false;
    var core = 0, links = 0, video = 0;
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (isObj(it) && typeof it.link === "string") {
        links++;
        if (KEEP_TABS.indexOf(baseName(it.link)) !== -1) core++;
        if (videoish(it)) video++;
      }
    }
    if (links >= 2 && core >= 2) return true;
    if (arr.length <= 8 && links >= 3 && video >= 1) return true;
    return false;
  }

  // 全树巡扫：任意键名/层级的标签栏形状数组都过滤；bottom_tabs 两个已知
  // 键名走原逻辑。在非常规键名处摘到标签时，CUR_LABEL 记下 JSON 路径供报告定位。
  function sweepAll(node, depth, path) {
    if (depth > 12 || node === null || typeof node !== "object") return;
    var i, k, v;
    if (Array.isArray(node)) {
      for (i = 0; i < node.length; i++) {
        v = node[i];
        if (Array.isArray(v) && isTabSet(v)) {
          var savedA = CUR_LABEL; CUR_LABEL = path + "[" + i + "]";
          node[i] = filterTabs(v);
          CUR_LABEL = savedA;
        } else if (typeof v === "string") {
          var nvA = sweepString(v, path + "[" + i + "]", depth + 1);
          if (nvA !== v) node[i] = nvA;
        } else {
          sweepAll(v, depth + 1, path + "[" + i + "]");
        }
      }
      return;
    }
    for (k in node) {
      v = node[k];
      var p = path ? path + "." + k : k;
      if (Array.isArray(v) && (k === "bottom_tabs" || k === "buffer_bottom_tabs" || isTabSet(v))) {
        var saved = CUR_LABEL;
        CUR_LABEL = (k === "bottom_tabs" || k === "buffer_bottom_tabs") ? "" : p;
        node[k] = filterTabs(v);
        CUR_LABEL = saved;
      } else if (typeof v === "string") {
        var nv = sweepString(v, p, depth + 1);
        if (nv !== v) node[k] = nv;
      } else {
        sweepAll(v, depth + 1, p);
      }
    }
  }


  // 字符串深扫：值字符串里嵌着 JSON 配置时，解析进去照常巡扫。
  function sweepString(s, path, depth) {
    if (s.indexOf("bottom_tabs") === -1 && s.indexOf("pdd_live_tab_list") === -1) return s;
    var inner;
    try { inner = JSON.parse(s); } catch (e) { return s; }
    if (inner === null || typeof inner !== "object") return s;
    var before = JSON.stringify(inner);
    var savedP = LABEL_PREFIX, savedL = CUR_LABEL;
    LABEL_PREFIX = path + "(字符串内) ";
    if (Array.isArray(inner) && isTabSet(inner)) {
      CUR_LABEL = path;
      inner = filterTabs(inner);
    } else {
      sweepAll(inner, depth + 1, path);
    }
    LABEL_PREFIX = savedP; CUR_LABEL = savedL;
    var afterS = JSON.stringify(inner);
    return afterS !== before ? afterS : s;
  }

  function reportPersonalOnce(d) {
    var has = function (k) { return Object.prototype.hasOwnProperty.call(d, k) ? "有" : "无"; };
    var msg = "顶层键数 " + Object.keys(d).length
      + " | monthly_card_entrance=" + has("monthly_card_entrance")
      + ", personal_center_style_v2_vo=" + has("personal_center_style_v2_vo")
      + ", icon_set=" + has("icon_set");
    reportOnce("pdd_clean13" + "_personal", msg, "PDD v13 个人中心报告", msg);
  }

  function serverFailed(d) {
    if (d.success === false || d.is_success === false) return true;
    var ec = d.error_code;
    return ec !== undefined && ec !== null && ec !== "" && ec !== 0 && ec !== "0";
  }

  function clean(d, route) {
    var i, j;
    if (route === "home" && isObj(d.result)) {
      var root = d.result;
      if (Array.isArray(root.bottom_tabs)) root.bottom_tabs = filterTabs(root.bottom_tabs);
      if (Array.isArray(root.buffer_bottom_tabs)) root.buffer_bottom_tabs = filterTabs(root.buffer_bottom_tabs);
      if (Array.isArray(root.all_top_opts)) {
        for (i = 0; i < root.all_top_opts.length; i++) {
          var opt = root.all_top_opts[i];
          if (!isObj(opt)) continue;
          delete opt.selected_image; delete opt.image; delete opt.height; delete opt.width;
        }
      }
      delPath(root, "dy_module.irregular_banner_dy");
      delete root.icon_set;
      delete root.search_bar_hot_query;
    } else if (route === "personal") {
      reportPersonalOnce(d);
      delete d.monthly_card_entrance;
      delete d.personal_center_style_v2_vo;
      delPath(d, "icon_set.icons");
      delPath(d, "icon_set.top_personal_icons");
    } else if (route === "integration") {
      delete d.bottom_section_list;
      delPath(d, "ui.bottom_section");
      delPath(d, "ui.live_section.float_info");
    } else if (route === "order") {
      delete d.marketing_banner_vo;
      delPath(d, "shipping.banner_above_recommend");
    } else if (route === "orderlist" && Array.isArray(d.orders)) {
      for (i = 0; i < d.orders.length; i++) {
        var order = d.orders[i];
        if (!isObj(order) || !Array.isArray(order.order_buttons)) continue;
        for (j = 0; j < order.order_buttons.length; j++) {
          if (isObj(order.order_buttons[j])) delete order.order_buttons[j].order_growth_tip;
        }
      }
    } else if (route === "search") {
      delete d.expansion;
    }
  }

  try {
    if (typeof $request === "undefined" || !$request || typeof $response === "undefined" || !$response) { $done({}); return; }
    var status = Number($response.status);
    if (status < 200 || status >= 300) { $done({}); return; }
    var url;
    try { url = new URL($request.url); } catch (e) { $done({}); return; }
    var host = url.hostname.toLowerCase();
    var owned = (host === "api.pinduoduo.com" || host === "api.yangkeduo.com"
      || host === "pinduoduo.com" || host === "pinduoduo.net"
      || host === "yangkeduo.com" || host === "yangkeduo.net"
      || /\.(pinduoduo|yangkeduo)\.(com|net)$/.test(host));
    if (!owned) {
      var bareIP = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\[?[0-9a-f:]+\]?$/i.test(host);
      if (bareIP) {
        var headers = $request.headers || {};
        var hostHeader = "";
        for (var hk in headers) { if (String(hk).toLowerCase() === "host") { hostHeader = String(headers[hk]).trim().toLowerCase(); break; } }
        var m = /^(api\.(?:pinduoduo|yangkeduo)\.com)(?::([0-9]{1,5}))?$/.exec(hostHeader);
        owned = !!m;
      }
    }
    if (!owned) { $done({}); return; }
    CUR_HOST = host;
    CUR_PATH = url.pathname;
    var body = $response.body;
    if (typeof body !== "string" || !body) { $done({}); return; }
    var route = resolveRoute(url.pathname);
    var mayHaveTabs = body.indexOf("bottom_tabs") !== -1 || body.indexOf("pdd_live_tab_list") !== -1;
    if (!route && !mayHaveTabs) { $done({}); return; }
    var data;
    try { data = JSON.parse(body); } catch (e) { $done({}); return; }
    if (!isObj(data) || serverFailed(data)) { $done({}); return; }
    if (route) clean(data, route);
    if (mayHaveTabs) sweepAll(data, 0, "");
    var after = JSON.stringify(data);
    if (after === body) {
      if (mayHaveTabs) {
        try {
          var di = body.indexOf("bottom_tabs");
          if (di === -1) di = body.indexOf("pdd_live_tab_list");
          var snip = body.slice(Math.max(0, di - 30), di + 70).replace(/\s+/g, " ");
          reportOnce("pdd_clean13_diag", CUR_HOST + "|" + CUR_PATH + "|" + snip,
            "PDD v13 诊断：标志未洗动",
            "@" + CUR_HOST + " " + CUR_PATH + " 片段：" + snip);
        } catch (e) {}
      }
      $done({}); return;
    }
    $done({ body: after });
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

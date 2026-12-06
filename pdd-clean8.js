// 拼多多去广告（自制版）v8 — Surge http-response
// 原则：只删广告字段，不改响应结构、不喂空响应、不写存储、不发请求；
// 任何异常（非 JSON、服务器错误、结构不认识）一律原样放行（fail-open）。
// v4 定案（2026-12-04 六轮诊断实证）：v3 偶发失灵的真因不是接口或结构，
// 而是拼多多部分会话走 QUIC 且直连裸 IP——域名级 QUIC 拦截够不着、
// 脚本根本看不到响应。v4 模块改全局拦 QUIC 逼流量回落 HTTPS（见模块 [Rule]）。
// v5（2026-12-04）：标签过滤改按 link 文件名匹配 + 名单对不上时特征兜底；
// 自报结构（每种只报一次），不再需要单独的诊断模块。
// v6（2026-12-06）：主机认定放宽到官方全部域名（.com/.net 本域及子域名，
// 裸 IP 仍须 Host 头精确等于 api.(pinduoduo|yangkeduo).com）；自报去重改
// 「见过的签名集合」（上限 20 种），报告带下发主机名。
// v7（2026-12-06）：仅模块改动——[MITM] 名单放宽到官方全部域名通配。
// v8（2026-12-06）：真机现象——Surge 全程未停，视频标签仍偶尔复活、杀 App
// 后消失、无报告。v7 的覆盖面有两个洞：① 脚本只认固定名单里的接口路径，
// 标签若搭其他接口下发（如换代的 hub、别的 /api/ 接口），脚本看都不看；
// ② 模块 max-size=4MB，响应超过上限时 Surge 直接跳过脚本（大促期间首页
// 配置膨胀即可能超限）。v8 对策：
// ① 模块匹配放宽到官方主机的全部 /api/ 路径；脚本对任何路径都做「标签
//    巡扫」——正文含 bottom_tabs 才解析，递归查找任意层级的 bottom_tabs /
//    buffer_bottom_tabs 并过滤；已知接口的定点清洗保持不变、先行执行。
// ② 模块 max-size 提到 10MB。
// ③ 报告签名加入下发路径：标签在非 hub 通道被抓到时报告带「⚠非hub通道」
//    字样与完整路径；且只有真摘掉了标签（或有视频类标签摘不掉）才报告，
//    已洗净的标签组不再重复触发报告。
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

  // 自报去重：存「见过的签名」集合——服务器在两套标签配置间轮换时，
  // 只记上一个签名会 A→B、B→A 反复弹；集合版每种签名一生只报一次。
  function reportOnce(storeKey, sig, title, body) {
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
    // 核心三项按 link 的文件名认（短名 index.html 与完整 URL 都行），认出 ≥2 项才按名单过滤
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
      // 名单对不上时的兜底：按标题/link 特征定点摘视频类标签，一个都摘不到就整份放行
      result = tabs.filter(function (t) {
        if (!isObj(t)) return true;
        if (videoish(t)) { removed++; return false; }
        return true;
      });
      if (!removed) result = tabs;
    }
    // 只在真摘掉了标签、或有视频类标签摘不掉时才自报（已洗净的标签组不重复报）；
    // 签名带下发路径——换通道下发会作为新签名报出来。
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
        reportOnce("pdd_clean8" + "_tabs",
          CUR_HOST + "|" + CUR_PATH + "|" + parts.join("|"),
          "PDD v8 标签报告",
          (isHub ? "" : "⚠非hub通道 ") + "[" + tabs.length + "→" + result.length + "] @" + CUR_HOST + " " + CUR_PATH + " " + parts.join(" | "));
      } catch (e) {}
    }
    return result;
  }

  // 标签巡扫：递归查找任意层级的 bottom_tabs / buffer_bottom_tabs 并过滤。
  // 只处理这两个确切键名，不动其他结构；深度上限 12 防异常结构死循环。
  function sweepTabs(node, depth) {
    if (depth > 12 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) sweepTabs(node[i], depth + 1);
      return;
    }
    for (var k in node) {
      if (k === "bottom_tabs" || k === "buffer_bottom_tabs") {
        if (Array.isArray(node[k])) node[k] = filterTabs(node[k]);
      } else {
        sweepTabs(node[k], depth + 1);
      }
    }
  }

  function reportPersonalOnce(d) {
    var has = function (k) { return Object.prototype.hasOwnProperty.call(d, k) ? "有" : "无"; };
    var msg = "顶层键数 " + Object.keys(d).length
      + " | monthly_card_entrance=" + has("monthly_card_entrance")
      + ", personal_center_style_v2_vo=" + has("personal_center_style_v2_vo")
      + ", icon_set=" + has("icon_set");
    reportOnce("pdd_clean8" + "_personal", msg, "PDD v8 个人中心报告", msg);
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
    // 拼多多 App 大量请求走裸 IP 直连（靠 Host 头区分），域名与裸 IP 两种形态都要认，
    // 但裸 IP 必须 Host 头精确等于官方 API 域名才处理，避免误伤其他流量。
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
    var mayHaveTabs = body.indexOf("bottom_tabs") !== -1;
    if (!route && !mayHaveTabs) { $done({}); return; }
    var data;
    try { data = JSON.parse(body); } catch (e) { $done({}); return; }
    if (!isObj(data) || serverFailed(data)) { $done({}); return; }
    if (route) clean(data, route);
    if (mayHaveTabs) sweepTabs(data, 0);
    var after = JSON.stringify(data);
    if (after === body) { $done({}); return; }
    $done({ body: after });
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

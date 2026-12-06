// 拼多多去广告（自制版）v6 — Surge http-response
// 原则：只删广告字段，不改响应结构、不喂空响应、不写存储、不发请求；
// 任何异常（非 JSON、服务器错误、结构不认识）一律原样放行（fail-open）。
// v4 定案（2026-12-04 六轮诊断实证）：v3 偶发失灵的真因不是接口或结构，
// 而是拼多多部分会话走 QUIC 且直连裸 IP——域名级 QUIC 拦截够不着、
// 脚本根本看不到响应。v4 模块改全局拦 QUIC 逼流量回落 HTTPS（见模块 [Rule]）。
// v4 脚本改动：① 个人中心补新接口（路径以 /personal_center 结尾即认，
// 不绑代号——aquarius/hungary 已轮换过一次）；② 首页 hub 改后缀匹配；
// ③ 清洗逻辑与 v3 完全一致（已验证的结构：bottom_tabs/icon_set 等仍在）。
// v5（2026-12-04）：v4 拦住 QUIC 后标签仍在——hub 响应在诊断6 之后数小时
// 未再下发（标签配置有自己的缓存周期），bottom_tabs 的 link 原值始终没观测到。
// v5 对策：① 标签过滤改按 link 的文件名匹配（index.html 短名与完整 URL 两种
// 形态都认）；② 核心名单对不上时兜底按标题/link 特征定点摘视频类标签；
// ③ 自报：处理 hub/个人中心时把原始结构摘要弹一次通知（每种结构只报一次），
// 下次配置下发时既完成清洗、也留下现场，不再需要单独的诊断模块。
// v6（2026-12-06）：把 Egern 移植版 v2/v3 在真机上实证的两个修复搬回来——
// ① 主机认定放宽：v5 只认 api.pinduoduo.com / api.yangkeduo.com 两个主机，
//    但 MITM 名单里的 m.pinduoduo.net 下发的配置会被脚本自己的门卫整份
//    放行（Egern 侧实测标签因此悄悄复活）；现官方域名（pinduoduo/yangkeduo
//    的 .com/.net 本域及其任意子域名）都处理；裸 IP 仍须 Host 头精确等于
//    api.(pinduoduo|yangkeduo).com（与 Egern 版一致，保持严格）。
// ② 自报去重改「见过的签名集合」：服务器在两套标签配置间轮换时，v5 的
//    「只记上一个签名」会 A→B、B→A 反复弹窗；现每种结构一生只报一次
//    （上限记 20 种），标签报告同时带上下发主机名，便于定位下发通道。
// 清洗逻辑与 v5 逐字一致。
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
  // 只记上一个签名会 A→B、B→A 反复弹；集合版每种结构一生只报一次。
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

  function filterTabs(tabs) {
    if (!Array.isArray(tabs) || !tabs.length) return tabs;
    // 自报：标签原始结构（标题+link）每种只报一次，核对名单是否还对得上
    try {
      var parts = [];
      for (var r = 0; r < tabs.length && r < 8; r++) {
        var rt = tabs[r];
        if (isObj(rt)) parts.push((tabTitle(rt) ? tabTitle(rt) + "=" : "") + (typeof rt.link === "string" ? trunc(rt.link, 50) : "?无link"));
        else parts.push("?" + typeof rt);
      }
      reportOnce("pdd_clean6" + "_tabs", CUR_HOST + "|" + parts.join("|"), "PDD v6 标签报告", "[" + tabs.length + "] @" + CUR_HOST + " " + parts.join(" | "));
    } catch (e) {}
    // 核心三项按 link 的文件名认（短名 index.html 与完整 URL 都行），认出 ≥2 项才按名单过滤
    var coreFound = 0, i, item;
    for (i = 0; i < tabs.length; i++) {
      item = tabs[i];
      if (isObj(item) && typeof item.link === "string" && KEEP_TABS.indexOf(baseName(item.link)) !== -1) coreFound++;
    }
    if (coreFound >= 2) {
      return tabs.filter(function (t) {
        if (!isObj(t) || typeof t.link !== "string") return true;
        return KEEP_TABS.indexOf(baseName(t.link)) !== -1;
      });
    }
    // 名单对不上时的兜底：按标题/link 特征定点摘视频类标签，一个都摘不到就整份放行
    var dropped = 0;
    var kept = tabs.filter(function (t) {
      if (!isObj(t)) return true;
      var hay = ((typeof t.link === "string" ? baseName(t.link) : "") + " " + tabTitle(t)).toLowerCase();
      if (hay.indexOf("video") !== -1 || hay.indexOf("live") !== -1 || hay.indexOf("多多视频") !== -1) { dropped++; return false; }
      return true;
    });
    return dropped ? kept : tabs;
  }

  function reportPersonalOnce(d) {
    var has = function (k) { return Object.prototype.hasOwnProperty.call(d, k) ? "有" : "无"; };
    var msg = "顶层键数 " + Object.keys(d).length
      + " | monthly_card_entrance=" + has("monthly_card_entrance")
      + ", personal_center_style_v2_vo=" + has("personal_center_style_v2_vo")
      + ", icon_set=" + has("icon_set");
    reportOnce("pdd_clean6" + "_personal", msg, "PDD v6 个人中心报告", msg);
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
    var route = resolveRoute(url.pathname);
    if (!route) { $done({}); return; }
    var body = $response.body;
    if (typeof body !== "string" || !body) { $done({}); return; }
    var data;
    try { data = JSON.parse(body); } catch (e) { $done({}); return; }
    if (!isObj(data) || serverFailed(data)) { $done({}); return; }
    clean(data, route);
    var after = JSON.stringify(data);
    if (after === body) { $done({}); return; }
    $done({ body: after });
  } catch (e) {
    try { $done({}); } catch (_) {}
  }
})();

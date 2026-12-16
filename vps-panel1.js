// VPS 服务器监控面板（Surge 版）
// 数据来自服务器上的 vps-stats 接口（token 校验），只连你自己的服务器。
const args = {};
($argument || '').split('&').forEach(kv => {
  const i = kv.indexOf('=');
  if (i > 0) args[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
});
const URL_BASE = (args.SERVER_URL || '').replace(/\/+$/, '');
const TOKEN = args.TOKEN || '';
const NAME = args.NAME || 'VPS';
const LIMIT_GB = Number(args.LIMIT_GB) || 1000;
const CACHE_KEY = 'vps-panel-cache-v1';

function fmtBytes(b) {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i === 0 ? b : b.toFixed(b >= 100 ? 0 : 1)) + u[i];
}
function pct(used, total) { return total ? Math.round(used / total * 100) : 0; }
function fmtUptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return (d ? d + '天' : '') + h + '小时' + m + '分';
}
function render(d, stale) {
  const memP = pct(d.mem_used, d.mem_total);
  const diskP = pct(d.disk_used, d.disk_total);
  const monthTotal = (d.month_rx || 0) + (d.month_tx || 0);
  const limitBytes = LIMIT_GB * 1024 * 1024 * 1024;
  const trafP = pct(monthTotal, limitBytes);
  const worst = Math.max(d.cpu, memP, trafP);
  const color = worst >= 90 ? '#FF3B30' : worst >= 70 ? '#FF9500' : '#34C759';
  const lines = [
    `CPU ${d.cpu}% · 负载 ${d.load[0]} / ${d.load[1]} / ${d.load[2]}`,
    `内存 ${fmtBytes(d.mem_used)} / ${fmtBytes(d.mem_total)} (${memP}%)`,
    `磁盘 ${fmtBytes(d.disk_used)} / ${fmtBytes(d.disk_total)} (${diskP}%)`,
    `本月流量 ↓${fmtBytes(d.month_rx)} ↑${fmtBytes(d.month_tx)} · 合计 ${fmtBytes(monthTotal)} / ${LIMIT_GB}GB (${trafP}%)`,
    `运行时长 ${fmtUptime(d.uptime)}`,
  ];
  if (stale) lines.push('⚠️ 更新失败，显示上次数据');
  $done({ title: `🖥 ${NAME}`, content: lines.join('\n'), icon: 'server.rack', 'icon-color': color });
}
function fail() {
  const cached = $persistentStore.read(CACHE_KEY);
  if (cached) {
    try { render(JSON.parse(cached), true); return; } catch (e) {}
  }
  $done({ title: `🖥 ${NAME}`, content: '连接服务器失败，检查地址与 Token', icon: 'server.rack', 'icon-color': '#FF3B30' });
}

if (!URL_BASE || !TOKEN || TOKEN === '填你的Token') {
  $done({ title: `🖥 ${NAME}`, content: '请在模块参数里填服务器地址和 Token', icon: 'server.rack', 'icon-color': '#FF9500' });
} else {
  $httpClient.get({ url: `${URL_BASE}/?token=${encodeURIComponent(TOKEN)}`, timeout: 10 }, (err, resp, data) => {
    if (err || !resp || resp.status !== 200) { fail(); return; }
    try {
      const d = JSON.parse(data);
      $persistentStore.write(data, CACHE_KEY);
      render(d, false);
    } catch (e) { fail(); }
  });
}

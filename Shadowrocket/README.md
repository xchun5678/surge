# Shadowrocket 配置

由本人 Surge 现行配置移植的小火箭（Shadowrocket）完整配置：`Shadowrocket.conf`。

## 导入

1. 在小火箭中导入 `Shadowrocket.conf`（本地文件或本目录的 raw 链接）。
2. 首页添加机场订阅，并分别命名为 `✈️A` / `✈️L` / `✈️B`；自建节点按原名添加（🇯🇵 Oracle | Tokyo、🇸🇬Oracle | SG、🇸🇬STARLINK-AWS SG、🇺🇸 San Jose、🇺🇸 Phoenix）。订阅与节点密钥不写进配置文件。
3. 设置 → GeoLite2 填 Hackl0us 的 Country.mmdb（与 Surge/QX 同库）。
4. 全局路由切到「配置」。

## 与 Surge 版的差异

- 地区组：Surge 的 Smart 组小火箭没有，降级为 url-test（按延迟选最快，无按站点粘性），按节点名正则筛选。
- Tailscale、Panel 面板、Map Local 模块不移植（小火箭不支持）。
- 加密 DNS 用阿里 DoH；专属 DoQ 域名不进公开仓库。
- MITM 默认关闭。
- 规则顺序与 Surge 一致：Tesla、TestFlight、AppleIntelligence、Muse、AIGC、Apple … China/ChinaCIDR/ChinaASN、GEOIP CN、FINAL 落 Final；Dtcpay 走 DIRECT，Coinbase 走 Proxy。
- [Host] 保留 App Store 与 ctexcel 钉 119.29.29.29 解析。

## 待办

- [ ] 真机导入实测（地区组正则、节点名对齐）
- [ ] 自制模块（拼多多/淘宝/RedNote 等）小火箭版

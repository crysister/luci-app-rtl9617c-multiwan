# luci-app-rtl9617c-multiwan

[English](README_EN.md) | 简体中文

Realtek RTL9617C（Taurus）统一 **多宽带业务总控、端口/VLAN 绑定与硬件加速策略分流** 插件，作为 [crysister/rtl9617c-packages](https://github.com/crysister/rtl9617c-packages) 的独立子模块维护。

## 核心能力

- **光口/电口统一多拨与桥接混合编排**：同时支持 PON 光口（`pon0`）与独立电口（`eth*`）作为上行；原生支持同 VLAN `macvlan` PPPoE / DHCP / IPoE 多拨（含运营商 MAC 绑定与 DHCP Option）、单口桥接以及多宽带同口混接，前置冲突检测可主动拦截 `DEVICE_CLAIM_FAILED` 等常见桥/VLAN/MAC 冲突。
- **0% CPU 硬件加速协同与芯片配额审计**：实时读取 RTL9617C FE 硬件加速 `source_mac`（上限 15）与 `interface`（上限 32）表项占用，兼容 `macvlan` 双向硬件 NAT 卸载；策略标记仅使用 `ctmark` 的 `[23:16]` 字节（`0x00ff0000`），与 `luci-app-rtl9617c-qos-v2`（`0xff000000`）完全隔离共存。
- **fw4 安全解耦与入站回程固定**：独立维护 `table inet rtl9617c_mwan`（存放于 `/var/run/rtl9617c-multiwan/ruleset.nft`），不侵入 `/etc/nftables.d/`，避免破坏 `fw4 reload`；在 `prerouting` / `output` 阶段自动固定多线入站公网访问及端口转发回程路径。
- **健康探测、加权负载均衡与策略分流**：内置 `rtl9617c-multiwan-trackd` 探测守护进程，支持多线路权重叠加、主备故障切换、自动维护 `default_pool` 与 `main` 表优先级路由，并支持按源 IP/MAC、目标网段、协议与端口（爱快风格）策略分流及 IPTV v2 业务交接。
- **LuCI 四标签页双模式控制台（入口：`网络 → 多宽带与业务总控`）**：包含驾驶舱（Cockpit）、业务与端口绑定（Services）、多线切换与策略分流（Policy）、探测与安全回滚（Settings）；支持右上角一键切换 **「场景模式」**（消费级路由器极简总览与 5 场景一键分流）与 **「专业版」**（NOC 工程控制台、FTTR 风格可缩放/全屏实时分流拓扑画布、8 阶内核流水线与实时 `ip rule`/路由表/`nftables` 透视，以及交互式 **1D-TCN 因果空洞卷积路径图**），完整支持中英文（`zh_Hans`）与浅色/深色主题。

## 文档与教程

- 📘 **[多宽带与业务总控配置教程与避坑指南](docs/SETUP_GUIDE.md)**（含同 VLAN 多拨叠加、桥接混合、光/电口混接、策略分流与实机排障案例）

## 包含软件包

| 软件包 | 说明 |
| :--- | :--- |
| `luci-app-rtl9617c-multiwan` | LuCI Web 界面、ucode 编排/分流引擎、`trackd` 守护进程与 rpcd 后端 |
| `luci-i18n-rtl9617c-multiwan-zh-cn` | 简体中文语言包 |

## 许可证

GPL-2.0-or-later（详见 [LICENSE](LICENSE)）。

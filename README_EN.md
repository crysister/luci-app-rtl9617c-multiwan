# luci-app-rtl9617c-multiwan

English | [简体中文](README.md)

Unified **Multi-WAN, Port/VLAN Binding & Hardware-Offload Policy Steering** controller for Realtek RTL9617C (Taurus), maintained as a standalone submodule of [crysister/rtl9617c-packages](https://github.com/crysister/rtl9617c-packages).

## Highlights

- **Unified PON & Ethernet Multi-Dial / Bridge Orchestration**: Supports both PON (`pon0`) and Ethernet (`eth*`) uplinks, same-VLAN `macvlan` PPPoE / DHCP / IPoE multi-dial (including MAC-bound DHCP & carrier options), port-level bridging, and hybrid multi-service topologies with pre-flight conflict guards (preventing `DEVICE_CLAIM_FAILED` bridge/VLAN/MAC collisions).
- **0% CPU Hardware Offload & FE Budget Telemetry**: Live auditing of RTL9617C FE hardware `source_mac` (limit 15) and `interface` (limit 32) tables alongside bidirectional `macvlan` hardware NAT offload; uses `ctmark` byte `[23:16]` (`0x00ff0000`) exclusively to coexist cleanly with `luci-app-rtl9617c-qos-v2` (`0xff000000`).
- **fw4-Safe Standalone nftables & Inbound Reply Pinning**: Maintains `table inet rtl9617c_mwan` outside `/etc/nftables.d/` (`/var/run/rtl9617c-multiwan/ruleset.nft`) so `fw4 reload` never breaks; pins inbound multi-WAN connections and port-forward replies via `prerouting` and `output` connmark restoration.
- **Health Tracking, Weighted Load Balancing & Policy Steering**: Built-in `rtl9617c-multiwan-trackd` health monitor supporting weighted load balancing, active/standby failover, priority-ordered `main`-table fallback routes, automatic `default_pool` lifecycle management, per-client/port/subnet policy steering, and IPTV v2 handoff.
- **4-Tab Dual-Mode LuCI Cockpit (`Network → Multi-WAN & Service Orchestrator`)**: Cockpit, Services & Port Binding, Policy & Load Balancing, and Failover & Safety Rollback; one-click switch between **Scene Mode** (flagship consumer dashboard & 5-scenario presets) and **Pro Mode** (NOC engineering workbench, zoomable/fullscreen live traffic topology canvas, 8-stage kernel pipeline & live `ip rule`/route/`nftables` inspector, and an interactive **1D-TCN Dilated Causal Convolution Path Graph**) with full `zh_Hans` localization and light/dark theme support.

## Documentation

- 📘 **[Setup & Troubleshooting Guide (中文)](docs/SETUP_GUIDE.md)** — Covers same-VLAN multi-dial aggregation, bridge/route hybrids, PON + Ethernet WAN, policy steering, hardware offload verification, and real-world pitfalls.

## Packages

| Package | Description |
| :--- | :--- |
| `luci-app-rtl9617c-multiwan` | LuCI web interface, ucode orchestrator/nft engine, `trackd` daemon, and rpcd backend |
| `luci-i18n-rtl9617c-multiwan-zh-cn` | Simplified Chinese translation |

## License

GPL-2.0-or-later (see [LICENSE](LICENSE)).

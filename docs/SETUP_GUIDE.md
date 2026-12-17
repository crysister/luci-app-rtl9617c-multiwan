# RTL9617C 多宽带与业务总控配置教程与避坑指南

> 本文档面向 `luci-app-rtl9617c-multiwan`（LuCI 菜单：**网络 → 多宽带与业务总控**），整理自实机（XG-PON / FTTH 光猫路由一体及电口多线）部署与远程排障中的真实踩坑经验，覆盖多拨叠加、桥接混合、电口多线、策略分流与 0% CPU 硬件加速验证。

---

## 一、开始前必看（前置条件与头号避坑）

### 1. 确认固件已包含 `macvlan` 双向硬件加速内核补丁

如果使用**同 VLAN 多拨**（例如 `pon0.41` 上同时拨两条及以上 PPPoE），底层依赖内核 `macvlan_dev_fill_forward_path` 实现 RTL9617C FE 双向硬件 NAT 卸载：

- **Web 界面查看**：打开 **多宽带与业务总控 → 硬件加速驾驶舱**，查看内核能力卡片是否显示支持 `macvlan` 硬件加速。
- **SSH 命令行查看**：
  ```sh
  grep macvlan_dev_fill_forward_path /proc/kallsyms
  ```
  - 有输出：双向（上行 + 下行）硬件加速就绪。
  - 无输出：仍可正常拨号联网，但同 VLAN `macvlan` 流量不会进入硬件加速（或出现单向未加速），需升级至包含 PR #28 补丁的新版固件。

### 2. 清理原有手工网络配置（解决 90% 的 `DEVICE_CLAIM_FAILED`）

**这是实机部署中最容易踩的坑。** 启用总控前，请先打开 **网络 → 接口** 与 **网络 → 接口 → 设备**，检查并清理以下手工残留：

1. **检查 `br-lan` 桥接成员**：确认没有把上行光口 VLAN（例如 `pon0.41`）手工勾选进 `br-lan`。一旦 `pon0.41` 被其它网桥占用，总控再基于它建 `macvlan` 或拨号，netifd 就会报错 `DEVICE_CLAIM_FAILED`。
2. **检查重复 802.1Q VLAN 设备**：确认没有手工建过同 VID 的匿名 `pon0.41` 设备，或先删除/停用不再使用的旧 `wan` / `wan6` 接口，避免新旧接口同时抢占同一上行 VLAN。
3. **检查内核模块**：`luci-app-rtl9617c-multiwan` 已将 `kmod-macvlan`、`ip-full`、`nftables-json`、`conntrack` 写入包依赖；若手工单装 `.apk` 漏装依赖，总控预检会拦截并提示 `KMOD_MACVLAN_MISSING`。

> 新版总控在保存/应用前会自动运行冲突预检（拦截 `UNMANAGED_BRIDGE_CONFLICT`、`UNMANAGED_VLAN_CONFLICT`、`DUP_GROUP_MAC`、`MACVLAN_PARENT_MAC_CONFLICT` 等问题），并会在应用前自动保存配置快照用于一键回滚。

---

## 二、四个标签页速览

```mermaid
flowchart LR
    A["1. 业务与端口绑定<br/>定义上行宽带/桥接/电口WAN与网口绑定"] --> B["2. 多线切换与策略分流<br/>组建线路池(负载均衡/主备) + 设为默认池 + 分流规则"]
    B --> C["3. 硬件加速驾驶舱<br/>查看在线/延迟/FE硬件配额/卸载流数/告警"]
    C --> D["4. 探测与安全回滚<br/>调优健康探测阈值 / 一键恢复历史快照"]
```

| 标签页 | 主要作用 |
| :--- | :--- |
| **硬件加速驾驶舱** (`Acceleration Cockpit`) | 查看所有业务接口在线状态、探测延迟、IPv4/IPv6 地址、netifd 报错徽章、RTL9617C FE 硬件配额（`source_mac` 上限 15、`interface` 上限 32）、硬件卸载流数与事件日志 |
| **业务与端口绑定** (`Services & Port Binding`) | 总控主开关、默认上行设备（默认 `pon0`）、添加/编辑每条宽带（PPPoE / DHCP / 静态 / 桥接 / IPTV v2 交接）、管理物理网口（`lan1`–`lan4`）绑定关系 |
| **多线切换与策略分流** (`Failover & Policy Steering`) | 创建负载均衡或主备容灾线路池、**设置全局默认线路池**、维护 IP 集合（IPSet）、按客户端 MAC/IP、目标网段、协议/端口编写爱快风格策略分流规则 |
| **探测与安全回滚** (`Probe & Rollback`) | 调整 `trackd` 探测间隔/超时/离线与恢复阈值、故障切换时自动清理旧硬件流表、管理防火墙集成，以及从 `/etc/rtl9617c-multiwan/snapshot.json` 一键安全回滚 |

---

## 三、常见场景一步步配置

### 场景 0：零断网纳管系统已有 OpenWrt 宽带接口（老用户升级推荐）

适用条件：你已经在 OpenWrt 原生 **网络 → 接口** 中配置并拨通了一条或多条宽带（例如默认的 `wan` / `pon0.3961`、`wan2`、电口 DHCP 或 WireGuard），不想删掉重配拨号，希望直接接入多宽带总控的驾驶舱、负载均衡、智能会话保持、策略分流与 Auto-Pilot 智能试跑。

1. 打开 **宽带与端口绑定**，页面顶部 **「已发现的系统现有宽带接口」** 卡片会自动回显本机所有可纳管的原生外网接口（含协议、物理设备/VLAN、在线 IP 与网关）。
2. 点击对应接口右侧的 **「一键纳管绑定（零断网）」**：
   - 全程**不修改 `/etc/config/network`**、不触发 `network reload`，原有 PPPoE/DHCP 拨号与 IPv6 PD **0 秒中断**；
   - 总控会在内核自动为其分配独立策略路由表（`120–149`）与 `ctmark`，并通过 `hotplug` 实时镜像活跃路由。
   - 若后续在**相同 VLAN**（如 `pon0.3961`）上再新增第二条拨号，编译器会自动感知原 `wan` 占用并为第二条线路套用 `macvlan (vepa)` 避开 MAC 冲突。
3. 仅当需要在**同一 VLAN** 上同时做「拨号 + 下联 LAN 口二层桥接透传」时，才需点击 **「导入为托管线路」**（一键复制拨号凭据，应用时临时停用重复原生接口，回滚时自动恢复）。

---

### 场景 1：单光纤同 VLAN 双拨 / 多拨 + 1:1 宽带叠加（最常用）

适用条件：同一根光纤（`pon0`）下的同一互联网 VLAN（例如 `41`），需要同时拨 2 条及以上宽带（不同账号或运营商支持同账号多拨叠加）。

1. 进入 **业务与端口绑定**：
   - 打开 **启用多宽带业务总控**，默认上行接口保持 `pon0`。
   - 点击 **新增业务** 创建第一条宽带（例如 ID 填 `wan1`）：
     - 业务类型：`Internet`
     - 模式：`PPPoE 拨号`
     - 上行设备：留空（继承默认 `pon0`）
     - VLAN ID：填运营商上网 VLAN（如 `41`）
     - MAC 地址：**留空自动生成**，或手动填写**本地管理单播 MAC**（第二字节为偶数，如 `02:96:17:01:01:01`）。**切勿直接复制 `pon0` 的原始 MAC，也不要与其他多拨业务重复！**
     - 填写宽带账号与密码，按需开启 IPv6（`auto`），勾选 **默认路由 / 策略表**（`defaultroute=1`）。
   - 同样方式新增第二条宽带 `wan2`（相同 VLAN `41`，不同 MAC，勾选 **默认路由 / 策略表**）。
   - 点击 **保存并应用**。
2. 进入 **硬件加速驾驶舱** 检查上线：
   - 等待数秒，确认 `wan1`、`wan2` 均获取到 IPv4/IPv6 地址且健康状态变为 **在线**。
3. **关键一步 —— 绑定默认线路池（不设就不会叠加！）**：
   - 进入 **多线切换与策略分流** → **线路池** → **新增线路池**（例如名称 `chinanet`）：
     - 策略：`加权负载均衡 (balanced)`
     - 成员与权重：`wan1` 权重 `1`、`wan2` 权重 `1`（若一条 500M 一条 1000M，可设 `1:2`）。
   - 保存后，**确认该线路池显示为「默认线路池」**（若不是，点击该池的 **设为默认线路池** 并确认页面刷新生效）。
4. 测速验证：
   - 使用**多线程**测速工具（Speedtest 多连接、测速网、迅雷/BT 多线程下载）验证带宽叠加效果。
   - 注意：多线均衡按连接（五元组/会话）哈希分发，**单线程测速只会跑在其中一条线上**，这是避免 TCP 乱序断流的正常机制。

---

### 场景 2：同一 VLAN 混合接入（一路光猫路由拨号 + 一路桥接透传给下级软路由）

适用条件：同一条光纤、同一 VLAN（如 `41`），光猫自己拨一条宽带给家里 Wi-Fi/常规设备，同时把另一条宽带原样桥接透传到 `lan2` 口给软路由拨号。

1. 在 **业务与端口绑定** 中新增两条相同 VLAN `41` 的业务：
   - `wan1`：模式选 `PPPoE 拨号`，填写光猫自用账号密码。
   - `br_soft`：模式选 `桥接 (bridge)`。
2. 在页面下方的 **物理端口绑定** 中：
   - 将 `lan2` 的 Untagged 业务设为 `br_soft`。
   - **至少保留一个网口（如 `lan1`）留在 `br-lan`**，否则安全门禁会报 `LAN_LOCKOUT` 防止把你自己锁在管理后台外面。
3. 点击 **保存并应用**：
   - 总控会自动为 VLAN `41` 创建隐式转发网桥，同时用独立 `macvlan` 隔离光猫自身的 `wan1` 拨号，无需手工去改 `br-lan` 或新建桥接设备。

---

### 场景 3：双运营商 / 光口 + 电口 WAN 混合接入

适用条件：主宽带走光口 `pon0`，第二条宽带来自另一家运营商的外部光猫（网线插在本机 `lan4` 口，用 PPPoE 或 DHCP 接入）。

> **说明**：GPON / XG-PON 物理层同一根光纤只能注册一个 ONU/LOID，无法单光口同时向两家不同运营商注册两个 LOID；双运营商接入请采用「`pon0` 光口 + 电口 WAN」组合。

1. 在 **业务与端口绑定** 中新增业务 `wan_cu`：
   - **上行设备**：显式选择对应物理电口（例如 `lan4`）。
   - **VLAN ID**：外部光猫已做桥接且需要打 Tag 时填对应 VID；若外部光猫已去 Tag 或已是路由模式，VLAN ID **留空（Untagged）**。
   - **模式**：按外部设备选择 `PPPoE 拨号`、`DHCP 客户端` 或 `静态 IP`。
2. 保存并应用后，总控会**自动将 `lan4` 从 `br-lan` 摘除**作为独立 WAN 口使用（前提是 `lan4` 没有被端口绑定表另行占用，否则预检会报 `UPLINK_PORT_BIND_CONFLICT`）。
3. 在 **多线切换与策略分流** 中将 `wan1`（光口）与 `wan_cu`（电口）加入同一线路池，即可按需做主备容灾或加权分流。

---

### 场景 4：MAC 绑定 DHCP / IPoE 专线与企业内网（如 IPTV 专线 / 校园网）

部分地区 IPoE 宽带或专线要求克隆原始终端 MAC、发送特定 Option 60/61 或不接管默认路由：

1. 新增业务，模式选 `DHCP 客户端`：
   - **MAC 地址**：填入运营商绑定的 MAC。
   - **DHCP Client ID (Option 61)**：选择 `clone_mac`（自动生成 `01<MAC>` 十六进制发送），或选 `custom` 填入抓包值，不需要时选 `none`。
   - **Option 60 / Hostname / reqopts**：按运营商要求填写（默认支持请求 `121 249` 无类静态路由）。
2. 若该线路仅用于访问运营商内网/专线、**不要接管全屋默认上网**：
   - 取消勾选 **默认路由 / 策略表**（`defaultroute=0`，即内网模式），并可在 **自定义静态路由** 中填写需要走该口的目标网段（CIDR 列表）。

---

### 场景 5：按设备、网口、端口或网段策略分流（爱快风格）

进入 **多线切换与策略分流**：

- **指定某个 LAN 口全部走某条宽带**：在 **业务与端口绑定** 中，将该物理口的 Untagged 设为 `routed:<业务ID>`（网口仍留在 `br-lan` 可访问管理页，但出站流量自动强制走指定宽带）。
- **指定设备（游戏机 / NAS / PC）走固定公网宽带**：新增分流规则，填写 **源 IP** 或 **源 MAC**，目标选具体线路（如 `wan1`）或线路池（如 `pool:chinanet`）。
- **指定目标端口或目标网段分流**：
  - 填写 **目标端口** 时，**协议必须选 `tcp`、`udp` 或 `tcpudp`**（不能留 `any`，否则校验报 `RULE_PORT_NEEDS_L4`）。
  - 批量目标网段可先在 **IP 集合** 中建立（区分 IPv4 / IPv6 集合，规则协议族需与集合一致），再在分流规则中引用。

---

### 场景 6：与 `IPTV v2` 和 `QoS v2` 共存联动

- **与 `luci-app-rtl9617c-iptv-v2` 共存**：
  - 路由表严格隔离：`IPTV v2` 专用 `table 108`，Multi-WAN 占用 `table 120–149`，绝不打架。
  - 若需在总控中登记 IPTV 占用，可新增一条模式为 **`IPTV v2 交接 (iptv_v2)`** 的记录；切勿在 Multi-WAN 和 IPTV v2 两边同时用普通拨号/桥接配置同一个 VLAN。
  - 详见 [IPTV v2 配置教程](https://github.com/crysister/luci-app-rtl9617c-iptv-v2/blob/main/docs/SETUP_GUIDE.md)。
- **与 `luci-app-rtl9617c-qos-v2` 共存**：
  - `ctmark` 位段完全正交：`QoS v2` 仅使用高字节 `[31:24]`（`0xff000000`），Multi-WAN 仅使用 `[23:16]`（`0x00ff0000`），两者可同时开启且均兼容硬件卸载。
- **与透明代理（OpenClash / Nikki / PassWall / HomeProxy）零冲突共存（v2.0+）**：
  - `rtl9617c_mwan` 的 `prerouting` 钩子位于 `mangle + 5`、`output` 位于 `mangle + 10`，入口自动跳过低 16 位代理标记（`meta mark & 0x0000ffff != 0`）、常见 TUN 虚拟口及 Fake-IP 网段（`198.18.0.0/15`）；
  - Multi-WAN 路由策略表优先级位于 `pref 14050–15049`，严格排在 PassWall/Nikki（`100`）、OpenClash（`9999`）与 IPTV v2（`10000`）之后，永不截胡透明代理；还可在「探测与回滚」中可选将代理进程的出站标记锁定到某条低延迟宽带。
- **v2.0 智能会话保持、P2P 聚合与实时可视化看板**：
  - 默认主力策略池推荐选择 **`智能会话保持（源+目 IP）`**（`src_dst_sticky`），既杜绝网银/登录/游戏跨线掉线，又让不同节点自然跨线分担且单线离线时健康线路零重洗；
  - 配合新建一个 **`逐连接权重轮询（per_conn）`** 池并在「分流策略 → P2P / 多线程聚合加速协同」中绑定，即可实现 **日常稳如单线 + BT/PT/多线程下载自动满速叠加**；
  - 首屏「可视化看板」提供 2 秒实时多线吞吐/延迟 SVG 曲线、设定权重 vs 实际分流占比、实时流量流向拓扑、活跃会话保持表透视以及「路由仿真诊断器」。
- **v2.1 应用特征库、自定义域名分流、防共享 CDN 独立解析与内置运营商 CIDR 库**：
  - **378 款应用与泛域名首包分流**：自动复用 `rtl9617c-qos-v2` 的 378 款应用特征库（未装 `qos-v2` 时自动使用内置精简目录），通过 `dnsmasq 2.93 --nftset` 在客户端 DNS 解析瞬间将目标 IP 写入 `@mwan_dom_<规则ID>_v4/v6` 动态集合（TCP SYN 首包 100% 命中，0% CPU FE 硬件加速，零污染 `/etc/config/dhcp`）；对纯端口游戏/应用自动补全合并后的 `tcp/udp dport` 规则。
  - **按 WAN 独立 DNS 解析（Per-WAN Split DNS —— 防共享 CDN IP 冲突）**：
    - 许多大厂 CDN 会让多个不同域名共享同一节点 IP。当规则将某个域名/应用绑定到指定宽带并启用 **「按 WAN 独立 DNS 解析」**（默认开启）时，总控自动为该规则生成 `server=/域名/<该宽带运营商DNS>` 并在 `nftables output` 链锁定该 DNS 的 53 端口从目标宽带发出（优先取线路里手动填写的 `split_dns`，留空则自动识别该宽带的运营商 Peer DNS，并在多线共享同一主 DNS 时自动错开选用副 DNS；线路断线时自动撤下避免解析超时）。
    - **效果**：多运营商环境下，绑到电信的 `a.com` 拿到电信边缘 IP、绑到联通的 `b.com` 拿到联通边缘 IP，从解析源头物理隔离 CDN 碰撞。
    - **极端共享 Anycast 节点说明**：若两个规则域名都托管在 Cloudflare 等全球统一 Anycast 节点且需要同机同秒区分出口，建议将该类域名交由透明代理（OpenClash / Mihomo）的 Fake-IP 引擎按域名直接指定 `interface-name: pppoe-mwan_wan1` 或 `routing-mark: 0x00010000`（与总控 `mangle + 5` / `pref 15000` 天然零冲突）。
  - **内置离线聚合运营商 CIDR 库**：内置中国电信（`ct`）、中国联通（`cu`）、中国移动（`cm`）、中国教育网（`cernet`）与中国大陆全量（`cn`）五套离线聚合网段，在规则中一键下拉即可按需加载为 `nft flags interval auto-merge` 区间集合，并支持页面一键在线更新或手工导入覆盖。
- **v2.2 四层全自动自学习闭环、共享 CDN 冲突检测与纯 C11 轻量 1D-TCN 拥塞预测**：
  - **L1 · DPI 增量回填 + 共享 CDN 冲突防串线 + 安全 `/24` 升格**：增量消费 `/proc/rtl9617c_dpi/audit_log`（按递增 `seq` $O(\Delta)$ 扫描），自动为 DoH/DoT/QUIC/直连 IP 回填 `@mwan_dom_<规则>_v4/v6`；一旦监测到某 `dst_ip` 在 30 分钟内同时承载 ≥2 个归属不同规则的根域名，立即标记为共享 CDN 冲突 IP（硬禁 `/24` 升格并撤回既有升格、将回填 TTL 缩至 60s、豁免 `on_offline='reject'` 严格阻断误杀、看板白盒告警）；纯净非共享 `/24` 在 10 分钟内学到 ≥3 节点时自动升格至 6 小时 TTL `@mwan_dom24_<规则>_v4`。
  - **L2 · P2P Swarm & Elephant 大流量自聚合**：自动提取 BT/WebRTC 内网端 `(lan_ip, sport)` 以及非金融白名单的高并发大流量下载（≥4 流且 ≥2 MiB）写入 `@mwan_p2p_ep_v4/v6`，免会话保持直入 `per_conn` 聚合池跑满多宽带。
  - **L3 · 纯 C11 预训练 1D-TCN 拥塞预测 + 热点 `/24` RTT 亲和度**：内置 362 参数（1.4 KB）预训练空洞 1D 卷积微模型（`/usr/sbin/rtl9617c-mwan-tcn`，零冷启动，单次推理 `< 0.05 ms`），结合闲时（`loadavg < 0.35`）全内存 L2 锚定自监督微调与 CBF 三重安全护栏（权重钳位 `[0.25x, 1.50x]`、10% 变化死区防抖、MAE 超限熔断回退公式）；另提供可选低预算热点 `/24` RTT 亲和度探测（每分钟 ≤3 次、连续 2 次领先 >15ms 写入 24h `@mwan_affinity_<wan>_v4`）。
  - **L4 · 看板白盒透明与一键人工兜底**：驾驶舱直接展示实时 DPI 发现（含不在特征库里的冷门/内网域名）、活跃自学习台账、共享 CDN 冲突列表与 1D-TCN 拥塞条，支持每行一键 **「固化为最高优永久规则」** 或 **「加入排除表」**。

---

## 四、实机踩坑与高频故障排查

### 坑 1：接口红色未连接，显示 `DEVICE_CLAIM_FAILED`

- **真实原因**：
  1. `pon0.<VID>` 已被手工加入 `br-lan` 或其他网桥；
  2. `/etc/config/network` 中已有未托管的同 VID `8021q` 设备；
  3. 同一 VLAN 下多条业务配了相同 MAC，或把某个 `macvlan` 的 MAC 设成了与父接口 `pon0` 相同；
  4. 固件未安装 `kmod-macvlan`。
- **解决方法**：
  - 先看驾驶舱顶部告警码（`UNMANAGED_BRIDGE_CONFLICT` / `UNMANAGED_VLAN_CONFLICT` / `DUP_GROUP_MAC` / `MACVLAN_PARENT_MAC_CONFLICT` / `KMOD_MACVLAN_MISSING`），按提示删掉冲突的手工配置后重新点「保存并应用」。
  - 命令行辅助定位：
    ```sh
    uci show network | grep -E "pon0\.|ports|br-lan"
    ifstatus mwan_wan1 | jsonfilter -e '@.errors'
    ```

---

### 坑 2：路由器自己能 ping 通外网，但电脑/手机打不开网页（`tracert` 卡在第一跳网关）或端口转发不通

- **真实原因（历史版本踩坑）**：
  1. 旧版把独立 nftables 表放在 `/etc/nftables.d/80-rtl9617c-multiwan.nft`，而 OpenWrt `fw4` 会把该目录文件直接 `include` 到 `table inet fw4 { ... }` 内部，导致 `fw4 reload` 报 `syntax error, unexpected table`，防火墙被冻死在旧接口列表，所有新 `mwan_*` 转发/NAT 全部失效；
  2. 双线公网场景下，外部从 `wan2` 进来的远程管理或端口转发请求，回包默认走了 `wan1` 被运营商丢弃。
- **解决方法**：
  - 升级到最新版（独立规则表已迁至 `/var/run/rtl9617c-multiwan/ruleset.nft`，并在应用/安装时自动删除遗留的 `/etc/nftables.d/80-rtl9617c-multiwan.nft`；同时在 `prerouting` 与 `output` 链自动用 `ct mark` 固定入站回程接口）。
  - 命令行验证防火墙是否健康：
    ```sh
    ls -l /etc/nftables.d/80-rtl9617c-multiwan.nft   # 应当不存在
    fw4 check && echo "fw4 OK"
    nft list table inet rtl9617c_mwan | head -n 40
    ```

---

### 坑 3：双拨通了但硬件加速没跑起来（或只加速下行、上行没加速）

- **真实原因**：
  1. 刷的仍是老内核（不含 `macvlan_dev_fill_forward_path`），导致 `macvlan` PPPoE 流无法满足双向硬件路径解析；
  2. 尚未开启软件/硬件 Flow Offloading，或总控硬件配额已满（`source_mac` 超过 15 或 `interface` 超过 32）。
- **验证方法**：
  ```sh
  # 1. 确认内核具备 macvlan 硬件路径回调
  grep macvlan_dev_fill_forward_path /proc/kallsyms

  # 2. 查看 RTL9617C FE 硬件资源占用与拒绝计数（正常 rejected 应为 0）
  cat /sys/kernel/debug/4f4300000.ethernet/resources

  # 3. 测速同时查看正在硬件卸载的流表（同时看到上/下行计数增长即双向卸载成功）
  cat /sys/kernel/debug/4f4300000.ethernet/flows | head -n 30
  conntrack -L 2>/dev/null | grep -c OFFLOAD
  ```

---

### 坑 4：配了 1:1 负载均衡，但测速完全不叠加

- **按顺序排查以下 3 点**：
  1. **最常见：未设置默认线路池或删掉旧池后残留无效引用**
     ```sh
     uci get rtl9617c_multiwan.global.default_pool
     nft list table inet rtl9617c_mwan | grep -A 15 "chain pool_"
     ```
     确认 `default_pool` 指向你当前启用的负载均衡池，且 `pool_<池名>` 中出现 `numgen inc mod ...` 或动态会话保持分发规则及各条线路都有命中计数增长。
  2. **确认两条线路都处于「在线」**：若某条线路健康探测失败（例如探测目标禁 ping），`trackd` 会自动将其踢出活跃池，此时只会走单线。可在「探测与安全回滚」换用稳定探测地址（如 `223.5.5.5`、`119.29.29.29`）。
  3. **确认测速方式与运营商策略**：必须使用多线程测速；部分地区运营商在 BRAS/OLT 侧对同一账号或同一端口限总带宽，若 `nft` 规则计数显示两条线均已分担流量但总速仍等于单线，则是运营商侧限速。

---

### 坑 5：系统日志出现 `rtl9617c-multiwan-trackd: RTNETLINK answers: No such file or directory`

- **原因与处理**：常见于接口刚启动、PPPoE 尚未拿到对端网关或对应策略路由表（`120–149`）刚被清理的瞬间。若接口已经拨通并显示在线，偶发启动期日志可忽略；若持续刷屏，检查接口是否真的拿到 IP 和网关：
  ```sh
  ip rule show | grep -E "14050|1406|1408|1500"
  ip route show table 120
  ip route show table 121
  cat /var/run/rtl9617c-multiwan/state.json
  ```

---

### 坑 6：多拨获得公网 IP 后的安全警告（强烈建议检查！）

开启多拨后设备很可能直接拿到公网 IPv4 / IPv6 地址，**务必确认**：
1. 立即修改默认 root 密码（**绝不要保留 `admin` 等弱密码**）；
2. **网络 → 防火墙** 中 `wan` 区域的 **入站数据 (Input)** 必须保持 **`拒绝 (REJECT)`**，切勿为了远程调试设为 `接受 (ACCEPT)`；
3. 不要将 SSH `22` 或 LuCI `80` 直接暴露到公网；需要远程管理请使用 WireGuard / Tailscale / ZeroTier 等加密隧道。

---

## 五、一键安全回滚与常用诊断命令

### 改坏配置如何快速恢复

- **Web 界面**：进入 **多宽带与业务总控 → 探测与安全回滚**，点击 **从快照回滚**，即可恢复开启总控前的 `/etc/config/network` 与 `/etc/config/firewall`。
- **SSH 命令行紧急清理**：
  ```sh
  /etc/init.d/rtl9617c-multiwan stop
  /usr/libexec/rtl9617c-multiwan-apply cleanup
  ```

### 一键体检命令（反馈问题时贴出以下输出即可秒定位）

```sh
echo "=== 1. UCI ===" && uci show rtl9617c_multiwan
echo "=== 2. TRACKD ===" && cat /var/run/rtl9617c-multiwan/state.json 2>/dev/null
echo "=== 3. IP RULE ===" && ip rule show
echo "=== 4. MAIN DEFAULT ===" && ip -4 route show default; ip -6 route show default
echo "=== 5. NFT MWAN ===" && nft list table inet rtl9617c_mwan 2>/dev/null
echo "=== 6. FW4 ===" && fw4 check && echo "fw4 OK"
echo "=== 7. FE HW ===" && cat /sys/kernel/debug/4f4300000.ethernet/resources 2>/dev/null
```


---

## 六、v2.3–v2.4 新特性：双界面模式、可缩放拓扑、1D-TCN 卷积路径与智能试跑

> **菜单入口说明**：从 v2.4.0-r3 起，多宽带总控已统一收归至 **网络 → 多宽带与业务总控**（`admin/network/rtl9617c_multiwan`），覆盖光口与电口全场景；旧路径 `admin/onu/multiwan` 保留为静默兼容跳转，浏览器会自动同步最新菜单缓存。

### 1. 场景模式 vs 专业版一键切换
页面右上角固定提供全局模式切换胶囊（持久化保存至 UCI 与浏览器本地，窄屏/竖屏不换行错位）：
- **场景模式（默认，对标旗舰消费级路由器）**：
  - **驾驶舱**：顶部健康光球 + 实时总下载/上传大字仪表盘、宽带在线卡片（支持现有宽带一键零断网纳管）、清爽整宽网速/延迟曲线与智能试跑卡片；
  - **业务与端口**：一键纳管系统已有宽带，物理网口提供直观用途下拉（家庭上网口 / 桥接透传 / 专线绑定），保存时无损保留专业版的 Tagged VLAN 配置；
  - **切换与分流**：提供 **5 张一键场景卡**（智能均衡叠加 / 按运营商智能直连 / 游戏与直播低延迟 / 主备无缝切换 / 主线满载溢流）与简洁指定规则列表；
  - **探测与安全**：安全保护状态横幅 + 3 档灵敏度预设卡（急速 / 均衡 / 稳健）+ 4 项常用开关与一键快照回滚。
- **专业版（面向资深网络运维 / NOC 工程控制台）**：
  - 顶部高密度 LED 遥测条 + 分段子工作区切换，完整提供多算法策略池、P2P 协同、32-bit `ctmark` 位段隔离寄存器、5 套国内运营商 CIDR 库、FE `SMAC`/`EIF` 预算与完整 JSON/UCI 导入导出；
  - **FTTR 风格可缩放分流拓扑画布**：支持拖拽平移、滚轮缩放、`自适应 / 1:1 / 全屏`（`Esc` 退出）及活跃流量脉冲动画；
  - **8 阶数据面流水线与内核透视**：实时直查 `ip -4/-6 rule`、策略路由表 `120–149`、`nft list table inet rtl9617c_mwan` 及内联报文路由追踪器；
  - **交互式 1D-TCN 因果空洞卷积路径图**（位于驾驶舱「专业版 → AI 自学习与试跑」子标签）：按后端 362 参数（1.4 KB）纯 C11 1D-TCN 真实结构绘制 `X[16×5]` 五通道输入热力条 → `Conv1d(d=1)` → `Conv1d(d=2)` → `Global Avg+Max Pool` → `Linear Head (6s 风险/稳定性)` → `三层 CBF 安全屏障` → 权重调制与空闲 L2 锚定 SGD 回传环路；支持缩放/全屏、点击任意 `H2/H1/X` 节点追踪因果感受野，并提供 **「演练拥塞波」** 一键可视化演练。

### 2. 智能试跑 · 自动优选归类（Auto-Pilot）
- **独立开关**：可在场景模式、驾驶舱或高级设置中一键开启/关闭（`option autopilot_enabled`）。
- **并发多线 TCP 握手测速（不怕禁 ping）**：内置纯 C11 并发非阻塞 `rtl9617c-mwan-tcn probe-tcp` 探针，直接测量常用应用/域名在多条宽带上的真实 TCP SYN→SYN-ACK 延迟、抖动与建连成功率，并自动跳过共享 CDN 冲突 IP。
- **自动归类生效（Tier 3a）**：样本数与置信度达标后自动归类到最优宽带（写入 `@mwan_ap_<wan>_v4/v6` 并联动 Per-WAN Split DNS），优先级严格低于人工显式规则。
- **关闭开关不丢成绩单，随时导出微调**：关闭 `autopilot_enabled` 会立即停止 Tier-3a 自动分流，但试跑数据完整保留在 `/etc/rtl9617c-multiwan/autopilot.json`，随时可点 **「导出微调 (JSON/UCI)」** 离线修改后重新导入或一键转为固定显式规则。

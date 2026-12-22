include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-rtl9617c-multiwan
PKG_VERSION:=2.4.0
PKG_RELEASE:=7
PKG_LICENSE:=GPL-2.0-or-later
PKG_BUILD_DEPENDS:=luci-base/host

include $(INCLUDE_DIR)/package.mk

define Package/rtl9617c-mwan-tcn
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Realtek Taurus (RTL9617C/9615C/9607DM) Multi-WAN 1D-TCN congestion forecaster (pure C11)
  DEPENDS:=@(TARGET_taurus||TARGET_rtl9617c)
endef

define Package/rtl9617c-mwan-tcn/description
  Zero-dependency pure C11 362-parameter (1.4 KB) pretrained 1D-TCN congestion
  forecaster with idle-time L2-anchored self-supervised fine-tuning and 3-layer
  CBF safety shield for RTL9617C Multi-WAN adaptive load balancing.
endef

define Package/luci-app-rtl9617c-multiwan
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Realtek Taurus (RTL9617C/9615C/9607DM) Unified Multi-WAN, Port/VLAN Binding & Policy Steering
  PKGARCH:=all
  DEPENDS:=@(TARGET_taurus||TARGET_rtl9617c) \
    +luci-base +rpcd-mod-ucode +ucode-mod-fs +ucode-mod-uci +ucode-mod-ubus \
    +ip-full +kmod-macvlan +nftables-json +conntrack +rtl9617c-mwan-tcn
  URL:=https://github.com/crysister/luci-app-rtl9617c-multiwan
endef

define Package/luci-app-rtl9617c-multiwan/description
  Unified Realtek Taurus (RTL9617C/9615C/9607DM) optical gateway WAN service
  orchestrator, physical port and single-line VLAN multiplexing binder,
  health-tracked multi-WAN failover and load-balancing engine, and iKuai-style
  policy steering compatible with 0% CPU FE hardware offload and QoS v2 ctmark
  isolation.
endef

define Package/luci-app-rtl9617c-multiwan/conffiles
/etc/config/rtl9617c_multiwan
endef

define Package/luci-i18n-rtl9617c-multiwan-zh-cn
  SECTION:=luci
  CATEGORY:=LuCI
  TITLE:=luci-app-rtl9617c-multiwan - zh-cn translation
  HIDDEN:=1
  DEFAULT:=LUCI_LANG_zh_Hans||(ALL&&m)
  DEPENDS:=luci-app-rtl9617c-multiwan
  PKGARCH:=all
endef

define Package/luci-i18n-rtl9617c-multiwan-zh-cn/description
  Translation for luci-app-rtl9617c-multiwan - 简体中文 (Simplified Chinese)
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)/src
	$(CP) ./src/. $(PKG_BUILD_DIR)/src/
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_LDFLAGS) \
		-std=gnu11 -O2 -Wall -Wextra -Werror \
		-o $(PKG_BUILD_DIR)/rtl9617c-mwan-tcn \
		$(PKG_BUILD_DIR)/src/mwan-tcn.c -lm
endef

define Package/rtl9617c-mwan-tcn/install
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/rtl9617c-mwan-tcn $(1)/usr/sbin/rtl9617c-mwan-tcn
endef

define Package/luci-app-rtl9617c-multiwan/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d $(1)/etc/uci-defaults
	$(INSTALL_CONF) ./root/etc/config/rtl9617c_multiwan $(1)/etc/config/rtl9617c_multiwan
	$(INSTALL_BIN) ./root/etc/init.d/rtl9617c-multiwan $(1)/etc/init.d/rtl9617c-multiwan
	$(INSTALL_BIN) ./root/etc/uci-defaults/99-rtl9617c-multiwan $(1)/etc/uci-defaults/99-rtl9617c-multiwan

	$(INSTALL_DIR) $(1)/etc/hotplug.d/iface $(1)/etc/hotplug.d/firewall
	$(INSTALL_BIN) ./root/etc/hotplug.d/iface/80-rtl9617c-multiwan $(1)/etc/hotplug.d/iface/80-rtl9617c-multiwan
	$(INSTALL_BIN) ./root/etc/hotplug.d/firewall/80-rtl9617c-multiwan $(1)/etc/hotplug.d/firewall/80-rtl9617c-multiwan

	$(INSTALL_DIR) $(1)/usr/libexec $(1)/usr/share/ucode/rtl9617c
	$(INSTALL_BIN) ./root/usr/libexec/rtl9617c-multiwan-apply $(1)/usr/libexec/rtl9617c-multiwan-apply
	$(INSTALL_BIN) ./root/usr/libexec/rtl9617c-multiwan-trackd $(1)/usr/libexec/rtl9617c-multiwan-trackd
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_topo.uc $(1)/usr/share/ucode/rtl9617c/multiwan_topo.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_nft.uc $(1)/usr/share/ucode/rtl9617c/multiwan_nft.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_hw.uc $(1)/usr/share/ucode/rtl9617c/multiwan_hw.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_track.uc $(1)/usr/share/ucode/rtl9617c/multiwan_track.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_catalog.uc $(1)/usr/share/ucode/rtl9617c/multiwan_catalog.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_learn.uc $(1)/usr/share/ucode/rtl9617c/multiwan_learn.uc
	$(INSTALL_DATA) ./root/usr/share/ucode/rtl9617c/multiwan_autopilot.uc $(1)/usr/share/ucode/rtl9617c/multiwan_autopilot.uc

	$(INSTALL_DIR) $(1)/usr/share/rtl9617c-multiwan/isp
	$(INSTALL_DATA) ./root/usr/share/rtl9617c-multiwan/isp/*.cidr $(1)/usr/share/rtl9617c-multiwan/isp/

	$(INSTALL_DIR) $(1)/usr/share/rpcd/ucode $(1)/usr/share/rpcd/acl.d
	$(INSTALL_BIN) ./root/usr/share/rpcd/ucode/luci.rtl9617c-multiwan $(1)/usr/share/rpcd/ucode/luci.rtl9617c-multiwan
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-rtl9617c-multiwan.json $(1)/usr/share/rpcd/acl.d/luci-app-rtl9617c-multiwan.json

	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d $(1)/usr/share/ucitrack
	$(INSTALL_DATA) ./root/usr/share/luci/menu.d/luci-app-rtl9617c-multiwan.json $(1)/usr/share/luci/menu.d/luci-app-rtl9617c-multiwan.json
	$(INSTALL_DATA) ./root/usr/share/ucitrack/luci-app-rtl9617c-multiwan.json $(1)/usr/share/ucitrack/luci-app-rtl9617c-multiwan.json

	$(INSTALL_DIR) $(1)/www/luci-static/resources/rtl9617c-multiwan
	$(INSTALL_DATA) ./htdocs/luci-static/resources/rtl9617c-multiwan/common.css $(1)/www/luci-static/resources/rtl9617c-multiwan/common.css
	$(INSTALL_DATA) ./htdocs/luci-static/resources/rtl9617c-multiwan/common.js $(1)/www/luci-static/resources/rtl9617c-multiwan/common.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/rtl9617c-multiwan/charts.js $(1)/www/luci-static/resources/rtl9617c-multiwan/charts.js

	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/rtl9617c-multiwan
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/rtl9617c-multiwan/cockpit.js $(1)/www/luci-static/resources/view/rtl9617c-multiwan/cockpit.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/rtl9617c-multiwan/services.js $(1)/www/luci-static/resources/view/rtl9617c-multiwan/services.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/rtl9617c-multiwan/policy.js $(1)/www/luci-static/resources/view/rtl9617c-multiwan/policy.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/rtl9617c-multiwan/settings.js $(1)/www/luci-static/resources/view/rtl9617c-multiwan/settings.js
endef

define Package/luci-app-rtl9617c-multiwan/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	rm -f /etc/nftables.d/80-rtl9617c-multiwan.nft 2>/dev/null || true
	rm -rf /tmp/luci-modulecache /tmp/luci-indexcache.* 2>/dev/null || true
	/etc/init.d/rpcd reload 2>/dev/null || true
}
exit 0
endef

define Package/luci-app-rtl9617c-multiwan/prerm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ] && [ "$${PKG_UPGRADE}" != 1 ]; then
	[ -x /etc/init.d/rtl9617c-multiwan ] && /etc/init.d/rtl9617c-multiwan stop 2>/dev/null || true
	[ -x /usr/libexec/rtl9617c-multiwan-apply ] && /usr/libexec/rtl9617c-multiwan-apply cleanup >/dev/null 2>&1 || true
	rm -rf /tmp/luci-modulecache /tmp/luci-indexcache.* 2>/dev/null || true
	/etc/init.d/rpcd reload 2>/dev/null || true
fi
exit 0
endef

define Package/luci-i18n-rtl9617c-multiwan-zh-cn/install
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	echo "uci set luci.languages.zh_cn='简体中文 (Simplified Chinese)'; uci commit luci" \
		> $(1)/etc/uci-defaults/luci-i18n-rtl9617c-multiwan-zh-cn
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/i18n
	$(STAGING_DIR_HOSTPKG)/bin/po2lmo ./po/zh_Hans/rtl9617c-multiwan.po \
		$(1)/usr/lib/lua/luci/i18n/rtl9617c-multiwan.zh-cn.lmo
endef

$(eval $(call BuildPackage,rtl9617c-mwan-tcn))
$(eval $(call BuildPackage,luci-app-rtl9617c-multiwan))
$(eval $(call BuildPackage,luci-i18n-rtl9617c-multiwan-zh-cn))

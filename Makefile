include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-qosmate
PKG_VERSION:=1.10.0
PKG_RELEASE:=1

PKG_MAINTAINER:=Markus Hütter <mh@hudra.net>
PKG_LICENSE:=GPL-3.0-or-later
PKG_LICENSE_FILES:=LICENSE

include $(INCLUDE_DIR)/package.mk

# The pages rely on the service of the same release
define Package/luci-app-qosmate
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI interface for QoSmate
  PKGARCH:=all
  URL:=https://github.com/hudra0/luci-app-qosmate
  DEPENDS:=+qosmate +luci-base +luci-lib-jsonc +lua +jq
  EXTRA_DEPENDS:=qosmate (>=$(PKG_VERSION))
endef

define Package/luci-app-qosmate/description
  LuCI interface for QoSmate, a Quality of Service management tool for OpenWrt
endef

define Build/Prepare
endef

define Build/Compile
endef

# The views live in view/ in this repo and in view/qosmate/ on the router (see dir_fixups.txt).
# The two markers in settings.js tell the script updater to leave a packaged frontend alone.
define Package/luci-app-qosmate/install
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/qosmate
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/*.js $(1)/www/luci-static/resources/view/qosmate/
	$(SED) "s/^const UI_VERSION = .*/const UI_VERSION = '$(PKG_VERSION)-r$(PKG_RELEASE)';/; s/^const UI_UPD_CHANNEL = .*/const UI_UPD_CHANNEL = 'package';/" \
		$(1)/www/luci-static/resources/view/qosmate/settings.js
	$(INSTALL_DATA) ./root/usr/share/luci/menu.d/luci-app-qosmate.json $(1)/usr/share/luci/menu.d/
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-qosmate.json $(1)/usr/share/rpcd/acl.d/
	$(INSTALL_BIN) ./root/usr/libexec/rpcd/luci.qosmate ./root/usr/libexec/rpcd/luci.qosmate_stats $(1)/usr/libexec/rpcd/
endef

define Package/luci-app-qosmate/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/luci-app-qosmate/postrm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ] && [ -x /etc/init.d/rpcd ]; then
	rm -f /tmp/luci-indexcache.*
	/etc/init.d/rpcd reload
fi
endef

$(eval $(call BuildPackage,luci-app-qosmate))

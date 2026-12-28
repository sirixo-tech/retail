import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';
import 'package:uuid/uuid.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../data/user_api_client.dart';
import '../../state/app_state.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_glass.dart';
import '../address/address_book_screen.dart';
import '../auth/auth_screen.dart';
import '../orders/orders_hub_screen.dart';
import 'about_us_screen.dart';
import 'account_privacy_screen.dart';
import 'wishlist_screen.dart';

/// Opens the store Help & Support ticket bottom sheet from anywhere in the app
/// (Account Hub, Order Details, Live Tracking cancel-support CTA, etc.).
Future<void> showStoreSupportSheet(
  BuildContext context, {
  String? storeSlug,
  String? initialOrderNumber,
  String? initialSubject,
  String? initialMessage,
}) async {
  final state = AppStateScope.of(context);
  final slug = (storeSlug != null && storeSlug.trim().isNotEmpty)
      ? storeSlug.trim()
      : (state.cartStore?.slug ??
          state.activeStore?.slug ??
          (state.nearbyStores.isNotEmpty ? state.nearbyStores.first.slug : null));
  if (slug == null || slug.isEmpty) {
    UserToast.warning('Select a store first to contact store support.');
    return;
  }

  List<SupportCategory> categories = const [];
  List<SupportTicket> tickets = const [];
  try {
    final results = await Future.wait([
      state.api.fetchSupportCategories(slug),
      state.api.fetchSupportTickets(slug, phone: state.shopper?.phone),
    ]);
    categories = results[0] as List<SupportCategory>;
    tickets = results[1] as List<SupportTicket>;
  } catch (_) {}

  if (!context.mounted) return;

  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (_) => _StoreSupportSheet(
      state: state,
      slug: slug,
      categories: categories,
      tickets: tickets,
      initialOrderNumber: initialOrderNumber,
      initialSubject: initialSubject,
      initialMessage: initialMessage,
    ),
  );
}

/// Tab 4: Redesigned Taza Account Hub:
/// 1. Compact Shopper Identity Header + Deep-Cocoa Loyalty Rewards Card
/// 2. Single-Row 3 Quick Action Icon Cards (`Orders | Addresses | Wishlist`)
/// 3. Clean Grouped Settings:
///    - Inline expandable `Appearance` dropdown (`Light mode | Dark mode | System`)
///    - `Share the app` (native share via `share_plus` with graceful clipboard fallback)
///    - `About us` (Store/App info + Privacy Policy & Terms & Conditions)
///    - `Account privacy` (Privacy summary + Account Deletion flow)
///    - `Help & Support`, debug-gated `Server Settings`, and `Sign Out`
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  bool _appearanceExpanded = false;

  String _themeModeLabel(ThemeMode mode) => switch (mode) {
        ThemeMode.light => 'Light',
        ThemeMode.dark => 'Dark',
        ThemeMode.system => 'System',
      };

  Future<void> _shareApp() async {
    final state = AppStateScope.of(context);
    final store = state.activeStore;
    final storeName = store?.name ?? 'SelfX Shop';
    final origin = state.apiBaseUrl.replaceAll(RegExp(r'/api(/v1)?/?$'), '');
    final storeLink = store != null ? '$origin/${store.slug}' : origin;
    final message =
        'Shop fresh essentials from $storeName on SelfX Shop: $storeLink';

    try {
      await Share.share(message, subject: 'Shop at $storeName');
    } catch (_) {
      await Clipboard.setData(ClipboardData(text: message));
      UserToast.success('App link copied to share!');
    }
  }

  Future<void> _openEditProfile() async {
    final state = AppStateScope.of(context);
    final shopper = state.shopper;
    if (shopper == null) return;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _EditProfileSheet(state: state, shopper: shopper),
    );
  }

  Future<void> _openSupportSheet() => showStoreSupportSheet(context);

  Future<void> _openServerSettings() async {
    if (!AppState.allowServerSwitch) return;
    final state = AppStateScope.of(context);
    await showDialog<void>(
      context: context,
      builder: (_) => _ServerSettingsDialog(state: state),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final shopper = state.shopper;
    final rewards = state.rewards;
    final wishlistCount = state.wishlistedProducts.length;

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Text(
          'Account',
          style: TazaType.sectionTitle(size: 20, color: taza.ink),
        ),
      ),
      body: RefreshIndicator(
        color: taza.brand,
        onRefresh: () async {
          await Future.wait([
            state.refreshPlatformConfigs(),
            if (state.isSignedIn) state.refreshShopperMe(),
            if (state.isSignedIn) state.refreshRewards(),
            if (state.isSignedIn) state.refreshAddresses(),
          ]);
        },
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 150),
          children: [
          // 1. Compact Shopper Identity Header
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: taza.border),
            ),
            child: Row(
              children: [
                Container(
                  width: 50,
                  height: 50,
                  decoration: BoxDecoration(
                    color: taza.cocoa,
                    shape: BoxShape.circle,
                    border: Border.all(color: taza.brand, width: 1.6),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    (shopper?.name.trim().isNotEmpty == true
                            ? shopper!.name.trim()[0]
                            : 'G')
                        .toUpperCase(),
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: Colors.white,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        shopper?.name ?? 'Guest Shopper',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        shopper != null
                            ? [
                                if (shopper.phone != null) shopper.phone!,
                                if (shopper.email != null) shopper.email!,
                              ].join(' · ')
                            : 'Sign in to sync orders, rewards & addresses',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, color: taza.inkMuted),
                      ),
                    ],
                  ),
                ),
                if (state.isSignedIn)
                  IconButton.outlined(
                    key: const Key('profile_edit_btn'),
                    onPressed: _openEditProfile,
                    icon: const Icon(Icons.edit_outlined, size: 18),
                  )
                else
                  FilledButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => const AuthScreen(allowBack: true),
                      ),
                    ),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 38),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                    ),
                    child: const Text('Sign In'),
                  ),
              ],
            ),
          ),

          const SizedBox(height: 12),

          // 2. Warm Deep-Cocoa Loyalty Rewards Summary Strip
          Container(
            key: const Key('profile_rewards_card'),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(18),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  taza.cocoa,
                  Color.lerp(taza.cocoa, taza.brand, 0.45)!,
                ],
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.stars_rounded,
                      color: Color(0xFFFDE2B8),
                      size: 17,
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        'LOYALTY REWARDS',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 0.8,
                          color: const Color(0xFFFDE2B8),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Loyalty Points',
                      style: TextStyle(
                        fontSize: 11.5,
                        color: Colors.white.withValues(alpha: 0.78),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${rewards?.totalPoints ?? 0} pts',
                      style: TazaType.price(
                        size: 20,
                        color: Colors.white,
                      ),
                    ),
                  ],
                ),
                if (rewards != null && rewards.stores.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Divider(color: Colors.white.withValues(alpha: 0.18)),
                  ...rewards.stores.take(3).map(
                        (s) => Padding(
                          padding: const EdgeInsets.only(top: 5),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  s.storeName,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              Text(
                                '${s.points} pts',
                                style: TazaType.eta(
                                  size: 11.5,
                                  color: Colors.white.withValues(alpha: 0.85),
                                  weight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 14),

          // 3. Single-Row 3 Quick Action Icon Cards (`Orders | Addresses | Wishlist`)
          Row(
            key: const Key('profile_quick_actions_row'),
            children: [
              Expanded(
                child: _ProfileQuickActionCard(
                  key: const Key('profile_quick_orders'),
                  icon: Icons.receipt_long_rounded,
                  label: 'Orders',
                  badgeCount: state.orders.isNotEmpty ? state.orders.length : null,
                  onTap: () => Navigator.of(context).push(
                    TazaPageRoute<void>(
                      builder: (_) => const OrdersHubScreen(),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _ProfileQuickActionCard(
                  key: const Key('profile_quick_addresses'),
                  icon: Icons.location_on_rounded,
                  label: 'Addresses',
                  badgeCount:
                      state.addresses.isNotEmpty ? state.addresses.length : null,
                  onTap: () => Navigator.of(context).push(
                    TazaPageRoute<void>(
                      builder: (_) => const AddressBookScreen(),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _ProfileQuickActionCard(
                  key: const Key('profile_quick_wishlist'),
                  icon: Icons.favorite_rounded,
                  iconColor: taza.dealRed,
                  label: 'Wishlist',
                  badgeCount: wishlistCount > 0 ? wishlistCount : null,
                  onTap: () => Navigator.of(context).push(
                    TazaPageRoute<void>(
                      builder: (_) => const WishlistScreen(),
                    ),
                  ),
                ),
              ),
            ],
          ),

          const SizedBox(height: 16),

          // 4. Preferences & Information Menu Card
          Material(
            color: taza.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: BorderSide(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                // Appearance Expandable Inline Dropdown Tile (Light | Dark | System)
                InkWell(
                  key: const Key('profile_appearance_tile'),
                  onTap: () {
                    HapticFeedback.selectionClick();
                    setState(() => _appearanceExpanded = !_appearanceExpanded);
                  },
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 14,
                    ),
                    child: Row(
                      children: [
                        _ProfileIconBadge(
                          icon: state.themeMode == ThemeMode.dark
                              ? Icons.dark_mode_rounded
                              : (state.themeMode == ThemeMode.system
                                  ? Icons.brightness_auto_rounded
                                  : Icons.light_mode_rounded),
                          color: TazaColors.warmGold,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Appearance',
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 14.5,
                                  fontWeight: FontWeight.w700,
                                  color: taza.ink,
                                ),
                              ),
                              const SizedBox(height: 1),
                              Text(
                                'Theme & display mode',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Container(
                          key: const Key('profile_appearance_badge'),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: taza.peachSoft,
                            borderRadius: BorderRadius.circular(99),
                          ),
                          child: Text(
                            _themeModeLabel(state.themeMode),
                            style: TazaType.badge(
                              size: 11,
                              color: taza.isDark ? taza.brand : taza.cocoa,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        AnimatedRotation(
                          turns: _appearanceExpanded ? 0.5 : 0.0,
                          duration: const Duration(milliseconds: 200),
                          child: Icon(
                            Icons.keyboard_arrow_down_rounded,
                            color: taza.inkMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),

                AnimatedCrossFade(
                  firstChild: const SizedBox.shrink(),
                  secondChild: Container(
                    width: double.infinity,
                    color: taza.highlightTile.withValues(alpha: 0.65),
                    padding: const EdgeInsets.fromLTRB(14, 6, 14, 10),
                    child: Column(
                      children: [
                        _AppearanceRadioRow(
                          key: const Key('appearance_option_light'),
                          icon: Icons.light_mode_rounded,
                          label: 'Light mode',
                          selected: state.themeMode == ThemeMode.light,
                          onTap: () => state.setThemeMode(ThemeMode.light),
                        ),
                        const SizedBox(height: 4),
                        _AppearanceRadioRow(
                          key: const Key('appearance_option_dark'),
                          icon: Icons.dark_mode_rounded,
                          label: 'Dark mode',
                          selected: state.themeMode == ThemeMode.dark,
                          onTap: () => state.setThemeMode(ThemeMode.dark),
                        ),
                        const SizedBox(height: 4),
                        _AppearanceRadioRow(
                          key: const Key('appearance_option_system'),
                          icon: Icons.phone_android_rounded,
                          label: 'System',
                          selected: state.themeMode == ThemeMode.system,
                          onTap: () => state.setThemeMode(ThemeMode.system),
                        ),
                        const SizedBox(height: 8),
                        Divider(height: 1, color: taza.border),
                        const SizedBox(height: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 8,
                          ),
                          decoration: BoxDecoration(
                            color: taza.surface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: taza.border),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.blur_on_rounded,
                                size: 20,
                                color: state.isLiquidGlassEnabled
                                    ? taza.brand
                                    : taza.inkMuted,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Liquid Glass Effect',
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w700,
                                        color: taza.ink,
                                      ),
                                    ),
                                    const SizedBox(height: 1),
                                    Text(
                                      state.allowAppearanceUserOverride
                                          ? 'Frosted translucent bars & overlays'
                                          : 'Managed by platform',
                                      key: state.allowAppearanceUserOverride
                                          ? null
                                          : const Key(
                                              'profile_appearance_managed_hint',
                                            ),
                                      style: TextStyle(
                                        fontSize: 11.5,
                                        color: taza.inkMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (state.allowAppearanceUserOverride)
                                Switch.adaptive(
                                  key: const Key('profile_liquid_glass_toggle'),
                                  value: state.isLiquidGlassEnabled,
                                  activeThumbColor: taza.brand,
                                  onChanged: (enabled) {
                                    HapticFeedback.selectionClick();
                                    state.setLocalGlassOverride(enabled);
                                  },
                                )
                              else
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 9,
                                    vertical: 4,
                                  ),
                                  decoration: BoxDecoration(
                                    color: taza.highlightTile,
                                    borderRadius: BorderRadius.circular(99),
                                    border: Border.all(color: taza.border),
                                  ),
                                  child: Text(
                                    state.isLiquidGlassEnabled
                                        ? 'Glass'
                                        : 'Classic',
                                    style: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: taza.inkMuted,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  crossFadeState: _appearanceExpanded
                      ? CrossFadeState.showSecond
                      : CrossFadeState.showFirst,
                  duration: const Duration(milliseconds: 220),
                ),

                Divider(height: 1, color: taza.border),

                // Share the app
                ListTile(
                  key: const Key('profile_share_app_tile'),
                  leading: _ProfileIconBadge(
                    icon: Icons.share_rounded,
                    color: taza.brand,
                  ),
                  title: Text(
                    'Share the app',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'Invite friends & family to ${state.activeStore?.name ?? 'SelfX Shop'}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: _shareApp,
                ),

                Divider(height: 1, color: taza.border),

                // About us -> AboutUsScreen (Store info + Privacy Policy + Terms)
                ListTile(
                  key: const Key('profile_about_us_tile'),
                  leading: _ProfileIconBadge(
                    icon: Icons.info_outline_rounded,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                  title: Text(
                    'About us',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'Store info, Privacy Policy & Terms',
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: () => Navigator.of(context).push(
                    TazaPageRoute<void>(
                      builder: (_) => const AboutUsScreen(),
                    ),
                  ),
                ),

                Divider(height: 1, color: taza.border),

                // Account privacy -> AccountPrivacyScreen (Info cards + Deletion flow)
                ListTile(
                  key: const Key('profile_account_privacy_tile'),
                  leading: _ProfileIconBadge(
                    icon: Icons.shield_outlined,
                    color: taza.mintBorder,
                  ),
                  title: Text(
                    'Account privacy',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'Data protection & account deletion',
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: () => Navigator.of(context).push(
                    TazaPageRoute<void>(
                      builder: (_) => const AccountPrivacyScreen(),
                    ),
                  ),
                ),
              ],
            ),
          ),

          const SizedBox(height: 14),

          // 5. Support & Advanced Menu Card
          Material(
            color: taza.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: BorderSide(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                ListTile(
                  key: const Key('profile_support_tile'),
                  leading: _ProfileIconBadge(
                    icon: Icons.support_agent_rounded,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                  title: Text(
                    'Help & Support',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'Chat or raise a ticket with store support',
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: _openSupportSheet,
                ),
                if (AppState.allowServerSwitch) ...[
                  Divider(height: 1, color: taza.border),
                  ListTile(
                    key: const Key('profile_server_settings_tile'),
                    leading: _ProfileIconBadge(
                      icon: Icons.dns_outlined,
                      color: taza.inkMuted,
                    ),
                    title: Text(
                      'Server Settings',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: taza.ink,
                      ),
                    ),
                    subtitle: Text(
                      state.api.baseUrl,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: taza.inkMuted),
                    ),
                    trailing:
                        Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                    onTap: _openServerSettings,
                  ),
                ],
              ],
            ),
          ),

          if (state.isSignedIn) ...[
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: OutlinedButton.icon(
                key: const Key('profile_sign_out_btn'),
                onPressed: () async {
                  await state.signOut();
                  UserToast.info('Signed out');
                },
                icon: const Icon(Icons.logout_rounded, size: 18),
                label: const Text('Sign Out'),
              ),
            ),
          ],
        ],
      ),
      ),
    );
  }
}

class _ProfileQuickActionCard extends StatelessWidget {
  const _ProfileQuickActionCard({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.iconColor,
    this.badgeCount,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final Color? iconColor;
  final int? badgeCount;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return TazaPressableScale(
      child: Material(
        color: taza.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: taza.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 14),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Container(
                      width: 42,
                      height: 42,
                      decoration: BoxDecoration(
                        color: taza.peachSoft,
                        borderRadius: BorderRadius.circular(13),
                      ),
                      child: Icon(
                        icon,
                        size: 21,
                        color: iconColor ?? taza.brand,
                      ),
                    ),
                    if (badgeCount != null && badgeCount! > 0)
                      Positioned(
                        top: -5,
                        right: -7,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 1.5,
                          ),
                          decoration: BoxDecoration(
                            color: taza.brand,
                            borderRadius: BorderRadius.circular(99),
                            border: Border.all(color: taza.surface, width: 1.5),
                          ),
                          child: Text(
                            '$badgeCount',
                            style: TazaType.badge(
                              size: 9.5,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: taza.ink,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ProfileIconBadge extends StatelessWidget {
  const _ProfileIconBadge({
    required this.icon,
    required this.color,
  });

  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      width: 36,
      height: 36,
      decoration: BoxDecoration(
        color: taza.peachSoft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Icon(icon, size: 19, color: color),
    );
  }
}

class _AppearanceRadioRow extends StatelessWidget {
  const _AppearanceRadioRow({
    super.key,
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return InkWell(
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(
              icon,
              size: 18,
              color: selected ? taza.brand : taza.inkMuted,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  color: taza.ink,
                ),
              ),
            ),
            Container(
              width: 20,
              height: 20,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(
                  color: selected ? taza.brand : taza.inkMuted,
                  width: selected ? 2 : 1.5,
                ),
              ),
              alignment: Alignment.center,
              child: selected
                  ? Container(
                      width: 9,
                      height: 9,
                      decoration: BoxDecoration(
                        color: taza.brand,
                        shape: BoxShape.circle,
                      ),
                    )
                  : null,
            ),
          ],
        ),
      ),
    );
  }
}

class _EditProfileSheet extends StatefulWidget {
  const _EditProfileSheet({
    required this.state,
    required this.shopper,
  });

  final AppState state;
  final Shopper shopper;

  @override
  State<_EditProfileSheet> createState() => _EditProfileSheetState();
}

class _EditProfileSheetState extends State<_EditProfileSheet> {
  late final TextEditingController _nameCtrl;
  late final TextEditingController _emailCtrl;
  late final TextEditingController _phoneCtrl;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _nameCtrl = TextEditingController(text: widget.shopper.name);
    _emailCtrl = TextEditingController(text: widget.shopper.email ?? '');
    _phoneCtrl = TextEditingController(text: widget.shopper.phone ?? '');
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_nameCtrl.text.trim().isEmpty) {
      UserToast.warning('Name cannot be empty.');
      return;
    }
    setState(() => _saving = true);
    try {
      await widget.state.updateShopperProfile(
        name: _nameCtrl.text.trim(),
        email: _emailCtrl.text.trim(),
        phone: _phoneCtrl.text.trim(),
      );
      if (!mounted) return;
      Navigator.of(context).pop();
      UserToast.success('Profile updated');
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      padding: EdgeInsets.fromLTRB(
        20,
        14,
        20,
        MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: taza.border,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'Edit Profile',
            style: TazaType.sectionTitle(size: 18, color: taza.ink),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _nameCtrl,
            decoration: const InputDecoration(labelText: 'Full Name'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _emailCtrl,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Email Address'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _phoneCtrl,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(labelText: 'Phone Number'),
          ),
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            height: 50,
            child: FilledButton(
              onPressed: _saving ? null : _save,
              child: const Text('Save Changes'),
            ),
          ),
        ],
      ),
    );
  }
}

class _StoreSupportSheet extends StatefulWidget {
  const _StoreSupportSheet({
    required this.state,
    required this.slug,
    required this.categories,
    required this.tickets,
    this.initialOrderNumber,
    this.initialSubject,
    this.initialMessage,
  });

  final AppState state;
  final String slug;
  final List<SupportCategory> categories;
  final List<SupportTicket> tickets;
  final String? initialOrderNumber;
  final String? initialSubject;
  final String? initialMessage;

  @override
  State<_StoreSupportSheet> createState() => _StoreSupportSheetState();
}

class _StoreSupportSheetState extends State<_StoreSupportSheet> {
  static const Uuid _uuid = Uuid();
  late String _selectedCat;
  late final TextEditingController _nameCtrl;
  late final TextEditingController _phoneCtrl;
  late final TextEditingController _subjectCtrl;
  late final TextEditingController _msgCtrl;
  String? _idempotencyKey;
  bool _sending = false;

  bool get _needsContactName =>
      (widget.state.shopper?.name.trim().isEmpty ?? true);

  bool get _needsContactPhone =>
      (widget.state.shopper?.phone?.trim().isEmpty ?? true);

  @override
  void initState() {
    super.initState();
    _selectedCat =
        widget.categories.isNotEmpty ? widget.categories.first.id : 'other';
    _nameCtrl = TextEditingController(
      text: widget.state.shopper?.name ?? '',
    );
    _phoneCtrl = TextEditingController(
      text: widget.state.shopper?.phone ??
          widget.state.activeAddress?.phone ??
          '',
    );
    _subjectCtrl = TextEditingController(text: widget.initialSubject ?? '');
    _msgCtrl = TextEditingController(text: widget.initialMessage ?? '');
    _subjectCtrl.addListener(_resetIdempotencyKey);
    _msgCtrl.addListener(_resetIdempotencyKey);
  }

  void _resetIdempotencyKey() {
    _idempotencyKey = null;
  }

  @override
  void dispose() {
    _subjectCtrl.removeListener(_resetIdempotencyKey);
    _msgCtrl.removeListener(_resetIdempotencyKey);
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _subjectCtrl.dispose();
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final subject = _subjectCtrl.text.trim();
    final msg = _msgCtrl.text.trim();
    final name = _nameCtrl.text.trim();
    final phone = cleanPhoneDigits(_phoneCtrl.text);

    if (subject.isEmpty || msg.isEmpty) {
      UserToast.warning('Please enter subject and message.');
      return;
    }
    if (phone.isNotEmpty && phone.length < 10) {
      UserToast.warning('Enter a valid 10-digit phone number or leave it blank.');
      return;
    }

    _idempotencyKey ??= _uuid.v4();
    setState(() => _sending = true);
    try {
      final t = await widget.state.api.createSupportTicket(
        widget.slug,
        subject: subject,
        message: msg,
        category: _selectedCat,
        customerName: name.isNotEmpty ? name : (widget.state.shopper?.name ?? 'Shopper'),
        customerPhone: phone.isNotEmpty ? phone : widget.state.shopper?.phone,
        customerEmail: widget.state.shopper?.email,
        orderNumber: widget.initialOrderNumber,
        idempotencyKey: _idempotencyKey,
      );
      _idempotencyKey = null;
      if (!mounted) return;
      Navigator.of(context).pop();
      UserToast.success('Ticket ${t.ticketNumber} created');
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      key: const Key('store_support_sheet'),
      color: taza.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          14,
          20,
          MediaQuery.of(context).viewInsets.bottom + 24,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: taza.border,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Help & Support',
                style: TazaType.sectionTitle(size: 18, color: taza.ink),
              ),
              if (widget.initialOrderNumber != null &&
                  widget.initialOrderNumber!.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  'Regarding Order #${widget.initialOrderNumber}',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: taza.brand,
                  ),
                ),
              ],
              const SizedBox(height: 10),
              if (widget.categories.isNotEmpty) ...[
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: widget.categories.map((c) {
                    final sel = _selectedCat == c.id;
                    return ChoiceChip(
                      label: Text(
                        c.name,
                        style: const TextStyle(fontSize: 12),
                      ),
                      selected: sel,
                      selectedColor: taza.peachSoft,
                      side: BorderSide(
                        color: sel ? taza.brand : taza.border,
                      ),
                      onSelected: (_) => setState(() {
                        _selectedCat = c.id;
                        _idempotencyKey = null;
                      }),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 12),
              ],
              if (_needsContactName) ...[
                TextField(
                  controller: _nameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Your Name',
                    hintText: 'Full name',
                  ),
                ),
                const SizedBox(height: 10),
              ],
              if (_needsContactPhone) ...[
                TextField(
                  key: const Key('support_phone_field'),
                  controller: _phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Callback Phone (optional)',
                    hintText: '10-digit mobile number',
                  ),
                ),
                const SizedBox(height: 10),
              ],
              TextField(
                key: const Key('support_subject_field'),
                controller: _subjectCtrl,
                decoration: const InputDecoration(
                  labelText: 'Subject',
                  hintText: 'Need help with my order',
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                key: const Key('support_message_field'),
                controller: _msgCtrl,
                maxLines: 3,
                decoration: const InputDecoration(
                  labelText: 'Message',
                  hintText: 'Describe your question or issue...',
                ),
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: FilledButton(
                  key: const Key('support_submit_btn'),
                  onPressed: _sending ? null : _submit,
                  child: const Text('Submit Support Ticket'),
                ),
              ),
              if (widget.tickets.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text(
                  'Your Support Tickets (${widget.tickets.length})',
                  style: Theme.of(context).textTheme.titleSmall,
                ),
                const SizedBox(height: 6),
                ...widget.tickets.map(
                  (t) => ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      t.subject,
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: taza.ink,
                      ),
                    ),
                    subtitle: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${t.ticketNumber} · ${t.status}'),
                        if (t.lastMessage != null &&
                            t.lastMessage!.trim().isNotEmpty)
                          Text(
                            t.lastMessage!.trim(),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11.5,
                              color: taza.inkMuted,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ServerSettingsDialog extends StatefulWidget {
  const _ServerSettingsDialog({required this.state});

  final AppState state;

  @override
  State<_ServerSettingsDialog> createState() => _ServerSettingsDialogState();
}

class _ServerSettingsDialogState extends State<_ServerSettingsDialog> {
  late final TextEditingController _urlCtrl;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _urlCtrl = TextEditingController(text: widget.state.api.baseUrl);
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    super.dispose();
  }

  Future<void> _applyUrl(String rawUrl, {bool isReset = false}) async {
    final err = AppState.validateServerBaseUrl(rawUrl);
    if (err != null) {
      UserToast.warning(err);
      return;
    }
    setState(() => _saving = true);
    try {
      await widget.state.setServerBaseUrl(rawUrl.trim());
      if (!mounted) return;
      Navigator.of(context).pop();
      if (isReset) {
        UserToast.info('Reset server URL to ${DioUserApiClient.defaultBaseUrl}');
      } else {
        UserToast.success('Updated API server URL');
      }
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Dialog(
      backgroundColor: Colors.transparent,
      elevation: 0,
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 400),
        child: TazaGlassSurface(
          borderRadius: BorderRadius.circular(24),
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Server Settings',
                style: TazaType.sectionTitle(size: 18, color: taza.ink),
              ),
              const SizedBox(height: 8),
              Text(
                'Configure the SelfX backend API base URL for local or staging testing. Switching hosts signs out the active session.',
                style: TextStyle(
                  fontSize: 13,
                  height: 1.4,
                  color: taza.inkMuted,
                ),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: _urlCtrl,
                enabled: !_saving,
                decoration: const InputDecoration(
                  labelText: 'API Base URL',
                  hintText: DioUserApiClient.defaultBaseUrl,
                ),
              ),
              const SizedBox(height: 18),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _saving
                          ? null
                          : () => _applyUrl(
                                DioUserApiClient.defaultBaseUrl,
                                isReset: true,
                              ),
                      child: const Text('Reset Default'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton(
                      onPressed: _saving ? null : () => _applyUrl(_urlCtrl.text),
                      child: const Text('Save'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/taza_animations.dart';

/// Dedicated `About us` screen showing live backend store identity & contact
/// info, runtime app version from `PackageInfo`, and clickable `Privacy Policy`
/// & `Terms & Conditions` legal documents.
class AboutUsScreen extends StatefulWidget {
  const AboutUsScreen({super.key});

  static void openPrivacyPolicy(BuildContext context) {
    final state = AppStateScope.maybeOf(context);
    final storeName = state?.activeStore?.name ?? 'SelfX Shop';
    final supportEmail = state?.activeStoreDetail?.supportEmail;
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => _LegalDocumentScreen(
          screenKey: const Key('privacy_policy_screen'),
          title: 'Privacy Policy',
          subtitle: 'Effective for $storeName on SelfX Shop',
          sections: [
            _LegalSection(
              heading: '1. Information We Collect',
              body:
                  'When you place orders or manage your account at $storeName, we store your name, mobile number, email address, saved delivery addresses, and order history solely to fulfill deliveries, issue GST invoices, and offer customer support.',
            ),
            const _LegalSection(
              heading: '2. Location & Delivery Routing',
              body:
                  'Delivery coordinates and addresses you select are used to match your order to the nearest serviceable branch and calculate accurate delivery estimates and fees.',
            ),
            const _LegalSection(
              heading: '3. Payments & Security',
              body:
                  'All sessions use encrypted HTTPS transport and secure token storage. Online payment credentials are handled directly by certified payment gateways and are never stored on your device.',
            ),
            _LegalSection(
              heading: '4. Your Controls & Deletion Rights',
              body:
                  'You may update your contact details, manage saved addresses, or request permanent account deletion anytime from Account > Account Privacy.${supportEmail != null ? ' For privacy inquiries, contact $supportEmail.' : ''}',
            ),
          ],
        ),
      ),
    );
  }

  static void openTerms(BuildContext context) {
    final state = AppStateScope.maybeOf(context);
    final storeName = state?.activeStore?.name ?? 'SelfX Shop';
    final detail = state?.activeStoreDetail;
    final returnDays = detail?.returnPolicy.windowDays ?? 7;
    final returnsEnabled = detail?.returnPolicy.enabled ?? true;
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => _LegalDocumentScreen(
          screenKey: const Key('terms_conditions_screen'),
          title: 'Terms & Conditions',
          subtitle: 'Service terms for $storeName',
          sections: [
            _LegalSection(
              heading: '1. Orders & Live Pricing',
              body:
                  'Product prices, MRP savings, applicable taxes, and delivery fees displayed at checkout are calculated live from $storeName inventory. Final totals are confirmed prior to order placement.',
            ),
            const _LegalSection(
              heading: '2. Doorstep Delivery',
              body:
                  'Delivery timelines depend on store operating hours, item readiness, and serviceable distance. All orders placed in SelfX Shop are fulfilled via doorstep delivery.',
            ),
            _LegalSection(
              heading: '3. Returns & Refunds',
              body: returnsEnabled
                  ? 'Eligible items may be requested for return within $returnDays days of delivery directly from Your Orders, subject to store verification and product condition.'
                  : 'Returns and replacements are governed by the active store policy. Please reach out via Help & Support for assistance with any order issue.',
            ),
            const _LegalSection(
              heading: '4. Wallets, Coupons & Loyalty',
              body:
                  'Store wallet credits, promotional coupons, and loyalty points apply only to qualifying orders at participating stores and cannot be exchanged for cash.',
            ),
          ],
        ),
      ),
    );
  }

  @override
  State<AboutUsScreen> createState() => _AboutUsScreenState();
}

class _AboutUsScreenState extends State<AboutUsScreen> {
  String _versionLabel = 'v1.0.0';

  @override
  void initState() {
    super.initState();
    _loadPackageVersion();
  }

  Future<void> _loadPackageVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      final ver = info.version.trim();
      final build = info.buildNumber.trim();
      if (!mounted || ver.isEmpty) return;
      final label = build.isNotEmpty && build != '1' ? 'v$ver ($build)' : 'v$ver';
      if (label != _versionLabel) {
        setState(() => _versionLabel = label);
      }
    } catch (_) {
      // Keep default version label in widget test / unsupported environments
    }
  }

  Future<void> _launchContact(String scheme, String value) async {
    final uri = Uri(scheme: scheme, path: value.trim());
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    } else {
      await Clipboard.setData(ClipboardData(text: value.trim()));
      UserToast.info('Copied $value');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final store = state.activeStore;
    final detail = state.activeStoreDetail;
    final storeName = store?.name ?? 'SelfX Shop';
    final addressParts = <String>[
      if (store?.addressLine != null && store!.addressLine!.trim().isNotEmpty)
        store.addressLine!.trim(),
      if (store?.city != null && store!.city!.trim().isNotEmpty)
        store.city!.trim(),
      if (store?.pincode != null && store!.pincode!.trim().isNotEmpty)
        store.pincode!.trim(),
    ];
    final supportEmail = detail?.supportEmail;
    final supportPhone = detail?.supportPhone;

    return Scaffold(
      key: const Key('about_us_screen'),
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Text(
          'About Us',
          style: TazaType.sectionTitle(size: 19, color: taza.ink),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 36),
        children: [
          // App & Active Store Identity Card
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: taza.surface,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: taza.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        color: taza.peachSoft,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                          color: taza.brand.withValues(alpha: 0.25),
                        ),
                      ),
                      child: Icon(
                        Icons.storefront_rounded,
                        color: taza.brand,
                        size: 26,
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            storeName,
                            style: TazaType.sectionTitle(
                              size: 18,
                              color: taza.ink,
                            ),
                          ),
                          const SizedBox(height: 3),
                          Text(
                            'Powered by SelfX Shop',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 12.5,
                              color: taza.inkMuted,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: taza.highlightTile,
                        borderRadius: BorderRadius.circular(99),
                        border: Border.all(color: taza.border),
                      ),
                      child: Text(
                        _versionLabel,
                        style: TazaType.badge(
                          size: 11,
                          color: taza.inkMuted,
                          weight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
                if (addressParts.isNotEmpty ||
                    supportEmail != null ||
                    supportPhone != null) ...[
                  const SizedBox(height: 16),
                  Divider(height: 1, color: taza.border),
                  const SizedBox(height: 12),
                ],
                if (addressParts.isNotEmpty)
                  _InfoRow(
                    icon: Icons.location_on_outlined,
                    label: 'Store Location',
                    value: addressParts.join(', '),
                  ),
                if (supportPhone != null && supportPhone.isNotEmpty) ...[
                  if (addressParts.isNotEmpty) const SizedBox(height: 10),
                  _InfoRow(
                    icon: Icons.call_outlined,
                    label: 'Support Phone',
                    value: supportPhone,
                    onTap: () => _launchContact('tel', supportPhone),
                  ),
                ],
                if (supportEmail != null && supportEmail.isNotEmpty) ...[
                  if (addressParts.isNotEmpty || supportPhone != null)
                    const SizedBox(height: 10),
                  _InfoRow(
                    icon: Icons.mail_outline_rounded,
                    label: 'Support Email',
                    value: supportEmail,
                    onTap: () => _launchContact('mailto', supportEmail),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 18),

          Padding(
            padding: const EdgeInsets.only(left: 4, bottom: 8),
            child: Text(
              'LEGAL & POLICIES',
              style: TazaType.badge(
                size: 11,
                color: taza.inkMuted,
                weight: FontWeight.w800,
              ).copyWith(letterSpacing: 0.7),
            ),
          ),

          Material(
            color: taza.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
              side: BorderSide(color: taza.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                ListTile(
                  key: const Key('about_privacy_policy_tile'),
                  leading: _CircleTileIcon(
                    icon: Icons.privacy_tip_outlined,
                    color: taza.brand,
                  ),
                  title: Text(
                    'Privacy Policy',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'How we collect, protect, and use your information',
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: () => AboutUsScreen.openPrivacyPolicy(context),
                ),
                Divider(height: 1, color: taza.border),
                ListTile(
                  key: const Key('about_terms_tile'),
                  leading: _CircleTileIcon(
                    icon: Icons.description_outlined,
                    color: taza.isDark ? taza.brand : taza.cocoa,
                  ),
                  title: Text(
                    'Terms & Conditions',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  subtitle: Text(
                    'Ordering, pricing, returns & fulfillment terms',
                    style: TextStyle(fontSize: 12, color: taza.inkMuted),
                  ),
                  trailing:
                      Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                  onTap: () => AboutUsScreen.openTerms(context),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.icon,
    required this.label,
    required this.value,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final content = Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: taza.brand),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: taza.inkMuted,
                ),
              ),
              const SizedBox(height: 1),
              Text(
                value,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                  color: onTap != null ? taza.brand : taza.ink,
                ),
              ),
            ],
          ),
        ),
      ],
    );

    if (onTap == null) return content;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: content,
    );
  }
}

class _CircleTileIcon extends StatelessWidget {
  const _CircleTileIcon({required this.icon, required this.color});

  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      width: 38,
      height: 38,
      decoration: BoxDecoration(
        color: taza.peachSoft,
        borderRadius: BorderRadius.circular(11),
      ),
      child: Icon(icon, size: 20, color: color),
    );
  }
}

class _LegalSection {
  const _LegalSection({required this.heading, required this.body});

  final String heading;
  final String body;
}

class _LegalDocumentScreen extends StatelessWidget {
  const _LegalDocumentScreen({
    required this.screenKey,
    required this.title,
    required this.subtitle,
    required this.sections,
  });

  final Key screenKey;
  final String title;
  final String subtitle;
  final List<_LegalSection> sections;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Scaffold(
      key: screenKey,
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
          onPressed: () => Navigator.of(context).pop(),
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: Text(
          title,
          style: TazaType.sectionTitle(size: 18, color: taza.ink),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 40),
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: taza.peachSoft,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: taza.brand.withValues(alpha: 0.2)),
            ),
            child: Text(
              subtitle,
              style: TextStyle(
                fontFamily: AppTheme.fontFamily,
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: taza.isDark ? taza.brand : taza.cocoa,
              ),
            ),
          ),
          const SizedBox(height: 14),
          for (final sec in sections) ...[
            Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: taza.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    sec.heading,
                    style: TazaType.sectionTitle(size: 15, color: taza.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    sec.body,
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13.5,
                      height: 1.5,
                      color: taza.inkMuted,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

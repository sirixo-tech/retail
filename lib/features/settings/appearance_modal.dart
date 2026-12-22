import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';

/// Clean Appearance Popup modeled on Reference Images 7 & 8 in Console Purple:
///  - Theme Mode: Light / Dark / System (applied live & persisted in SharedPreferences)
///  - Categories Layout (Image 7):
///      • Left — Vertical rail beside the product cards
///      • Top — Horizontal chips above the product cards
///  - Product Card Style (Image 8):
///      • Images — Product photos on cards; items without photo use color tiles
///      • Color cards · no images — Names, SKU & prices only — fastest grid
///      • Compact color cards — Dense color tiles without initials badge — more items on screen
///      • Category images · color cards — Category rail keeps photos; product cards use color tiles
class PosAppearanceModal extends StatefulWidget {
  final PosAppearanceConfig initialConfig;
  final ValueChanged<PosAppearanceConfig> onChanged;

  const PosAppearanceModal({
    super.key,
    required this.initialConfig,
    required this.onChanged,
  });

  @override
  State<PosAppearanceModal> createState() => _PosAppearanceModalState();
}

class _PosAppearanceModalState extends State<PosAppearanceModal> {
  late PosAppearanceConfig _cfg;

  @override
  void initState() {
    super.initState();
    _cfg = widget.initialConfig;
  }

  void _update(PosAppearanceConfig next) {
    setState(() => _cfg = next);
    widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);

    return PosGradientModal(
      eyebrow: 'WORKSPACE DISPLAY',
      title: 'Appearance',
      subtitle: 'Customize theme, category layout & product cards',
      icon: Icons.palette_outlined,
      maxWidth: 560,
      maxHeight: 720,
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 1. Theme Mode
            _sectionLabel('THEME MODE'),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(4),
              decoration: BoxDecoration(
                color: PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(13),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Row(
                children: [
                  _themeSegment(
                    PosThemePreference.light,
                    Icons.light_mode_outlined,
                    'Light',
                  ),
                  _themeSegment(
                    PosThemePreference.dark,
                    Icons.dark_mode_outlined,
                    'Dark',
                  ),
                  _themeSegment(
                    PosThemePreference.system,
                    Icons.brightness_auto_outlined,
                    'System',
                  ),
                ],
              ),
            ),

            const SizedBox(height: 18),

            // 2. Categories Layout (Reference Image 7)
            _sectionLabel('CATEGORIES LAYOUT'),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: _categoryLayoutCard(
                    layout: PosCategoryLayout.left,
                    title: 'Left',
                    subtitle: 'Vertical rail beside the product cards',
                    dark: dark,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: _categoryLayoutCard(
                    layout: PosCategoryLayout.top,
                    title: 'Top',
                    subtitle: 'Horizontal chips above the product cards',
                    dark: dark,
                  ),
                ),
              ],
            ),

            const SizedBox(height: 18),

            // 3. Product Card Style (Reference Image 8)
            _sectionLabel('PRODUCT CARD STYLE'),
            const SizedBox(height: 8),
            _cardStyleOption(
              style: PosProductCardStyle.images,
              icon: Icons.image_outlined,
              title: 'Images',
              subtitle: 'Product photos on cards; items without photo use color tiles',
            ),
            const SizedBox(height: 8),
            _cardStyleOption(
              style: PosProductCardStyle.colorCards,
              icon: Icons.grid_view_rounded,
              title: 'Color cards · no images',
              subtitle: 'Names, SKU & prices only — fastest grid',
            ),
            const SizedBox(height: 8),
            _cardStyleOption(
              style: PosProductCardStyle.compactColorCards,
              icon: Icons.view_compact_rounded,
              title: 'Compact color cards',
              subtitle: 'Dense color tiles without initials badge — more items on screen',
            ),
            const SizedBox(height: 8),
            _cardStyleOption(
              style: PosProductCardStyle.categoryImagesColorCards,
              icon: Icons.dashboard_customize_outlined,
              title: 'Category images · color cards',
              subtitle: 'Category rail keeps photos; product cards use color tiles',
            ),
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          ElevatedButton(
            onPressed: () => Navigator.of(context).pop(),
            style: ElevatedButton.styleFrom(
              backgroundColor: PosTheme.accentViolet,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 11),
            ),
            child: const Text('Done', style: TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Widget _sectionLabel(String label) {
    return Text(
      label,
      style: TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w800,
        letterSpacing: 0.8,
        color: PosTheme.mutedInkOf(context),
      ),
    );
  }

  Widget _themeSegment(PosThemePreference pref, IconData icon, String label) {
    final active = _cfg.themePreference == pref;
    return Expanded(
      child: InkWell(
        key: ValueKey('appearance-theme-${pref.name}'),
        onTap: () => _update(_cfg.copyWith(themePreference: pref)),
        borderRadius: BorderRadius.circular(10),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          padding: const EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            color: active ? PosTheme.accentViolet : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                icon,
                size: 15,
                color: active ? Colors.white : PosTheme.mutedInkOf(context),
              ),
              const SizedBox(width: 6),
              Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: active ? Colors.white : PosTheme.inkOf(context),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _categoryLayoutCard({
    required PosCategoryLayout layout,
    required String title,
    required String subtitle,
    required bool dark,
  }) {
    final selected = _cfg.categoryLayout == layout;
    final isLeft = layout == PosCategoryLayout.left;

    return InkWell(
      key: ValueKey('appearance-cat-layout-${layout.name}'),
      onTap: () => _update(_cfg.copyWith(categoryLayout: layout)),
      borderRadius: BorderRadius.circular(15),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          color: selected
              ? (dark
                  ? PosTheme.accentViolet.withValues(alpha: 0.18)
                  : PosTheme.accentFaint)
              : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(15),
          border: Border.all(
            color: selected ? PosTheme.accentViolet : PosTheme.borderOf(context),
            width: selected ? 1.8 : 1.1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                // Mini wireframe preview matching Image 7
                Container(
                  width: 44,
                  height: 30,
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: PosTheme.surfaceOf(context),
                    borderRadius: BorderRadius.circular(7),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: isLeft
                      ? Row(
                          children: [
                            Container(
                              width: 9,
                              decoration: BoxDecoration(
                                color: PosTheme.accentViolet,
                                borderRadius: BorderRadius.circular(3),
                              ),
                            ),
                            const SizedBox(width: 3),
                            Expanded(
                              child: Container(
                                decoration: BoxDecoration(
                                  color: PosTheme.mutedSurfaceOf(context),
                                  borderRadius: BorderRadius.circular(3),
                                ),
                              ),
                            ),
                          ],
                        )
                      : Column(
                          children: [
                            Container(
                              height: 6,
                              decoration: BoxDecoration(
                                color: PosTheme.accentViolet,
                                borderRadius: BorderRadius.circular(3),
                              ),
                            ),
                            const SizedBox(height: 3),
                            Expanded(
                              child: Container(
                                decoration: BoxDecoration(
                                  color: PosTheme.mutedSurfaceOf(context),
                                  borderRadius: BorderRadius.circular(3),
                                ),
                              ),
                            ),
                          ],
                        ),
                ),
                const Spacer(),
                if (selected)
                  Container(
                    width: 22,
                    height: 22,
                    decoration: const BoxDecoration(
                      shape: BoxShape.circle,
                      color: PosTheme.accentViolet,
                    ),
                    child: const Icon(Icons.check_rounded, size: 14, color: Colors.white),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              title,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w800,
                color: PosTheme.inkOf(context),
              ),
            ),
            const SizedBox(height: 2),
            Text(
              subtitle,
              style: TextStyle(
                fontSize: 11.2,
                color: PosTheme.mutedInkOf(context),
                height: 1.25,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _cardStyleOption({
    required PosProductCardStyle style,
    required IconData icon,
    required String title,
    required String subtitle,
  }) {
    final selected = _cfg.productCardStyle == style;
    final dark = PosTheme.isDark(context);

    return InkWell(
      key: ValueKey('appearance-card-style-${style.name}'),
      onTap: () => _update(_cfg.copyWith(productCardStyle: style)),
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
        decoration: BoxDecoration(
          color: selected
              ? (dark
                  ? PosTheme.accentViolet.withValues(alpha: 0.18)
                  : PosTheme.accentFaint)
              : PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? PosTheme.accentViolet : PosTheme.borderOf(context),
            width: selected ? 1.7 : 1,
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                color: selected
                    ? PosTheme.accentViolet
                    : PosTheme.mutedSurfaceOf(context),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(
                icon,
                size: 18,
                color: selected ? Colors.white : PosTheme.accentViolet,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  const SizedBox(height: 1.5),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: 11.3,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Container(
              width: 22,
              height: 22,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: selected ? PosTheme.accentViolet : Colors.transparent,
                border: Border.all(
                  color: selected ? PosTheme.accentViolet : PosTheme.borderOf(context),
                  width: 1.6,
                ),
              ),
              child: selected
                  ? const Icon(Icons.check_rounded, size: 14, color: Colors.white)
                  : null,
            ),
          ],
        ),
      ),
    );
  }
}

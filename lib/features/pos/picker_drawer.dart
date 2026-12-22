import 'package:flutter/material.dart';
import '../../core/theme.dart';

class PickerDrawerItem {
  final String id;
  final String name;
  final int? count;

  const PickerDrawerItem({
    required this.id,
    required this.name,
    this.count,
  });
}

/// Left Slide-Over Category / Brand Drawer matching Reference Image 5 pixel-for-pixel:
///  - Vibrant purple-violet gradient header with icon tile, title, item count, and circular X
///  - Rounded purple-bordered search input
///  - Highlighted "All Categories" / "All Brands" pill with check icon
///  - Colorful rounded letter-badge rows (Emerald, Amber, Sky, Rose...)
Future<String?> showPosLeftPickerDrawer({
  required BuildContext context,
  required String title,
  required String allLabel,
  required String searchPlaceholder,
  required IconData headerIcon,
  required List<PickerDrawerItem> items,
  required String? selectedId,
}) {
  return showGeneralDialog<String?>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close $title',
    barrierColor: Colors.black.withValues(alpha: 0.42),
    transitionDuration: const Duration(milliseconds: 220),
    pageBuilder: (ctx, anim1, anim2) => Align(
      alignment: Alignment.centerLeft,
      child: _PosLeftPickerDrawerContent(
        title: title,
        allLabel: allLabel,
        searchPlaceholder: searchPlaceholder,
        headerIcon: headerIcon,
        items: items,
        selectedId: selectedId,
      ),
    ),
    transitionBuilder: (ctx, anim, secondary, child) {
      final offset = Tween<Offset>(
        begin: const Offset(-1, 0),
        end: Offset.zero,
      ).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic));
      return SlideTransition(position: offset, child: child);
    },
  );
}

const String kPosPickerAllSentinel = '__ALL__';

class _PosLeftPickerDrawerContent extends StatefulWidget {
  final String title;
  final String allLabel;
  final String searchPlaceholder;
  final IconData headerIcon;
  final List<PickerDrawerItem> items;
  final String? selectedId;

  const _PosLeftPickerDrawerContent({
    required this.title,
    required this.allLabel,
    required this.searchPlaceholder,
    required this.headerIcon,
    required this.items,
    required this.selectedId,
  });

  @override
  State<_PosLeftPickerDrawerContent> createState() => _PosLeftPickerDrawerContentState();
}

class _PosLeftPickerDrawerContentState extends State<_PosLeftPickerDrawerContent> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final q = _query.trim().toLowerCase();
    final filtered = q.isEmpty
        ? widget.items
        : widget.items.where((i) => i.name.toLowerCase().contains(q)).toList();

    return Material(
      color: dark ? PosTheme.surfaceDark : Colors.white,
      elevation: 24,
      child: SizedBox(
        width: 320,
        height: double.infinity,
        child: Column(
          children: [
            // Exact Image 5 Purple-Violet Gradient Header
            Container(
              padding: const EdgeInsets.fromLTRB(18, 20, 14, 18),
              decoration: const BoxDecoration(gradient: PosTheme.drawerHeaderGradient),
              child: SafeArea(
                bottom: false,
                child: Row(
                  children: [
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.18),
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: Icon(widget.headerIcon, color: Colors.white, size: 20),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.title,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.3,
                            ),
                          ),
                          Text(
                            '${widget.items.length} ${widget.items.length == 1 ? widget.title.toLowerCase() : '${widget.title.toLowerCase().replaceAll(RegExp(r'y$'), 'ie')}s'}',
                            style: TextStyle(
                              color: Colors.white.withValues(alpha: 0.85),
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),
                    InkWell(
                      onTap: () => Navigator.of(context).pop(null),
                      borderRadius: BorderRadius.circular(999),
                      child: Container(
                        width: 34,
                        height: 34,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: Colors.white.withValues(alpha: 0.18),
                        ),
                        child: const Icon(Icons.close_rounded, color: Colors.white, size: 18),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // Rounded Purple-Bordered Search Input (Exact Image 5)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
              child: TextField(
                autofocus: false,
                onChanged: (v) => setState(() => _query = v),
                decoration: InputDecoration(
                  hintText: widget.searchPlaceholder,
                  filled: true,
                  fillColor: dark ? PosTheme.surfaceMutedDark : Colors.white,
                  prefixIcon: Icon(Icons.search_rounded, size: 18, color: PosTheme.mutedInkOf(context)),
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(14),
                    borderSide: const BorderSide(color: PosTheme.accentViolet, width: 1.5),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(14),
                    borderSide: const BorderSide(color: PosTheme.heroPurple, width: 1.8),
                  ),
                ),
              ),
            ),

            // Active "All Categories / All Brands" Row
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 10),
              child: InkWell(
                onTap: () => Navigator.of(context).pop(kPosPickerAllSentinel),
                borderRadius: BorderRadius.circular(14),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                  decoration: BoxDecoration(
                    color: widget.selectedId == null
                        ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.18) : PosTheme.accentFaint)
                        : Colors.transparent,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: widget.selectedId == null
                          ? PosTheme.accentSoft
                          : PosTheme.borderOf(context),
                    ),
                  ),
                  child: Row(
                    children: [
                      Container(
                        width: 30,
                        height: 30,
                        decoration: BoxDecoration(
                          color: dark ? PosTheme.surfaceMutedDark : Colors.white,
                          borderRadius: BorderRadius.circular(9),
                          border: Border.all(color: PosTheme.accentSoft),
                        ),
                        child: const Icon(Icons.grid_view_rounded, size: 15, color: PosTheme.accentViolet),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          widget.allLabel,
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            color: widget.selectedId == null
                                ? PosTheme.accentViolet
                                : PosTheme.inkOf(context),
                          ),
                        ),
                      ),
                      if (widget.selectedId == null)
                        const Icon(Icons.check_circle_outline_rounded, size: 18, color: PosTheme.accentViolet),
                    ],
                  ),
                ),
              ),
            ),

            // Colorful Letter-Badge List (Exact Image 5)
            Expanded(
              child: filtered.isEmpty
                  ? Center(
                      child: Text(
                        'No matching ${widget.title.toLowerCase()}',
                        style: TextStyle(color: PosTheme.mutedInkOf(context), fontSize: 13),
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(14, 2, 14, 20),
                      itemCount: filtered.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 6),
                      itemBuilder: (ctx, i) {
                        final item = filtered[i];
                        final selected = widget.selectedId == item.id;
                        final letter = item.name.trim().isNotEmpty
                            ? item.name.trim()[0].toUpperCase()
                            : '?';
                        final badgeColor = PosTheme.categoryAvatarColors[i % PosTheme.categoryAvatarColors.length];

                        return InkWell(
                          onTap: () => Navigator.of(context).pop(item.id),
                          borderRadius: BorderRadius.circular(14),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                            decoration: BoxDecoration(
                              color: selected
                                  ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.16) : PosTheme.accentFaint)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(14),
                              border: selected
                                  ? Border.all(color: PosTheme.accentSoft)
                                  : null,
                            ),
                            child: Row(
                              children: [
                                Container(
                                  width: 34,
                                  height: 34,
                                  decoration: BoxDecoration(
                                    color: badgeColor,
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: Center(
                                    child: Text(
                                      letter,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w800,
                                        fontSize: 14,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Text(
                                    item.name,
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                                      color: selected
                                          ? PosTheme.accentViolet
                                          : PosTheme.inkOf(ctx),
                                    ),
                                  ),
                                ),
                                if (item.count != null)
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: PosTheme.mutedSurfaceOf(ctx),
                                      borderRadius: BorderRadius.circular(999),
                                    ),
                                    child: Text(
                                      '${item.count}',
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w600,
                                        color: PosTheme.mutedInkOf(ctx),
                                      ),
                                    ),
                                  ),
                                if (selected) ...[
                                  const SizedBox(width: 6),
                                  const Icon(Icons.check_circle_rounded, size: 17, color: PosTheme.accentViolet),
                                ],
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

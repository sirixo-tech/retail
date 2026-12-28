import 'package:flutter/material.dart';
import '../core/models.dart';
import '../core/pos_modal.dart';
import '../core/pos_toast.dart';
import '../core/theme.dart';

/// Reusable 1-Tap Shop Open / Closed status switch pill for POS Counter & Store Display headers.
///
/// - Displays green dot + `Shop Open` when accepting online & kiosk orders,
///   red dot + `Shop Closed` when paused, with a subtle spinner while toggling.
/// - Permission-aware: interactive for users with `settings.hours`, `settings.manage`, `*`,
///   or roles `owner` / `admin` / `store_manager` / `warehouse_manager`; read-only indicator
///   pill for plain cashiers.
/// - Tapping **Shop Open → Close** shows a crisp 1-step confirmation dialog reminding staff
///   that walk-in counter POS billing continues working.
/// - Tapping **Shop Closed → Open** toggles immediately with a top-right `PosToast.success`.
class ShopOpenStatusPill extends StatefulWidget {
  final bool isOpen;
  final bool loading;
  final bool canToggle;
  final bool compact;
  final double height;
  final String? storeName;
  final Future<void> Function(bool nextOpen)? onToggle;

  const ShopOpenStatusPill({
    super.key,
    required this.isOpen,
    this.loading = false,
    required this.canToggle,
    this.compact = false,
    this.height = 36,
    this.storeName,
    this.onToggle,
  });

  static const Set<String> _privilegedRoles = {
    'owner',
    'admin',
    'store_manager',
    'warehouse_manager',
  };

  /// Evaluates whether [user] is allowed to toggle Shop Open / Closed status.
  static bool canToggleFor(
    PosUser user, {
    Set<String> extraPermissions = const {},
    bool isSuperAdmin = false,
  }) {
    if (isSuperAdmin ||
        user.isOwner ||
        user.permissions.contains('*') ||
        extraPermissions.contains('*')) {
      return true;
    }
    if (user.canAny(const ['settings.hours', 'settings.manage']) ||
        extraPermissions.contains('settings.hours') ||
        extraPermissions.contains('settings.manage')) {
      return true;
    }
    return _privilegedRoles.contains(user.role.toLowerCase().trim());
  }

  @override
  State<ShopOpenStatusPill> createState() => _ShopOpenStatusPillState();
}

class _ShopOpenStatusPillState extends State<ShopOpenStatusPill> {
  bool _busy = false;

  bool get _isInteractive =>
      widget.canToggle && widget.onToggle != null && !_busy && !widget.loading;

  Future<void> _handleTap() async {
    if (!_isInteractive) return;
    final nextOpen = !widget.isOpen;

    if (!nextOpen) {
      final confirmed = await _confirmCloseShop();
      if (confirmed != true || !mounted) return;
    }

    await _executeToggle(nextOpen);
  }

  Future<bool?> _confirmCloseShop() {
    return PosModal.show<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        key: const Key('shop-close-confirm-dialog'),
        eyebrow: 'STORE AVAILABILITY',
        title: 'Close Online & Kiosk Orders?',
        subtitle: widget.storeName,
        icon: Icons.store_mall_directory_outlined,
        maxWidth: 430,
        maxHeight: 320,
        onClose: () => Navigator.of(ctx).pop(false),
        body: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: PosTheme.roseBgOf(ctx),
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: PosTheme.roseBorderOf(ctx)),
                ),
                child: const Icon(
                  Icons.pause_circle_outline_rounded,
                  color: PosTheme.rose,
                  size: 20,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  'Close online & kiosk orders now? Walk-in counter POS billing will continue working.',
                  style: TextStyle(
                    fontSize: 13.5,
                    height: 1.45,
                    fontWeight: FontWeight.w600,
                    color: PosTheme.inkOf(ctx),
                  ),
                ),
              ),
            ],
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            OutlinedButton(
              key: const Key('shop-close-cancel-btn'),
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel'),
            ),
            const SizedBox(width: 10),
            ElevatedButton(
              key: const Key('shop-close-confirm-btn'),
              style: ElevatedButton.styleFrom(
                backgroundColor: PosTheme.rose,
                foregroundColor: Colors.white,
              ),
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Close Shop'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _executeToggle(bool nextOpen) async {
    setState(() => _busy = true);
    try {
      await widget.onToggle!(nextOpen);
      if (!mounted) return;
      if (nextOpen) {
        PosToast.success('Shop is now OPEN for online orders!');
      } else {
        PosToast.warning(
          'Shop is now CLOSED for online & kiosk orders. Walk-in POS continues.',
          title: 'Shop Closed',
        );
      }
    } catch (e) {
      if (mounted) {
        PosToast.error('Could not update shop availability: $e');
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final isOpen = widget.isOpen;
    final showSpinner = _busy || widget.loading;

    final Color dotColor = isOpen ? PosTheme.emeraldBright : PosTheme.rose;
    final Color bgColor = isOpen
        ? (dark ? PosTheme.emerald.withValues(alpha: 0.18) : PosTheme.emeraldBg)
        : (dark ? PosTheme.rose.withValues(alpha: 0.18) : PosTheme.roseBg);
    final Color borderColor = isOpen
        ? (dark ? PosTheme.emeraldBright.withValues(alpha: 0.45) : PosTheme.emeraldBorder)
        : (dark ? PosTheme.rose.withValues(alpha: 0.48) : PosTheme.roseBorder);
    final Color textColor = isOpen
        ? (dark ? const Color(0xFF6EE7B7) : const Color(0xFF065F46))
        : (dark ? const Color(0xFFFDA4AF) : PosTheme.rose);

    final String label = widget.compact
        ? (isOpen ? 'Open' : 'Closed')
        : (isOpen ? 'Shop Open' : 'Shop Closed');
    final String tooltip = widget.canToggle
        ? (isOpen
            ? 'Shop is OPEN for online & kiosk orders · Tap to close'
            : 'Shop is CLOSED for online & kiosk orders · Tap to open')
        : (isOpen
            ? 'Shop is OPEN for online orders (View only)'
            : 'Shop is CLOSED for online orders (View only)');

    final pillContent = AnimatedContainer(
      duration: const Duration(milliseconds: 180),
      height: widget.height,
      padding: EdgeInsets.symmetric(horizontal: widget.compact ? 8 : 11),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: borderColor, width: 1.15),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showSpinner)
            SizedBox(
              key: const Key('shop-open-status-spinner'),
              width: 11,
              height: 11,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: textColor,
              ),
            )
          else
            Container(
              key: const Key('shop-open-status-dot'),
              width: 11,
              height: 11,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: dotColor.withValues(alpha: 0.24),
              ),
              child: Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: dotColor,
                ),
              ),
            ),
          SizedBox(width: widget.compact ? 5 : 6),
          Text(
            label,
            style: TextStyle(
              fontSize: widget.compact ? 11.5 : 12,
              fontWeight: FontWeight.w800,
              letterSpacing: -0.1,
              color: textColor,
            ),
          ),
          if (widget.canToggle && !widget.compact) ...[
            const SizedBox(width: 4),
            Icon(
              isOpen ? Icons.toggle_on_rounded : Icons.toggle_off_rounded,
              size: 16,
              color: textColor,
            ),
          ],
        ],
      ),
    );

    return Tooltip(
      message: tooltip,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          key: const Key('shop-open-status-pill'),
          onTap: _isInteractive ? _handleTap : null,
          borderRadius: BorderRadius.circular(999),
          child: pillContent,
        ),
      ),
    );
  }
}

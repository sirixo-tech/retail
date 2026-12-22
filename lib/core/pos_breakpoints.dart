import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'pos_modal.dart';

/// Responsive layout classes for SelfX POS — strictly width-based (NEVER OS-based)
/// so narrow Android phones, split-screen tablets, and narrow resized Windows windows
/// all adapt seamlessly without losing billing state.
enum PosLayoutClass { compact, medium, expanded }

/// Canonical responsive breakpoints & device capability helpers for SelfX POS.
class PosBreakpoints {
  PosBreakpoints._();

  /// Widths strictly below 600 dp render the dedicated mobile POS shell (`PosMobileShell`)
  /// and present modals as full-height draggable bottom sheets.
  static const double compactMax = 600.0;

  /// Widths >= 960 dp render the side-by-side split catalog + persistent cart workspace.
  static const double expandedMin = 960.0;

  /// Inside the `<600 dp` mobile catalog grid, switch from 2 columns to 3 columns at >= 480 dp.
  static const double mobileThreeColMin = 480.0;

  /// Optional test hook to override camera scanner availability in widget tests.
  @visibleForTesting
  static bool? cameraScannerAvailableOverride;

  static bool isCompact(double width) => width < compactMax;

  static bool isMedium(double width) =>
      width >= compactMax && width < expandedMin;

  static bool isExpanded(double width) => width >= expandedMin;

  static PosLayoutClass classify(double width) {
    if (width < compactMax) return PosLayoutClass.compact;
    if (width < expandedMin) return PosLayoutClass.medium;
    return PosLayoutClass.expanded;
  }

  static bool isCompactContext(BuildContext context) =>
      MediaQuery.sizeOf(context).width < compactMax;

  /// Camera barcode/QR scanning via `mobile_scanner` is available on mobile OSes
  /// (Android & iOS) and gracefully hidden on Windows/Linux/macOS desktop & Web.
  static bool get supportsCameraScanner {
    if (cameraScannerAvailableOverride != null) {
      return cameraScannerAvailableOverride!;
    }
    if (kIsWeb) return false;
    return defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;
  }
}

/// Width-adaptive modal helper:
///  - `< 600 dp`: full-height rounded draggable bottom sheet respecting `viewInsets.bottom` + `SafeArea`
///  - `>= 600 dp`: centered `PosGradientModal` dialog
Future<T?> showPosAdaptiveModal<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool barrierDismissible = true,
  bool useRootNavigator = false,
}) {
  return PosModal.show<T>(
    context: context,
    builder: builder,
    barrierDismissible: barrierDismissible,
    useRootNavigator: useRootNavigator,
  );
}

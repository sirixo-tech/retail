import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'models.dart';

/// SelfX Delivery Partner design tokens.
/// Pure white light canvas (`#FFFFFF`), cool neutral surfaces (`#F5F6F8`),
/// crisp `#E8EAED` borders, dark-espresso night riding theme, and tabular numerals.
class DriverColors {
  DriverColors._();

  // Light canvas & surfaces (Pure White + Cool Neutral)
  static const Color canvasLight = Color(0xFFFFFFFF);
  static const Color surfaceLight = Color(0xFFFFFFFF);
  static const Color surfaceSoftLight = Color(0xFFF5F6F8);
  static const Color borderLight = Color(0xFFE8EAED);
  static const Color inkLight = Color(0xFF18181B);
  static const Color mutedLight = Color(0xFF5F6672);
  static const Color subtleLight = Color(0xFF8B929E);

  // Dark canvas & surfaces (Warm Deep Espresso)
  static const Color canvasDark = Color(0xFF14100D);
  static const Color surfaceDark = Color(0xFF1E1814);
  static const Color surfaceSoftDark = Color(0xFF28201A);
  static const Color borderDark = Color(0xFF352B23);
  static const Color inkDark = Color(0xFFFAF6F1);
  static const Color mutedDark = Color(0xFFBBA99B);
  static const Color subtleDark = Color(0xFF8C7A6D);

  // Brand burnt-orange & soft peach highlight
  static const Color brand = Color(0xFFC84B1F);
  static const Color brandDeep = Color(0xFFA63B14);
  static const Color brandGlow = Color(0xFFE5673B);
  static const Color brandSoft = Color(0xFFFFF1EA);
  static const Color brandSoftDark = Color(0xFF361C12);

  // Online / Prepaid / Delivered (Mint)
  static const Color mintBg = Color(0xFFEBF9F1);
  static const Color mintBorder = Color(0xFF2F9E66);
  static const Color mintInk = Color(0xFF146C43);
  static const Color mintBgDark = Color(0xFF102A1D);
  static const Color mintInkDark = Color(0xFF6FE3A4);

  // COD Collect / Caution (Amber & Cocoa)
  static const Color amberBg = Color(0xFFFFF4E3);
  static const Color amberBorder = Color(0xFFD97706);
  static const Color amberInk = Color(0xFF7C3A0B);
  static const Color amberBgDark = Color(0xFF2E1F0F);
  static const Color amberInkDark = Color(0xFFFBBF24);

  // Failed / Urgent Countdown (Red)
  static const Color danger = Color(0xFFD93829);
  static const Color dangerBg = Color(0xFFFDECEC);
  static const Color dangerBgDark = Color(0xFF331413);
  static const Color dangerInkDark = Color(0xFFFCA5A5);

  // Fleet / Info Accent
  static const Color info = Color(0xFF2563EB);
  static const Color infoBg = Color(0xFFEFF6FF);
  static const Color infoBgDark = Color(0xFF13223F);
  static const Color infoInkDark = Color(0xFF93C5FD);

  // Hardware GPS / No-Ring Doorstep Drop (Emerald / Teal)
  static const Color tealBg = Color(0xFFE6F7F4);
  static const Color tealBorder = Color(0xFF0D9488);
  static const Color tealInk = Color(0xFF0F766E);
  static const Color tealBgDark = Color(0xFF0E2B29);
  static const Color tealInkDark = Color(0xFF5EEAD4);
}

/// Adaptive palette helper for light and dark themes.
class DriverPalette {
  const DriverPalette({
    required this.isDark,
    required this.canvas,
    required this.surface,
    required this.surfaceSoft,
    required this.border,
    required this.ink,
    required this.muted,
    required this.subtle,
    required this.brandSoft,
    required this.mintBg,
    required this.mintInk,
    required this.amberBg,
    required this.amberInk,
    required this.dangerBg,
    required this.dangerInk,
    required this.infoBg,
    required this.infoInk,
    required this.tealBg,
    required this.tealInk,
  });

  final bool isDark;
  final Color canvas;
  final Color surface;
  final Color surfaceSoft;
  final Color border;
  final Color ink;
  final Color muted;
  final Color subtle;
  final Color brandSoft;
  final Color mintBg;
  final Color mintInk;
  final Color amberBg;
  final Color amberInk;
  final Color dangerBg;
  final Color dangerInk;
  final Color infoBg;
  final Color infoInk;
  final Color tealBg;
  final Color tealInk;

  static DriverPalette of(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    if (isDark) {
      return const DriverPalette(
        isDark: true,
        canvas: DriverColors.canvasDark,
        surface: DriverColors.surfaceDark,
        surfaceSoft: DriverColors.surfaceSoftDark,
        border: DriverColors.borderDark,
        ink: DriverColors.inkDark,
        muted: DriverColors.mutedDark,
        subtle: DriverColors.subtleDark,
        brandSoft: DriverColors.brandSoftDark,
        mintBg: DriverColors.mintBgDark,
        mintInk: DriverColors.mintInkDark,
        amberBg: DriverColors.amberBgDark,
        amberInk: DriverColors.amberInkDark,
        dangerBg: DriverColors.dangerBgDark,
        dangerInk: DriverColors.dangerInkDark,
        infoBg: DriverColors.infoBgDark,
        infoInk: DriverColors.infoInkDark,
        tealBg: DriverColors.tealBgDark,
        tealInk: DriverColors.tealInkDark,
      );
    }
    return const DriverPalette(
      isDark: false,
      canvas: DriverColors.canvasLight,
      surface: DriverColors.surfaceLight,
      surfaceSoft: DriverColors.surfaceSoftLight,
      border: DriverColors.borderLight,
      ink: DriverColors.inkLight,
      muted: DriverColors.mutedLight,
      subtle: DriverColors.subtleLight,
      brandSoft: DriverColors.brandSoft,
      mintBg: DriverColors.mintBg,
      mintInk: DriverColors.mintInk,
      amberBg: DriverColors.amberBg,
      amberInk: DriverColors.amberInk,
      dangerBg: DriverColors.dangerBg,
      dangerInk: DriverColors.danger,
      infoBg: DriverColors.infoBg,
      infoInk: DriverColors.info,
      tealBg: DriverColors.tealBg,
      tealInk: DriverColors.tealInk,
    );
  }
}

/// Tabular numeral & formatting helpers using Inter.
class DriverType {
  DriverType._();

  static const String fontFamily = 'Inter';
  static const List<FontFeature> tabularFeatures = [
    FontFeature.tabularFigures(),
  ];

  static final NumberFormat _inrWhole = NumberFormat('#,##,##0', 'en_IN');
  static final NumberFormat _inrDecimal = NumberFormat('#,##,##0.00', 'en_IN');

  static TextStyle tabular({
    double fontSize = 14,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
    double? letterSpacing,
    double? height,
  }) {
    return TextStyle(
      fontFamily: fontFamily,
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      letterSpacing: letterSpacing,
      height: height,
      fontFeatures: tabularFeatures,
    );
  }

  /// Format paise into INR currency string (`₹1,250` or `₹1,250.50`).
  static String money(int paise, {bool showZeroDecimals = false}) {
    final negative = paise < 0;
    final absPaise = paise.abs();
    final rupees = absPaise / 100.0;
    final hasPaise = absPaise % 100 != 0;
    final formatted = (hasPaise || showZeroDecimals)
        ? _inrDecimal.format(rupees)
        : _inrWhole.format(rupees.round());
    return '${negative ? '-' : ''}₹$formatted';
  }

  static String distance(double? km) {
    if (km == null) return '-- km';
    return '${km.toStringAsFixed(1)} km';
  }

  static String eta(int? minutes) {
    if (minutes == null || minutes <= 0) return '-- min';
    return '$minutes min';
  }

  static String initials(String name) {
    final parts = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return 'DP';
    if (parts.length == 1) {
      return parts.first.substring(0, parts.first.length >= 2 ? 2 : 1).toUpperCase();
    }
    return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
  }

  static String shortTime(String? iso) {
    if (iso == null || iso.trim().isEmpty) return '';
    final dt = parseServerDateTime(iso);
    if (dt == null) return iso;
    return DateFormat('hh:mm a').format(dt);
  }

  static String shortDateTime(String? iso) {
    if (iso == null || iso.trim().isEmpty) return '';
    final dt = parseServerDateTime(iso);
    if (dt == null) return iso;
    return DateFormat('dd MMM, hh:mm a').format(dt);
  }

  static String shortTimeFromDate(DateTime? dt) {
    if (dt == null) return '';
    return DateFormat('hh:mm a').format(dt.toLocal());
  }

  /// Formats `deliver_by_time` strings such as `07:00`, `07:00:00`, `7:00 AM`,
  /// `Before 7:00 AM`, or ISO timestamps into a crisp `"Before 7:00 AM"` pill label.
  static String? deliverByLabel(String? raw) {
    if (raw == null) return null;
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return null;
    if (trimmed.toLowerCase().startsWith('before ')) {
      return trimmed;
    }
    final clockMatch = RegExp(r'^(\d{1,2}):(\d{2})(?::\d{2})?$').firstMatch(trimmed);
    if (clockMatch != null) {
      final h = int.tryParse(clockMatch.group(1)!);
      final m = int.tryParse(clockMatch.group(2)!);
      if (h != null && m != null && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        final period = h >= 12 ? 'PM' : 'AM';
        final h12 = h % 12 == 0 ? 12 : h % 12;
        final mm = m.toString().padLeft(2, '0');
        return 'Before $h12:$mm $period';
      }
    }
    if (RegExp(r'^\d{1,2}:\d{2}\s*[APap][Mm]$').hasMatch(trimmed)) {
      return 'Before ${trimmed.toUpperCase()}';
    }
    final dt = parseServerDateTime(trimmed);
    if (dt != null) {
      return 'Before ${DateFormat('h:mm a').format(dt)}';
    }
    return 'Before $trimmed';
  }
}

class DriverTheme {
  DriverTheme._();

  static const String fontFamily = DriverType.fontFamily;

  static TextTheme _textTheme(Color primary, Color secondary) {
    return TextTheme(
      displayLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 30,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.7,
        color: primary,
      ),
      headlineMedium: TextStyle(
        fontFamily: fontFamily,
        fontSize: 22,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.4,
        color: primary,
      ),
      titleLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 18,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.25,
        color: primary,
      ),
      titleMedium: TextStyle(
        fontFamily: fontFamily,
        fontSize: 15,
        fontWeight: FontWeight.w700,
        color: primary,
      ),
      titleSmall: TextStyle(
        fontFamily: fontFamily,
        fontSize: 13,
        fontWeight: FontWeight.w600,
        color: primary,
      ),
      bodyLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 15,
        fontWeight: FontWeight.w500,
        color: primary,
      ),
      bodyMedium: TextStyle(
        fontFamily: fontFamily,
        fontSize: 13.5,
        fontWeight: FontWeight.w400,
        color: secondary,
      ),
      bodySmall: TextStyle(
        fontFamily: fontFamily,
        fontSize: 12,
        fontWeight: FontWeight.w500,
        color: secondary,
      ),
      labelLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 14,
        fontWeight: FontWeight.w700,
        color: primary,
      ),
      labelSmall: TextStyle(
        fontFamily: fontFamily,
        fontSize: 11,
        fontWeight: FontWeight.w700,
        letterSpacing: 0.2,
        color: secondary,
      ),
    );
  }

  static ThemeData light() {
    const scheme = ColorScheme(
      brightness: Brightness.light,
      primary: DriverColors.brand,
      onPrimary: Colors.white,
      secondary: DriverColors.inkLight,
      onSecondary: Colors.white,
      error: DriverColors.danger,
      onError: Colors.white,
      surface: DriverColors.surfaceLight,
      onSurface: DriverColors.inkLight,
      outline: DriverColors.borderLight,
      surfaceContainerHighest: DriverColors.surfaceSoftLight,
    );

    final lightInputTheme = InputDecorationTheme(
      filled: true,
      fillColor: DriverColors.surfaceSoftLight,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderLight),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderLight),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.brand, width: 1.6),
      ),
      disabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderLight),
      ),
      hintStyle: const TextStyle(
        fontFamily: fontFamily,
        color: DriverColors.subtleLight,
        fontSize: 14,
      ),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      fontFamily: fontFamily,
      colorScheme: scheme,
      canvasColor: DriverColors.surfaceLight,
      scaffoldBackgroundColor: DriverColors.canvasLight,
      textTheme: _textTheme(DriverColors.inkLight, DriverColors.mutedLight),
      appBarTheme: const AppBarTheme(
        backgroundColor: DriverColors.surfaceLight,
        foregroundColor: DriverColors.inkLight,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: fontFamily,
          fontSize: 17,
          fontWeight: FontWeight.w800,
          color: DriverColors.inkLight,
        ),
      ),
      cardTheme: CardThemeData(
        color: DriverColors.surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DriverColors.borderLight, width: 1),
        ),
      ),
      inputDecorationTheme: lightInputTheme,
      dialogTheme: DialogThemeData(
        backgroundColor: DriverColors.surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 8,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: DriverColors.borderLight),
        ),
        titleTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 18,
          fontWeight: FontWeight.w800,
          color: DriverColors.inkLight,
        ),
        contentTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w400,
          color: DriverColors.mutedLight,
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: DriverColors.surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 6,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: DriverColors.borderLight),
        ),
        textStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: DriverColors.inkLight,
        ),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: DriverColors.inkLight,
        ),
        inputDecorationTheme: lightInputTheme,
        menuStyle: MenuStyle(
          backgroundColor: const WidgetStatePropertyAll(
            DriverColors.surfaceLight,
          ),
          surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
          elevation: const WidgetStatePropertyAll(6),
          shape: WidgetStatePropertyAll(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: DriverColors.borderLight),
            ),
          ),
        ),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: DriverColors.surfaceLight,
        modalBackgroundColor: DriverColors.surfaceLight,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: DriverColors.inkLight,
        contentTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 13.5,
          fontWeight: FontWeight.w600,
          color: Colors.white,
        ),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: DriverColors.brand,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size(0, 48),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14.5,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: DriverColors.inkLight,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: DriverColors.borderLight),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: DriverColors.borderLight,
        thickness: 1,
        space: 1,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? Colors.white
              : DriverColors.mutedLight,
        ),
        trackColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? DriverColors.brand
              : DriverColors.borderLight,
        ),
      ),
    );
  }

  static ThemeData dark() {
    const scheme = ColorScheme(
      brightness: Brightness.dark,
      primary: DriverColors.brand,
      onPrimary: Colors.white,
      secondary: DriverColors.brandGlow,
      onSecondary: DriverColors.inkLight,
      error: DriverColors.danger,
      onError: Colors.white,
      surface: DriverColors.surfaceDark,
      onSurface: DriverColors.inkDark,
      outline: DriverColors.borderDark,
      surfaceContainerHighest: DriverColors.surfaceSoftDark,
    );

    final darkInputTheme = InputDecorationTheme(
      filled: true,
      fillColor: DriverColors.surfaceSoftDark,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderDark),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderDark),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.brandGlow, width: 1.6),
      ),
      disabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: DriverColors.borderDark),
      ),
      hintStyle: const TextStyle(
        fontFamily: fontFamily,
        color: DriverColors.subtleDark,
        fontSize: 14,
      ),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      fontFamily: fontFamily,
      colorScheme: scheme,
      canvasColor: DriverColors.surfaceDark,
      scaffoldBackgroundColor: DriverColors.canvasDark,
      textTheme: _textTheme(DriverColors.inkDark, DriverColors.mutedDark),
      appBarTheme: const AppBarTheme(
        backgroundColor: DriverColors.surfaceDark,
        foregroundColor: DriverColors.inkDark,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: fontFamily,
          fontSize: 17,
          fontWeight: FontWeight.w800,
          color: DriverColors.inkDark,
        ),
      ),
      cardTheme: CardThemeData(
        color: DriverColors.surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DriverColors.borderDark, width: 1),
        ),
      ),
      inputDecorationTheme: darkInputTheme,
      dialogTheme: DialogThemeData(
        backgroundColor: DriverColors.surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 8,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: DriverColors.borderDark),
        ),
        titleTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 18,
          fontWeight: FontWeight.w800,
          color: DriverColors.inkDark,
        ),
        contentTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w400,
          color: DriverColors.mutedDark,
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: DriverColors.surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 6,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: DriverColors.borderDark),
        ),
        textStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: DriverColors.inkDark,
        ),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: DriverColors.inkDark,
        ),
        inputDecorationTheme: darkInputTheme,
        menuStyle: MenuStyle(
          backgroundColor: const WidgetStatePropertyAll(
            DriverColors.surfaceDark,
          ),
          surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
          elevation: const WidgetStatePropertyAll(6),
          shape: WidgetStatePropertyAll(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: DriverColors.borderDark),
            ),
          ),
        ),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: DriverColors.surfaceDark,
        modalBackgroundColor: DriverColors.surfaceDark,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: DriverColors.surfaceSoftDark,
        contentTextStyle: const TextStyle(
          fontFamily: fontFamily,
          fontSize: 13.5,
          fontWeight: FontWeight.w600,
          color: DriverColors.inkDark,
        ),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: DriverColors.borderDark),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: DriverColors.brand,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size(0, 48),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14.5,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: DriverColors.inkDark,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: DriverColors.borderDark),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: DriverColors.borderDark,
        thickness: 1,
        space: 1,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? Colors.white
              : DriverColors.mutedDark,
        ),
        trackColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? DriverColors.brand
              : DriverColors.borderDark,
        ),
      ),
    );
  }
}

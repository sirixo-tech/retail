import 'package:flutter/material.dart';

/// Taza Quick-Commerce Design Token System (Light + Warm Espresso Dark Pair).
/// Strict 4px/8px rhythm: 4, 8, 12, 16, 20, 24, 32.
class TazaColors {
  TazaColors._();

  // Light palette
  static const Color canvasCream = Color(0xFFFAF8F4);
  static const Color surfaceWhite = Color(0xFFFFFFFF);
  static const Color borderWarm = Color(0xFFEAE3D8);
  static const Color pedestalStone = Color(0xFFEAE6DF);
  static const Color highlightTile = Color(0xFFF5F1EB);
  static const Color inkEspresso = Color(0xFF1F1712);
  static const Color inkMuted = Color(0xFF78675B);
  static const Color inkSubtle = Color(0xFF9E8D80);

  static const Color brandBurntOrange = Color(0xFFC84B1F);
  static const Color brandPressed = Color(0xFFA83C16);
  static const Color brandGlow = Color(0xFFE05D2E);
  static const Color cocoaDeep = Color(0xFF4A2212);
  static const Color peachSoft = Color(0xFFFFF1EA);

  static const Color mintBg = Color(0xFFEBF9F1);
  static const Color mintBorder = Color(0xFF2F9E66);
  static const Color mintText = Color(0xFF146C43);

  static const Color dealRed = Color(0xFFD93829);
  static const Color dealRedSoft = Color(0xFFFDECEB);
  static const Color warmGold = Color(0xFFE09F3E);

  // Category 4-pastel rounded-square tokens (Light)
  static const Color pastelButter = Color(0xFFFEF7DB);
  static const Color pastelMint = Color(0xFFE6F6EE);
  static const Color pastelBlush = Color(0xFFFDECE4);
  static const Color pastelLinen = Color(0xFFEFECE6);

  // Dark palette (Warm Espresso Pair)
  static const Color canvasDark = Color(0xFF14100D);
  static const Color surfaceDark = Color(0xFF1E1814);
  static const Color borderDark = Color(0xFF302620);
  static const Color pedestalDark = Color(0xFF28211C);
  static const Color highlightTileDark = Color(0xFF251E19);
  static const Color inkDark = Color(0xFFF5EFE8);
  static const Color inkMutedDark = Color(0xFFB0A296);

  static const Color brandDark = Color(0xFFE05D2E);
  static const Color cocoaDark = Color(0xFF3B1D12);
  static const Color peachDark = Color(0xFF321E16);

  static const Color mintBgDark = Color(0xFF102B1E);
  static const Color mintBorderDark = Color(0xFF2F9E66);
  static const Color mintTextDark = Color(0xFF7AE2A8);

  static TazaColorPalette of(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return isDark ? TazaColorPalette.dark : TazaColorPalette.light;
  }
}

class TazaColorPalette {
  const TazaColorPalette({
    required this.isDark,
    required this.canvas,
    required this.surface,
    required this.border,
    required this.pedestal,
    required this.highlightTile,
    required this.ink,
    required this.inkMuted,
    required this.brand,
    required this.brandPressed,
    required this.cocoa,
    required this.peachSoft,
    required this.mintBg,
    required this.mintBorder,
    required this.mintText,
    required this.dealRed,
    required this.pastelButter,
    required this.pastelMint,
    required this.pastelBlush,
    required this.pastelLinen,
  });

  final bool isDark;
  final Color canvas;
  final Color surface;
  final Color border;
  final Color pedestal;
  final Color highlightTile;
  final Color ink;
  final Color inkMuted;
  final Color brand;
  final Color brandPressed;
  final Color cocoa;
  final Color peachSoft;
  final Color mintBg;
  final Color mintBorder;
  final Color mintText;
  final Color dealRed;
  final Color pastelButter;
  final Color pastelMint;
  final Color pastelBlush;
  final Color pastelLinen;

  static const light = TazaColorPalette(
    isDark: false,
    canvas: TazaColors.canvasCream,
    surface: TazaColors.surfaceWhite,
    border: TazaColors.borderWarm,
    pedestal: TazaColors.pedestalStone,
    highlightTile: TazaColors.highlightTile,
    ink: TazaColors.inkEspresso,
    inkMuted: TazaColors.inkMuted,
    brand: TazaColors.brandBurntOrange,
    brandPressed: TazaColors.brandPressed,
    cocoa: TazaColors.cocoaDeep,
    peachSoft: TazaColors.peachSoft,
    mintBg: TazaColors.mintBg,
    mintBorder: TazaColors.mintBorder,
    mintText: TazaColors.mintText,
    dealRed: TazaColors.dealRed,
    pastelButter: TazaColors.pastelButter,
    pastelMint: TazaColors.pastelMint,
    pastelBlush: TazaColors.pastelBlush,
    pastelLinen: TazaColors.pastelLinen,
  );

  static const dark = TazaColorPalette(
    isDark: true,
    canvas: TazaColors.canvasDark,
    surface: TazaColors.surfaceDark,
    border: TazaColors.borderDark,
    pedestal: TazaColors.pedestalDark,
    highlightTile: TazaColors.highlightTileDark,
    ink: TazaColors.inkDark,
    inkMuted: TazaColors.inkMutedDark,
    brand: TazaColors.brandDark,
    brandPressed: TazaColors.brandBurntOrange,
    cocoa: TazaColors.cocoaDark,
    peachSoft: TazaColors.peachDark,
    mintBg: TazaColors.mintBgDark,
    mintBorder: TazaColors.mintBorderDark,
    mintText: TazaColors.mintTextDark,
    dealRed: Color(0xFFE04839),
    pastelButter: Color(0xFF332D1B),
    pastelMint: Color(0xFF182E24),
    pastelBlush: Color(0xFF34211A),
    pastelLinen: Color(0xFF28221D),
  );
}

extension TazaThemeContext on BuildContext {
  TazaColorPalette get taza => TazaColors.of(this);
}

/// Backwards-compatible aliases mapped directly to Taza design tokens.
class AppColors {
  AppColors._();

  static const Color brandOrange = TazaColors.brandBurntOrange;
  static const Color brandOrangeDeep = TazaColors.brandPressed;
  static const Color brandOrangeGlow = TazaColors.brandGlow;
  static const Color brandOrangeTint = TazaColors.peachSoft;
  static const Color brandOrangeDarkTint = TazaColors.peachDark;

  static const Color obsidian = TazaColors.inkEspresso;
  static const Color obsidianElevated = TazaColors.cocoaDeep;
  static const Color inkMuted = TazaColors.inkMuted;
  static const Color inkSubtle = TazaColors.inkSubtle;

  static const Color snow = TazaColors.surfaceWhite;
  static const Color surfaceLight = TazaColors.canvasCream;
  static const Color borderLight = TazaColors.borderWarm;

  static const Color bgDark = TazaColors.canvasDark;
  static const Color surfaceDark = TazaColors.surfaceDark;
  static const Color cardDark = TazaColors.surfaceDark;
  static const Color borderDark = TazaColors.borderDark;

  static const Color emerald = TazaColors.mintBorder;
  static const Color emeraldTint = TazaColors.mintBg;
  static const Color emeraldDarkTint = TazaColors.mintBgDark;

  static const Color amber = TazaColors.warmGold;
  static const Color danger = TazaColors.dealRed;
  static const Color dangerTint = TazaColors.dealRedSoft;
  static const Color info = Color(0xFF2563EB);
}

/// Tabular-numeral & Inter typography helpers used across every Taza screen.
class TazaType {
  TazaType._();

  static const List<FontFeature> tabular = [FontFeature.tabularFigures()];

  static TextStyle price({
    double size = 14,
    Color? color,
    FontWeight weight = FontWeight.w800,
    double? letterSpacing,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: letterSpacing ?? -0.2,
        color: color,
        fontFeatures: tabular,
      );

  static TextStyle mrp({
    double size = 11.5,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: FontWeight.w500,
        color: color ?? TazaColors.inkMuted,
        decoration: TextDecoration.lineThrough,
        decorationColor: color ?? TazaColors.inkMuted,
        fontFeatures: tabular,
      );

  static TextStyle eta({
    double size = 11,
    Color? color,
    FontWeight weight = FontWeight.w700,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: weight,
        color: color,
        fontFeatures: tabular,
      );

  static TextStyle timer({
    double size = 11,
    Color? color,
    FontWeight weight = FontWeight.w800,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: 0.2,
        color: color ?? Colors.white,
        fontFeatures: tabular,
      );

  static TextStyle badge({
    double size = 10,
    Color? color,
    FontWeight weight = FontWeight.w800,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: 0.1,
        color: color,
        fontFeatures: tabular,
      );

  static TextStyle sectionTitle({
    double size = 18,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.35,
        color: color,
      );

  static TextStyle cardTitle({
    double size = 12.5,
    Color? color,
    FontWeight weight = FontWeight.w600,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: weight,
        height: 1.25,
        color: color,
      );

  static TextStyle unit({
    double size = 11,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: FontWeight.w500,
        color: color ?? TazaColors.inkMuted,
        fontFeatures: tabular,
      );

  static TextStyle pin({
    double size = 13,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontSize: size,
        fontWeight: FontWeight.w800,
        letterSpacing: 1.2,
        color: color,
        fontFeatures: tabular,
      );
}

Color parseHexColor(String? hex, {Color fallback = TazaColors.brandBurntOrange}) {
  if (hex == null) return fallback;
  final cleaned = hex.trim().replaceFirst('#', '');
  if (cleaned.length != 6 && cleaned.length != 8) return fallback;
  final full = cleaned.length == 6 ? 'FF$cleaned' : cleaned;
  final value = int.tryParse(full, radix: 16);
  return value == null ? fallback : Color(value);
}

class AppTheme {
  AppTheme._();

  static const String fontFamily = 'Inter';

  static TextTheme _buildTextTheme(Color primary, Color secondary) {
    return TextTheme(
      displayLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 32,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.8,
        color: primary,
        fontFeatures: TazaType.tabular,
      ),
      headlineMedium: TextStyle(
        fontFamily: fontFamily,
        fontSize: 22,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.45,
        color: primary,
      ),
      titleLarge: TextStyle(
        fontFamily: fontFamily,
        fontSize: 18,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.3,
        color: primary,
      ),
      titleMedium: TextStyle(
        fontFamily: fontFamily,
        fontSize: 15,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.15,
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
        color: secondary,
      ),
    );
  }

  static ThemeData lightTheme() {
    final scheme = ColorScheme.fromSeed(
      seedColor: TazaColors.brandBurntOrange,
      brightness: Brightness.light,
      primary: TazaColors.brandBurntOrange,
      onPrimary: Colors.white,
      secondary: TazaColors.cocoaDeep,
      onSecondary: Colors.white,
      surface: TazaColors.surfaceWhite,
      onSurface: TazaColors.inkEspresso,
      error: TazaColors.dealRed,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      fontFamily: fontFamily,
      colorScheme: scheme,
      scaffoldBackgroundColor: TazaColors.canvasCream,
      textTheme: _buildTextTheme(TazaColors.inkEspresso, TazaColors.inkMuted),
      appBarTheme: const AppBarTheme(
        backgroundColor: TazaColors.surfaceWhite,
        foregroundColor: TazaColors.inkEspresso,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: fontFamily,
          fontSize: 18,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.3,
          color: TazaColors.inkEspresso,
        ),
      ),
      cardTheme: CardThemeData(
        color: TazaColors.surfaceWhite,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: TazaColors.borderWarm),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: TazaColors.surfaceWhite,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderWarm),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderWarm),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.brandBurntOrange, width: 1.6),
        ),
        hintStyle: const TextStyle(
          fontFamily: fontFamily,
          color: TazaColors.inkMuted,
          fontSize: 14,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: TazaColors.brandBurntOrange,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size(0, 50),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: TazaColors.inkEspresso,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: TazaColors.borderWarm),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: TazaColors.borderWarm,
        thickness: 1,
        space: 1,
      ),
    );
  }

  static ThemeData darkTheme() {
    final scheme = ColorScheme.fromSeed(
      seedColor: TazaColors.brandDark,
      brightness: Brightness.dark,
      primary: TazaColors.brandDark,
      onPrimary: Colors.white,
      secondary: TazaColors.peachDark,
      onSecondary: TazaColors.inkDark,
      surface: TazaColors.surfaceDark,
      onSurface: TazaColors.inkDark,
      error: const Color(0xFFE04839),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      fontFamily: fontFamily,
      colorScheme: scheme,
      scaffoldBackgroundColor: TazaColors.canvasDark,
      textTheme: _buildTextTheme(TazaColors.inkDark, TazaColors.inkMutedDark),
      appBarTheme: const AppBarTheme(
        backgroundColor: TazaColors.surfaceDark,
        foregroundColor: TazaColors.inkDark,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: fontFamily,
          fontSize: 18,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.3,
          color: TazaColors.inkDark,
        ),
      ),
      cardTheme: CardThemeData(
        color: TazaColors.surfaceDark,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: TazaColors.borderDark),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: TazaColors.surfaceDark,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderDark),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderDark),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.brandDark, width: 1.6),
        ),
        hintStyle: const TextStyle(
          fontFamily: fontFamily,
          color: TazaColors.inkMutedDark,
          fontSize: 14,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: TazaColors.brandDark,
          foregroundColor: Colors.white,
          elevation: 0,
          minimumSize: const Size(0, 50),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: TazaColors.inkDark,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: TazaColors.borderDark),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(
            fontFamily: fontFamily,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: TazaColors.borderDark,
        thickness: 1,
        space: 1,
      ),
    );
  }
}

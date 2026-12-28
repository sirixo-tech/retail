import 'package:flutter/material.dart';

/// Taza Quick-Commerce Design Token System (Pure `#FFFFFF` Light + Crisp Neutral Dark).
/// Strict 4px/8px rhythm: 4, 8, 12, 16, 20, 24, 32.
class TazaColors {
  TazaColors._();

  // Light palette — Pure White `#FFFFFF` canvas & cool neutral `#F5F6F8` / `#F4F6FB` surfaces
  static const Color canvasLight = Color(0xFFFFFFFF);
  static const Color checkoutCanvasLight = Color(0xFFF4F6FB);
  static const Color surfaceLight = Color(0xFFFFFFFF);
  static const Color borderLight = Color(0xFFECEEF2);
  static const Color pedestalLight = Color(0xFFF7F8FA);
  static const Color highlightTileLight = Color(0xFFF5F6F8);

  // Backwards-compatible aliases pointing to Pure White & Cool Neutral tokens
  static const Color canvasCream = canvasLight;
  static const Color surfaceWhite = surfaceLight;
  static const Color borderWarm = borderLight;
  static const Color pedestalStone = pedestalLight;
  static const Color highlightTile = highlightTileLight;
  static const Color inkEspresso = Color(0xFF111827);
  static const Color inkSecondary = Color(0xFF4B5563);
  static const Color inkMuted = Color(0xFF6B7280);
  static const Color inkSubtle = Color(0xFF9CA3AF);

  static const Color brandBurntOrange = Color(0xFFC84B1F);
  static const Color brandPressed = Color(0xFFA83C16);
  static const Color brandGlow = Color(0xFFE05D2E);
  static const Color cocoaDeep = Color(0xFF1E242D);
  static const Color peachSoft = Color(0xFFFFF4EE);

  // Emerald cart & mint offer tokens
  static const Color emeraldCart = Color(0xFF16803C);
  static const Color emeraldCartPressed = Color(0xFF126931);
  static const Color mintBg = Color(0xFFEBF9F1);
  static const Color mintBorder = Color(0xFF16803C);
  static const Color mintText = Color(0xFF146C43);

  static const Color dealRed = Color(0xFFD93829);
  static const Color dealRedSoft = Color(0xFFFDECEB);
  static const Color warmGold = Color(0xFFE09F3E);

  // Category 4-pastel rounded-square tokens (Light — clean crisp neutrals & soft tints)
  static const Color pastelButter = Color(0xFFFEF8E4);
  static const Color pastelMint = Color(0xFFE9F8EF);
  static const Color pastelBlush = Color(0xFFFDF0EB);
  static const Color pastelLinen = Color(0xFFF5F6F8);

  // Dark palette — Crisp neutral charcoal (`0xFF0F1115` / `0xFF181B20`)
  static const Color canvasDark = Color(0xFF0F1115);
  static const Color surfaceDark = Color(0xFF181B20);
  static const Color borderDark = Color(0xFF282D37);
  static const Color pedestalDark = Color(0xFF1F232B);
  static const Color highlightTileDark = Color(0xFF1E222A);
  static const Color inkDark = Color(0xFFF3F5F8);
  static const Color inkMutedDark = Color(0xFF9AA3B2);

  static const Color brandDark = Color(0xFFE05D2E);
  static const Color cocoaDark = Color(0xFF222731);
  static const Color peachDark = Color(0xFF2C1F1A);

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
    required this.checkoutCanvas,
    required this.surface,
    required this.border,
    required this.pedestal,
    required this.highlightTile,
    required this.ink,
    required this.inkSecondary,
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
  final Color checkoutCanvas;
  final Color surface;
  final Color border;
  final Color pedestal;
  final Color highlightTile;
  final Color ink;
  final Color inkSecondary;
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
    canvas: TazaColors.canvasLight,
    checkoutCanvas: TazaColors.checkoutCanvasLight,
    surface: TazaColors.surfaceLight,
    border: TazaColors.borderLight,
    pedestal: TazaColors.pedestalLight,
    highlightTile: TazaColors.highlightTileLight,
    ink: TazaColors.inkEspresso,
    inkSecondary: TazaColors.inkSecondary,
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
    checkoutCanvas: TazaColors.canvasDark,
    surface: TazaColors.surfaceDark,
    border: TazaColors.borderDark,
    pedestal: TazaColors.pedestalDark,
    highlightTile: TazaColors.highlightTileDark,
    ink: TazaColors.inkDark,
    inkSecondary: Color(0xFFC6CEDB),
    inkMuted: TazaColors.inkMutedDark,
    brand: TazaColors.brandDark,
    brandPressed: TazaColors.brandBurntOrange,
    cocoa: TazaColors.cocoaDark,
    peachSoft: TazaColors.peachDark,
    mintBg: TazaColors.mintBgDark,
    mintBorder: TazaColors.mintBorderDark,
    mintText: TazaColors.mintTextDark,
    dealRed: Color(0xFFE04839),
    pastelButter: Color(0xFF2B271A),
    pastelMint: Color(0xFF142920),
    pastelBlush: Color(0xFF2D201B),
    pastelLinen: Color(0xFF1F232B),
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

  static const Color snow = TazaColors.surfaceLight;
  static const Color surfaceLight = TazaColors.canvasLight;
  static const Color borderLight = TazaColors.borderLight;

  static const Color bgDark = TazaColors.canvasDark;
  static const Color surfaceDark = TazaColors.surfaceDark;
  static const Color cardDark = TazaColors.surfaceDark;
  static const Color borderDark = TazaColors.borderDark;

  static const Color emerald = TazaColors.emeraldCart;
  static const Color emeraldTint = TazaColors.mintBg;
  static const Color emeraldDarkTint = TazaColors.mintBgDark;

  static const Color amber = TazaColors.warmGold;
  static const Color danger = TazaColors.dealRed;
  static const Color dangerTint = TazaColors.dealRedSoft;
  static const Color info = Color(0xFF2563EB);
}

/// Unified crisp Blinkit/Zepto-grade tabular-numeral & optical typography system
/// used across every Taza screen (automatically respecting Super Admin font presets).
class TazaType {
  TazaType._();

  static const List<FontFeature> tabular = [FontFeature.tabularFigures()];

  static TextStyle price({
    double size = 14.5,
    Color? color,
    FontWeight weight = FontWeight.w800,
    double? letterSpacing,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: letterSpacing ?? -0.25,
        height: 1.18,
        color: color,
        fontFeatures: tabular,
      );

  static TextStyle mrp({
    double size = 11.5,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: FontWeight.w500,
        height: 1.2,
        color: color ?? TazaColors.inkMuted,
        decoration: TextDecoration.lineThrough,
        decorationColor: color ?? TazaColors.inkMuted,
        fontFeatures: tabular,
      );

  static TextStyle eta({
    double size = 11.5,
    Color? color,
    FontWeight weight = FontWeight.w600,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        height: 1.25,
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
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: 0.15,
        height: 1.2,
        color: color ?? Colors.white,
        fontFeatures: tabular,
      );

  static TextStyle badge({
    double size = 10.5,
    Color? color,
    FontWeight weight = FontWeight.w800,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: 0.05,
        height: 1.2,
        color: color,
        fontFeatures: tabular,
      );

  static TextStyle screenTitle({
    double size = 17.5,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.35,
        height: 1.2,
        color: color,
      );

  static TextStyle sectionTitle({
    double size = 17.5,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.35,
        height: 1.22,
        color: color,
      );

  static TextStyle cardHeader({
    double size = 15,
    Color? color,
    FontWeight weight = FontWeight.w700,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: -0.2,
        height: 1.25,
        color: color,
      );

  static TextStyle cardTitle({
    double size = 12.5,
    Color? color,
    FontWeight weight = FontWeight.w600,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: -0.1,
        height: 1.25,
        color: color,
      );

  static TextStyle body({
    double size = 13.5,
    Color? color,
    FontWeight weight = FontWeight.w500,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        height: 1.38,
        color: color,
      );

  static TextStyle meta({
    double size = 12,
    Color? color,
    FontWeight weight = FontWeight.w500,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        height: 1.3,
        color: color ?? TazaColors.inkMuted,
      );

  static TextStyle button({
    double size = 14.5,
    Color? color,
    FontWeight weight = FontWeight.w700,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: -0.1,
        height: 1.18,
        color: color,
      );

  static TextStyle unit({
    double size = 11.5,
    Color? color,
    FontWeight weight = FontWeight.w500,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: weight,
        height: 1.22,
        color: color ?? TazaColors.inkMuted,
        fontFeatures: tabular,
      );

  static TextStyle pin({
    double size = 13,
    Color? color,
  }) =>
      TextStyle(
        fontFamily: AppTheme.fontFamily,
        fontFamilyFallback: AppTheme.fontFamilyFallback,
        fontSize: size,
        fontWeight: FontWeight.w800,
        letterSpacing: 1.2,
        height: 1.2,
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

  static String _activeFontPreset = 'inter';
  static String? _activeFontFamily = 'Inter';

  /// Dynamic active font family resolved from Super Admin `font_preset`:
  /// - `inter` -> `'Inter'` (default)
  /// - `plus_jakarta` -> `'PlusJakartaSans'`
  /// - `dm_sans` -> `'PlusJakartaSans'` (geometric fallback with `'DMSans'` fallback chain)
  /// - `sf_pro_system` -> `null` (native iOS SF Pro / Android Roboto)
  static String? get fontFamily => _activeFontFamily;

  static String get activeFontPreset => _activeFontPreset;

  static List<String>? get fontFamilyFallback {
    if (_activeFontPreset == 'dm_sans') {
      return const ['DMSans', 'PlusJakartaSans', 'Inter'];
    }
    return null;
  }

  static String? resolveFontFamily(String preset) {
    return switch (preset.trim().toLowerCase()) {
      'plus_jakarta' => 'PlusJakartaSans',
      'dm_sans' => 'PlusJakartaSans',
      'sf_pro_system' => null,
      _ => 'Inter',
    };
  }

  static String fontPresetDisplayName(String preset) {
    return switch (preset.trim().toLowerCase()) {
      'plus_jakarta' => 'Plus Jakarta Sans',
      'dm_sans' => 'DM Sans',
      'sf_pro_system' => 'System Native',
      _ => 'Inter',
    };
  }

  static void applyFontPreset(String preset) {
    final normalized = preset.trim().toLowerCase();
    _activeFontPreset = normalized.isEmpty ? 'inter' : normalized;
    _activeFontFamily = resolveFontFamily(_activeFontPreset);
  }

  static TextTheme _buildTextTheme(
    Color primary,
    Color secondary,
    String? family,
    List<String>? fallback,
  ) {
    return TextTheme(
      displayLarge: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 30,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.6,
        height: 1.15,
        color: primary,
        fontFeatures: TazaType.tabular,
      ),
      headlineMedium: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 21,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.4,
        height: 1.2,
        color: primary,
      ),
      titleLarge: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 17.5,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.35,
        height: 1.22,
        color: primary,
      ),
      titleMedium: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 15,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.2,
        height: 1.26,
        color: primary,
      ),
      titleSmall: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 13,
        fontWeight: FontWeight.w600,
        letterSpacing: -0.1,
        height: 1.28,
        color: primary,
      ),
      bodyLarge: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 14.5,
        fontWeight: FontWeight.w500,
        height: 1.38,
        color: primary,
      ),
      bodyMedium: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 13.5,
        fontWeight: FontWeight.w500,
        height: 1.38,
        color: secondary,
      ),
      bodySmall: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 12,
        fontWeight: FontWeight.w500,
        height: 1.32,
        color: secondary,
      ),
      labelLarge: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 14,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.1,
        height: 1.18,
        color: primary,
      ),
      labelMedium: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 12,
        fontWeight: FontWeight.w600,
        height: 1.22,
        color: secondary,
      ),
      labelSmall: TextStyle(
        fontFamily: family,
        fontFamilyFallback: fallback,
        fontSize: 11,
        fontWeight: FontWeight.w700,
        height: 1.2,
        color: secondary,
      ),
    );
  }

  static ThemeData lightTheme({String? fontPreset}) {
    if (fontPreset != null) {
      applyFontPreset(fontPreset);
    }
    final family = _activeFontFamily;
    final fallback = fontFamilyFallback;

    final scheme = ColorScheme.fromSeed(
      seedColor: TazaColors.brandBurntOrange,
      brightness: Brightness.light,
      primary: TazaColors.brandBurntOrange,
      onPrimary: Colors.white,
      secondary: TazaColors.cocoaDeep,
      onSecondary: Colors.white,
      surface: TazaColors.surfaceLight,
      onSurface: TazaColors.inkEspresso,
      error: TazaColors.dealRed,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      fontFamily: family,
      fontFamilyFallback: fallback,
      colorScheme: scheme,
      scaffoldBackgroundColor: TazaColors.canvasLight,
      textTheme: _buildTextTheme(
        TazaColors.inkEspresso,
        TazaColors.inkMuted,
        family,
        fallback,
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: TazaColors.surfaceLight,
        foregroundColor: TazaColors.inkEspresso,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: family,
          fontFamilyFallback: fallback,
          fontSize: 18,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.3,
          color: TazaColors.inkEspresso,
        ),
      ),
      cardTheme: CardThemeData(
        color: TazaColors.surfaceLight,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: TazaColors.borderLight),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: TazaColors.surfaceLight,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderLight),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: TazaColors.borderLight),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide:
              const BorderSide(color: TazaColors.brandBurntOrange, width: 1.6),
        ),
        hintStyle: TextStyle(
          fontFamily: family,
          fontFamilyFallback: fallback,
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
          textStyle: TextStyle(
            fontFamily: family,
            fontFamilyFallback: fallback,
            fontSize: 15,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: TazaColors.inkEspresso,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: TazaColors.borderLight),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: TextStyle(
            fontFamily: family,
            fontFamilyFallback: fallback,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: TazaColors.borderLight,
        thickness: 1,
        space: 1,
      ),
    );
  }

  static ThemeData darkTheme({String? fontPreset}) {
    if (fontPreset != null) {
      applyFontPreset(fontPreset);
    }
    final family = _activeFontFamily;
    final fallback = fontFamilyFallback;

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
      fontFamily: family,
      fontFamilyFallback: fallback,
      colorScheme: scheme,
      scaffoldBackgroundColor: TazaColors.canvasDark,
      textTheme: _buildTextTheme(
        TazaColors.inkDark,
        TazaColors.inkMutedDark,
        family,
        fallback,
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: TazaColors.surfaceDark,
        foregroundColor: TazaColors.inkDark,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: family,
          fontFamilyFallback: fallback,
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
        hintStyle: TextStyle(
          fontFamily: family,
          fontFamilyFallback: fallback,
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
          textStyle: TextStyle(
            fontFamily: family,
            fontFamilyFallback: fallback,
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
          textStyle: TextStyle(
            fontFamily: family,
            fontFamilyFallback: fallback,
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

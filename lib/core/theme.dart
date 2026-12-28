import 'package:flutter/material.dart';

/// 1:1 visual parity with SelfX Web POS (`/pos`) & Split-Screen Onboarding:
/// Electric Royal Indigo/Violet primary (`#5B3CF5` -> `#6D28D9`),
/// Soft Lavender canvas (`#F6F4FF`), crisp white cards (`#FFFFFF`),
/// Sky branch badges, Emerald OPEN/Popular pills, Amber Hold/Pending,
/// Rose Out-of-Stock/Void, and ultra-clean Light & Dark modes.
class PosTheme {
  static const Color heroPurple = Color(0xFF5B3CF5);
  static const Color heroPurpleDeep = Color(0xFF6D28D9);
  static const Color accent = Color(0xFF6366F1); // Indigo 500
  static const Color accentHover = Color(0xFF4F46E5); // Indigo 600
  static const Color accentViolet = Color(0xFF7C3AED); // Violet 600
  static const Color accentPurple = Color(0xFF8B5CF6); // Purple 500
  static const Color accentSoft = Color(0xFFEDE9FE); // Violet 100
  static const Color accentFaint = Color(0xFFF5F3FF); // Violet 50
  static const Color lavenderCanvas = Color(0xFFF6F4FF);

  static const Color sky = Color(0xFF0284C7);
  static const Color skyBg = Color(0xFFE0F2FE);
  static const Color skyBorder = Color(0xFFBAE6FD);

  static const Color emerald = Color(0xFF059669);
  static const Color emeraldBright = Color(0xFF10B981);
  static const Color emeraldBg = Color(0xFFECFDF5);
  static const Color emeraldBorder = Color(0xFFA7F3D0);

  static const Color orange = Color(0xFFEA580C);
  static const Color orangeBright = Color(0xFFF97316);

  static const Color amber = Color(0xFFD97706);
  static const Color amberLight = Color(0xFFF59E0B);
  static const Color amberBg = Color(0xFFFFFBEB);
  static const Color amberBorder = Color(0xFFFDE68A);

  static const Color rose = Color(0xFFE11D48);
  static const Color roseBg = Color(0xFFFFF1F2);
  static const Color roseBorder = Color(0xFFFECDD3);

  static const Color canvasLight = Color(0xFFF8FAFC);
  static const Color surfaceLight = Color(0xFFFFFFFF);
  static const Color surfaceMutedLight = Color(0xFFF4F6FA);
  static const Color borderLight = Color(0xFFE8ECF4);
  static const Color inkLight = Color(0xFF111827);
  static const Color inkMutedLight = Color(0xFF6B7280);

  static const Color canvasDark = Color(0xFF0B1120);
  static const Color surfaceDark = Color(0xFF151E31);
  static const Color surfaceMutedDark = Color(0xFF1E293B);
  static const Color borderDark = Color(0xFF2B384F);
  static const Color inkDark = Color(0xFFF8FAFC);
  static const Color inkMutedDark = Color(0xFF94A3B8);

  static const LinearGradient heroGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF5B3CF5), Color(0xFF6D28D9), Color(0xFF5429E0)],
  );

  static const LinearGradient brandGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF6D28D9), Color(0xFF7C3AED), Color(0xFF8B5CF6)],
  );

  static const LinearGradient drawerHeaderGradient = LinearGradient(
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
    colors: [Color(0xFF6D28D9), Color(0xFF8B5CF6)],
  );

  static const LinearGradient payGradient = LinearGradient(
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
    colors: [Color(0xFF6366F1), Color(0xFF7C3AED)],
  );

  static const LinearGradient holdGradient = LinearGradient(
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
    colors: [Color(0xFFF59E0B), Color(0xFFD97706)],
  );

  static const List<Color> categoryAvatarColors = [
    Color(0xFF00B843), // Green (O)
    Color(0xFFF59E0B), // Amber (D)
    Color(0xFF0EA5E9), // Sky (C)
    Color(0xFFF43F5E), // Rose (B)
    Color(0xFF8B5CF6), // Violet
    Color(0xFF14B8A6), // Teal
    Color(0xFFEA580C), // Orange
    Color(0xFF6366F1), // Indigo
  ];

  static Color avatarColorFor(String label) {
    var hash = 0;
    for (final c in label.codeUnits) {
      hash = (hash * 31 + c) & 0x7FFFFFFF;
    }
    return categoryAvatarColors[hash % categoryAvatarColors.length];
  }

  static ThemeData light() {
    final scheme = ColorScheme.fromSeed(
      seedColor: heroPurple,
      brightness: Brightness.light,
      primary: accentViolet,
      secondary: accent,
      surface: surfaceLight,
      error: rose,
    );
    return ThemeData(
      useMaterial3: true,
      fontFamily: 'PlusJakartaSans',
      brightness: Brightness.light,
      colorScheme: scheme,
      scaffoldBackgroundColor: canvasLight,
      cardColor: surfaceLight,
      dividerColor: borderLight,
      textTheme: const TextTheme(
        headlineMedium: TextStyle(
          fontWeight: FontWeight.w800,
          letterSpacing: -0.6,
          color: inkLight,
        ),
        titleLarge: TextStyle(
          fontWeight: FontWeight.w700,
          letterSpacing: -0.4,
          color: inkLight,
        ),
        titleMedium: TextStyle(
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
          color: inkLight,
        ),
        bodyMedium: TextStyle(
          fontWeight: FontWeight.w500,
          color: inkLight,
        ),
        bodySmall: TextStyle(
          fontWeight: FontWeight.w500,
          color: inkMutedLight,
        ),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: surfaceLight,
        foregroundColor: inkLight,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceMutedLight,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        hintStyle: const TextStyle(color: inkMutedLight, fontSize: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: borderLight),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: borderLight),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: accentViolet, width: 1.6),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: accentViolet,
          foregroundColor: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: inkLight,
          side: const BorderSide(color: borderLight),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 10,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: borderLight),
        ),
        titleTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 16,
          fontWeight: FontWeight.w800,
          color: inkLight,
        ),
        contentTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w500,
          color: inkMutedLight,
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 8,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: borderLight),
        ),
        textStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: inkLight,
        ),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: inkLight,
        ),
        menuStyle: MenuStyle(
          backgroundColor: const WidgetStatePropertyAll<Color>(surfaceLight),
          surfaceTintColor: const WidgetStatePropertyAll<Color>(Colors.transparent),
          elevation: const WidgetStatePropertyAll<double>(8),
          shape: WidgetStatePropertyAll<OutlinedBorder>(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: borderLight),
            ),
          ),
        ),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: surfaceLight,
        surfaceTintColor: Colors.transparent,
        elevation: 12,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: inkLight,
        contentTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: Colors.white,
        ),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }

  static ThemeData dark() {
    final scheme = ColorScheme.fromSeed(
      seedColor: heroPurple,
      brightness: Brightness.dark,
      primary: accentPurple,
      secondary: accent,
      surface: surfaceDark,
      error: rose,
    );
    return ThemeData(
      useMaterial3: true,
      fontFamily: 'PlusJakartaSans',
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: canvasDark,
      cardColor: surfaceDark,
      dividerColor: borderDark,
      textTheme: const TextTheme(
        headlineMedium: TextStyle(
          fontWeight: FontWeight.w800,
          letterSpacing: -0.6,
          color: inkDark,
        ),
        titleLarge: TextStyle(
          fontWeight: FontWeight.w700,
          letterSpacing: -0.4,
          color: inkDark,
        ),
        titleMedium: TextStyle(
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
          color: inkDark,
        ),
        bodyMedium: TextStyle(
          fontWeight: FontWeight.w500,
          color: inkDark,
        ),
        bodySmall: TextStyle(
          fontWeight: FontWeight.w500,
          color: inkMutedDark,
        ),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: surfaceDark,
        foregroundColor: inkDark,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceMutedDark,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        hintStyle: const TextStyle(color: inkMutedDark, fontSize: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: borderDark),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: borderDark),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: accentPurple, width: 1.6),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: accentViolet,
          foregroundColor: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: inkDark,
          side: const BorderSide(color: borderDark),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 12,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: borderDark),
        ),
        titleTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 16,
          fontWeight: FontWeight.w800,
          color: inkDark,
        ),
        contentTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w500,
          color: inkMutedDark,
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 10,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: borderDark),
        ),
        textStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: inkDark,
        ),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: inkDark,
        ),
        menuStyle: MenuStyle(
          backgroundColor: const WidgetStatePropertyAll<Color>(surfaceDark),
          surfaceTintColor: const WidgetStatePropertyAll<Color>(Colors.transparent),
          elevation: const WidgetStatePropertyAll<double>(10),
          shape: WidgetStatePropertyAll<OutlinedBorder>(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: borderDark),
            ),
          ),
        ),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: surfaceDark,
        surfaceTintColor: Colors.transparent,
        elevation: 14,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: surfaceMutedDark,
        contentTextStyle: const TextStyle(
          fontFamily: 'PlusJakartaSans',
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: inkDark,
        ),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: const BorderSide(color: borderDark),
        ),
      ),
    );
  }

  static bool isDark(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark;

  static Color surfaceOf(BuildContext context) =>
      isDark(context) ? surfaceDark : surfaceLight;

  static Color canvasOf(BuildContext context) =>
      isDark(context) ? canvasDark : canvasLight;

  static Color mutedSurfaceOf(BuildContext context) =>
      isDark(context) ? surfaceMutedDark : surfaceMutedLight;

  static Color borderOf(BuildContext context) =>
      isDark(context) ? borderDark : borderLight;

  static Color inkOf(BuildContext context) =>
      isDark(context) ? inkDark : inkLight;

  static Color mutedInkOf(BuildContext context) =>
      isDark(context) ? inkMutedDark : inkMutedLight;

  // Dark-mode-safe semantic banner backgrounds & borders
  static Color roseBgOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF321220) : roseBg;

  static Color roseBorderOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF7F1D3A) : roseBorder;

  static Color amberBgOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF2E210C) : amberBg;

  static Color amberBorderOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF78350F) : amberBorder;

  static Color emeraldBgOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF0A2A22) : emeraldBg;

  static Color emeraldBorderOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF065F46) : emeraldBorder;

  static Color skyBgOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF0B2538) : skyBg;

  static Color skyBorderOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF075985) : skyBorder;

  static Color accentFaintOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF1F1B3A) : accentFaint;

  static Color accentSoftOf(BuildContext context) =>
      isDark(context) ? const Color(0xFF3B2F70) : accentSoft;
}

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';

/// Single Branded Quick-Commerce Launch Splash Screen (Image 3 structure in
/// Taza burnt-orange brand tokens & 100% live backend state).
/// - Full-bleed rich Taza burnt-orange gradient (`#D45324 -> #C84B1F`)
/// - Top centered saved-address header rendered ONLY when `state.activeAddress != null`
/// - Centered bold white `128×128` brand emblem (active store logo or geometric
///   SelfX Pin-Bag vector mark) with spring scale-in animation (`0.82 -> 1.0`).
class TazaSplashScreen extends StatefulWidget {
  const TazaSplashScreen({super.key});

  @override
  State<TazaSplashScreen> createState() => _TazaSplashScreenState();
}

class _TazaSplashScreenState extends State<TazaSplashScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  late final Animation<double> _logoScale;
  late final Animation<double> _logoOpacity;
  late final Animation<double> _addressOpacity;
  late final Animation<double> _addressSlideY;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 520),
    );

    _logoScale = Tween<double>(begin: 0.82, end: 1.0).animate(
      CurvedAnimation(
        parent: _ctrl,
        curve: Curves.easeOutBack,
      ),
    );
    _logoOpacity = CurvedAnimation(
      parent: _ctrl,
      curve: const Interval(0.0, 0.65, curve: Curves.easeOutCubic),
    );
    _addressOpacity = CurvedAnimation(
      parent: _ctrl,
      curve: const Interval(0.15, 0.85, curve: Curves.easeOutCubic),
    );
    _addressSlideY = Tween<double>(begin: -14.0, end: 0.0).animate(
      CurvedAnimation(
        parent: _ctrl,
        curve: const Interval(0.15, 0.85, curve: Curves.easeOutCubic),
      ),
    );

    _ctrl.forward();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  IconData _iconForLabel(String label) {
    final lower = label.trim().toLowerCase();
    if (lower.contains('home')) return Icons.home_rounded;
    if (lower.contains('work') || lower.contains('office')) {
      return Icons.work_rounded;
    }
    return Icons.location_on_rounded;
  }

  String _headlineForAddress(Shopper? shopper, ShopperAddress address) {
    final shopperName = shopper?.name.trim() ?? '';
    if (shopperName.isNotEmpty) return shopperName;
    final recipient = address.recipientName?.trim() ?? '';
    if (recipient.isNotEmpty) return recipient;
    final label = address.label.trim();
    return label.isNotEmpty ? label : 'Saved Address';
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final address = state.activeAddress;
    final shopper = state.shopper;
    final activeStore = state.activeStore;
    final storeLogoUrl = activeStore?.logoUrl?.trim();
    final hasStoreLogo = storeLogoUrl != null && storeLogoUrl.isNotEmpty;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        key: const Key('taza_splash_screen'),
        backgroundColor: TazaColors.brandBurntOrange,
        body: Container(
          width: double.infinity,
          height: double.infinity,
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [
                Color(0xFFD45324),
                TazaColors.brandBurntOrange,
              ],
            ),
          ),
          child: SafeArea(
            child: AnimatedBuilder(
              animation: _ctrl,
              builder: (context, _) {
                return Column(
                  children: [
                    // Upper Zone: Saved Address Header (ONLY when activeAddress != null)
                    Expanded(
                      child: address != null
                          ? Align(
                              alignment: const Alignment(0, 0.25),
                              child: Opacity(
                                opacity: _addressOpacity.value,
                                child: Transform.translate(
                                  offset: Offset(0, _addressSlideY.value),
                                  child: Padding(
                                    key: const Key('taza_splash_address_header'),
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 32,
                                    ),
                                    child: Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Container(
                                          width: 46,
                                          height: 46,
                                          decoration: BoxDecoration(
                                            color: Colors.black
                                                .withValues(alpha: 0.18),
                                            borderRadius:
                                                BorderRadius.circular(13),
                                          ),
                                          alignment: Alignment.center,
                                          child: Icon(
                                            _iconForLabel(address.label),
                                            color: Colors.white,
                                            size: 24,
                                          ),
                                        ),
                                        const SizedBox(height: 10),
                                        Text(
                                          _headlineForAddress(shopper, address),
                                          key: const Key(
                                            'taza_splash_address_headline',
                                          ),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          textAlign: TextAlign.center,
                                          style: const TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontSize: 20,
                                            fontWeight: FontWeight.w800,
                                            letterSpacing: -0.35,
                                            color: Colors.white,
                                          ),
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          address.fullAddress,
                                          key: const Key(
                                            'taza_splash_address_line',
                                          ),
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          textAlign: TextAlign.center,
                                          style: TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontSize: 13.5,
                                            height: 1.38,
                                            fontWeight: FontWeight.w500,
                                            color: Colors.white
                                                .withValues(alpha: 0.88),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            )
                          : const SizedBox.shrink(),
                    ),

                    // Center Hero Brand Emblem (`128×128`)
                    Opacity(
                      opacity: _logoOpacity.value,
                      child: Transform.scale(
                        scale: _logoScale.value,
                        child: SizedBox(
                          key: const Key('taza_splash_logo'),
                          width: 128,
                          height: 128,
                          child: hasStoreLogo
                              ? Container(
                                  width: 128,
                                  height: 128,
                                  padding: const EdgeInsets.all(14),
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    shape: BoxShape.circle,
                                    boxShadow: [
                                      BoxShadow(
                                        color: Colors.black
                                            .withValues(alpha: 0.16),
                                        blurRadius: 24,
                                        offset: const Offset(0, 8),
                                      ),
                                    ],
                                  ),
                                  child: ClipOval(
                                    child: NetworkProductImage(
                                      imageUrl: storeLogoUrl,
                                      fit: BoxFit.contain,
                                      borderRadius: BorderRadius.circular(99),
                                      backgroundColor: Colors.white,
                                      fallbackIcon: Icons.shopping_bag_rounded,
                                    ),
                                  ),
                                )
                              : const CustomPaint(
                                  size: Size.square(128),
                                  painter: _SelfXPinBagMarkPainter(),
                                ),
                        ),
                      ),
                    ),

                    // Lower symmetrical spacer keeping emblem optically centered
                    const Expanded(child: SizedBox.shrink()),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

/// Custom bold white geometric quick-commerce Pin-Bag vector emblem for SelfX / Taza.
class _SelfXPinBagMarkPainter extends CustomPainter {
  const _SelfXPinBagMarkPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;

    // Layer so inner geometric bag cutout reveals the rich orange gradient underneath
    canvas.saveLayer(Offset.zero & size, Paint());

    // 1. Bold white location-pin teardrop silhouette
    final pinPath = Path()
      ..moveTo(w * 0.50, h * 0.04)
      ..cubicTo(w * 0.77, h * 0.04, w * 0.90, h * 0.22, w * 0.87, h * 0.44)
      ..cubicTo(w * 0.84, h * 0.63, w * 0.64, h * 0.81, w * 0.535, h * 0.935)
      ..quadraticBezierTo(w * 0.50, h * 0.975, w * 0.465, h * 0.935)
      ..cubicTo(w * 0.36, h * 0.81, w * 0.16, h * 0.63, w * 0.13, h * 0.44)
      ..cubicTo(w * 0.10, h * 0.22, w * 0.23, h * 0.04, w * 0.50, h * 0.04)
      ..close();

    canvas.drawPath(
      pinPath,
      Paint()
        ..color = Colors.white
        ..style = PaintingStyle.fill
        ..isAntiAlias = true,
    );

    // 2. Negative-space geometric shopping-bag handle + crisp bag body cutout
    final clearStroke = Paint()
      ..blendMode = BlendMode.clear
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.062
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..isAntiAlias = true;

    final clearFill = Paint()
      ..blendMode = BlendMode.clear
      ..style = PaintingStyle.fill
      ..isAntiAlias = true;

    // Arched bag handle
    final handleRect = Rect.fromCenter(
      center: Offset(w * 0.50, h * 0.305),
      width: w * 0.22,
      height: h * 0.19,
    );
    canvas.drawArc(handleRect, 3.1415926, 3.1415926, false, clearStroke);

    // Crisp rounded bag silhouette
    final bagRect = RRect.fromRectAndCorners(
      Rect.fromCenter(
        center: Offset(w * 0.50, h * 0.465),
        width: w * 0.39,
        height: h * 0.275,
      ),
      topLeft: Radius.circular(w * 0.05),
      topRight: Radius.circular(w * 0.05),
      bottomLeft: Radius.circular(w * 0.11),
      bottomRight: Radius.circular(w * 0.11),
    );
    canvas.drawRRect(bagRect, clearFill);

    // Subtle white inner express bolt accent inside the bag cutout
    final boltPath = Path()
      ..moveTo(w * 0.525, h * 0.375)
      ..lineTo(w * 0.435, h * 0.475)
      ..lineTo(w * 0.495, h * 0.475)
      ..lineTo(w * 0.475, h * 0.555)
      ..lineTo(w * 0.565, h * 0.455)
      ..lineTo(w * 0.505, h * 0.455)
      ..close();
    canvas.drawPath(
      boltPath,
      Paint()
        ..color = Colors.white
        ..style = PaintingStyle.fill
        ..isAntiAlias = true,
    );

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _SelfXPinBagMarkPainter oldDelegate) => false;
}

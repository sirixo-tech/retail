import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../core/theme.dart';
import 'common_widgets.dart';
import 'taza_animations.dart';

enum _TazaPastel { butter, mint, blush, linen }

enum _TazaGlyph {
  allBasket,
  winter,
  gifting,
  beauty,
  fruitsVeg,
  dairyEggs,
  bakery,
  attaRice,
  oilMasala,
  teaCoffee,
  coldDrinks,
  biscuits,
  snacks,
  personalCare,
  bathBody,
  hairCare,
  oralCare,
  cleaners,
  tissues,
  petCare,
  laundry,
  electronics,
  fashion,
  pharmacy,
  baby,
  stationery,
  generic,
}

/// Unified Taza Pastel-Square + `1.75px` Espresso Line-Art Category Tile
/// (matches Taza category grids and Web Storefront Default Theme).
class TazaCategoryTile extends StatelessWidget {
  const TazaCategoryTile({
    super.key,
    required this.name,
    this.imageUrl,
    this.showCategoryImages = true,
    this.onTap,
    this.compact = false,
  });

  final String name;
  final String? imageUrl;
  final bool showCategoryImages;
  final VoidCallback? onTap;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final hasPhoto =
        showCategoryImages && imageUrl != null && imageUrl!.trim().isNotEmpty;

    final tileArt = hasPhoto
        ? Container(
            decoration: BoxDecoration(
              color: taza.pedestal,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: taza.border.withValues(alpha: 0.6)),
            ),
            clipBehavior: Clip.antiAlias,
            child: NetworkProductImage(
              imageUrl: imageUrl,
              fit: BoxFit.cover,
              borderRadius: BorderRadius.circular(16),
              backgroundColor: taza.pedestal,
            ),
          )
        : TazaCategoryIcon(
            categoryName: name,
            borderRadius: 16,
          );

    return TazaPressableScale(
      enabled: onTap != null,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: LayoutBuilder(
          builder: (_, constraints) {
            final boundedHeight = constraints.hasBoundedHeight;
            return Column(
              mainAxisSize: boundedHeight ? MainAxisSize.max : MainAxisSize.min,
              children: [
                if (boundedHeight)
                  Expanded(
                    child: Center(
                      child: AspectRatio(
                        aspectRatio: 1,
                        child: tileArt,
                      ),
                    ),
                  )
                else
                  AspectRatio(
                    aspectRatio: 1,
                    child: tileArt,
                  ),
                SizedBox(height: compact ? 4 : 5),
                Text(
                  name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: compact ? 10.5 : 11.5,
                    fontWeight: FontWeight.w600,
                    height: 1.18,
                    color: taza.ink,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Renders either the 4-pastel rounded square + `1.75px` deep-espresso vector
/// line-art icon (`bare: false`), OR a crisp standalone `24×24` category icon
/// (`bare: true`) for the sticky horizontal Category Icon Bar (Image 3).
class TazaCategoryIcon extends StatelessWidget {
  const TazaCategoryIcon({
    super.key,
    required this.categoryName,
    this.size,
    this.borderRadius = 16,
    this.circular = false,
    this.bare = false,
    this.backgroundColor,
    this.strokeColor,
    this.accentColor,
    this.iconSize,
  });

  final String categoryName;
  final double? size;
  final double borderRadius;
  final bool circular;
  final bool bare;
  final Color? backgroundColor;
  final Color? strokeColor;
  final Color? accentColor;
  final double? iconSize;

  static (_TazaPastel, _TazaGlyph) _classify(String raw) {
    final s = raw.trim().toLowerCase();
    if (s == 'all' || s == 'all items' || s == 'all categories') {
      return (_TazaPastel.butter, _TazaGlyph.allBasket);
    }
    if (s.contains('winter') ||
        s.contains('cold') && s.contains('care') ||
        s.contains('season') ||
        s.contains('frozen') ||
        s.contains('ice')) {
      return (_TazaPastel.linen, _TazaGlyph.winter);
    }
    if (s.contains('gift') ||
        s.contains('festiv') ||
        s.contains('party') ||
        s.contains('hamper') ||
        s.contains('celebrat')) {
      return (_TazaPastel.blush, _TazaGlyph.gifting);
    }
    if (s.contains('beauty') ||
        s.contains('makeup') ||
        s.contains('cosmetic') ||
        s.contains('glam')) {
      return (_TazaPastel.blush, _TazaGlyph.beauty);
    }
    if (s.contains('fruit') ||
        s.contains('veg') ||
        s.contains('fresh') ||
        s.contains('organic') ||
        s.contains('produce')) {
      return (_TazaPastel.mint, _TazaGlyph.fruitsVeg);
    }
    if (s.contains('dairy') ||
        s.contains('milk') ||
        s.contains('egg') ||
        s.contains('paneer') ||
        s.contains('curd') ||
        s.contains('butter')) {
      return (_TazaPastel.butter, _TazaGlyph.dairyEggs);
    }
    if (s.contains('bread') ||
        s.contains('bak') ||
        s.contains('cake') ||
        s.contains('pastry')) {
      return (_TazaPastel.butter, _TazaGlyph.bakery);
    }
    if (s.contains('atta') ||
        s.contains('rice') ||
        s.contains('grain') ||
        s.contains('dal') ||
        s.contains('pulse') ||
        s.contains('flour')) {
      return (_TazaPastel.butter, _TazaGlyph.attaRice);
    }
    if (s.contains('oil') ||
        s.contains('masala') ||
        s.contains('spice') ||
        s.contains('ghee') ||
        s.contains('sauce') ||
        s.contains('condiment')) {
      return (_TazaPastel.butter, _TazaGlyph.oilMasala);
    }
    if (s.contains('tea') ||
        s.contains('coffee') ||
        s.contains('brew') ||
        s.contains('cafe')) {
      return (_TazaPastel.mint, _TazaGlyph.teaCoffee);
    }
    if (s.contains('drink') ||
        s.contains('juice') ||
        s.contains('soda') ||
        s.contains('water') ||
        s.contains('bev')) {
      return (_TazaPastel.blush, _TazaGlyph.coldDrinks);
    }
    if (s.contains('biscuit') ||
        s.contains('cookie') ||
        s.contains('sweet') ||
        s.contains('choc') ||
        s.contains('dessert')) {
      return (_TazaPastel.butter, _TazaGlyph.biscuits);
    }
    if (s.contains('snack') ||
        s.contains('chip') ||
        s.contains('crisp') ||
        s.contains('namkeen') ||
        s.contains('munch')) {
      return (_TazaPastel.blush, _TazaGlyph.snacks);
    }
    if (s.contains('oral') || s.contains('tooth') || s.contains('dental')) {
      return (_TazaPastel.mint, _TazaGlyph.oralCare);
    }
    if (s.contains('bath') ||
        s.contains('soap') ||
        s.contains('body') ||
        s.contains('wash')) {
      return (_TazaPastel.blush, _TazaGlyph.bathBody);
    }
    if (s.contains('hair') || s.contains('shampoo')) {
      return (_TazaPastel.linen, _TazaGlyph.hairCare);
    }
    if (s.contains('baby') || s.contains('diaper') || s.contains('infant') || s.contains('kid')) {
      return (_TazaPastel.butter, _TazaGlyph.baby);
    }
    if (s.contains('stationer') ||
        s.contains('book') ||
        s.contains('office') ||
        s.contains('pen') ||
        s.contains('school')) {
      return (_TazaPastel.linen, _TazaGlyph.stationery);
    }
    if (s.contains('skin') || s.contains('personal') || s.contains('care')) {
      return (_TazaPastel.blush, _TazaGlyph.personalCare);
    }
    if (s.contains('tissue') ||
        s.contains('foil') ||
        s.contains('paper') ||
        s.contains('wrap') ||
        s.contains('box')) {
      return (_TazaPastel.butter, _TazaGlyph.tissues);
    }
    if (s.contains('pet') || s.contains('dog') || s.contains('cat')) {
      return (_TazaPastel.blush, _TazaGlyph.petCare);
    }
    if (s.contains('laundry') || s.contains('detergent')) {
      return (_TazaPastel.linen, _TazaGlyph.laundry);
    }
    if (s.contains('clean') ||
        s.contains('home') ||
        s.contains('house') ||
        s.contains('kitchen')) {
      return (_TazaPastel.linen, _TazaGlyph.cleaners);
    }
    if (s.contains('electr') ||
        s.contains('mobile') ||
        s.contains('tech') ||
        s.contains('gadget') ||
        s.contains('audio') ||
        s.contains('appliance')) {
      return (_TazaPastel.linen, _TazaGlyph.electronics);
    }
    if (s.contains('fashion') ||
        s.contains('apparel') ||
        s.contains('cloth') ||
        s.contains('wear')) {
      return (_TazaPastel.blush, _TazaGlyph.fashion);
    }
    if (s.contains('pharm') ||
        s.contains('med') ||
        s.contains('health') ||
        s.contains('wellness')) {
      return (_TazaPastel.mint, _TazaGlyph.pharmacy);
    }
    final hash = s.codeUnits.fold<int>(0, (acc, c) => acc + c) % 4;
    final pastel = _TazaPastel.values[hash];
    return (pastel, _TazaGlyph.generic);
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final (pastel, glyph) = _classify(categoryName);

    if (bare) {
      final dim = iconSize ?? size ?? 24.0;
      return SizedBox(
        width: dim,
        height: dim,
        child: CustomPaint(
          size: Size.square(dim),
          painter: _TazaLineArtPainter(
            glyph: glyph,
            strokeColor: strokeColor ?? taza.ink,
            accentColor: accentColor ?? TazaColors.warmGold,
          ),
        ),
      );
    }

    final bg = backgroundColor ??
        switch (pastel) {
          _TazaPastel.butter => taza.pastelButter,
          _TazaPastel.mint => taza.pastelMint,
          _TazaPastel.blush => taza.pastelBlush,
          _TazaPastel.linen => taza.pastelLinen,
        };

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: bg,
        shape: circular ? BoxShape.circle : BoxShape.rectangle,
        borderRadius: circular ? null : BorderRadius.circular(borderRadius),
      ),
      alignment: Alignment.center,
      child: LayoutBuilder(
        builder: (_, constraints) {
          final dim = iconSize ??
              (constraints.biggest.shortestSide * 0.44).clamp(18.0, 34.0);
          return CustomPaint(
            size: Size.square(dim),
            painter: _TazaLineArtPainter(
              glyph: glyph,
              strokeColor: strokeColor ?? taza.ink,
              accentColor: accentColor ?? TazaColors.warmGold,
            ),
          );
        },
      ),
    );
  }
}

class _TazaLineArtPainter extends CustomPainter {
  const _TazaLineArtPainter({
    required this.glyph,
    required this.strokeColor,
    required this.accentColor,
  });

  final _TazaGlyph glyph;
  final Color strokeColor;
  final Color accentColor;

  @override
  void paint(Canvas canvas, Size size) {
    final sx = size.width / 24.0;
    final sy = size.height / 24.0;
    canvas.scale(sx, sy);

    final stroke = Paint()
      ..color = strokeColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.75
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final fill = Paint()
      ..color = strokeColor
      ..style = PaintingStyle.fill;

    final accentFill = Paint()
      ..color = accentColor
      ..style = PaintingStyle.fill;

    switch (glyph) {
      case _TazaGlyph.allBasket:
        // Signature filled espresso grocery basket with 2 warm amber/orange bottles peeking out (Image 3!)
        final leftBottle = RRect.fromRectAndCorners(
          const Rect.fromLTWH(6.8, 5.2, 4.2, 6.2),
          topLeft: const Radius.circular(2.1),
          topRight: const Radius.circular(2.1),
        );
        canvas.drawRRect(leftBottle, accentFill);
        canvas.drawRRect(leftBottle, stroke);

        final rightBottle = Path()
          ..moveTo(13.8, 4.0)
          ..lineTo(15.8, 4.0)
          ..lineTo(15.8, 5.6)
          ..lineTo(17.2, 7.2)
          ..lineTo(17.2, 11.4)
          ..lineTo(12.4, 11.4)
          ..lineTo(12.4, 7.2)
          ..lineTo(13.8, 5.6)
          ..close();
        canvas.drawPath(rightBottle, accentFill);
        canvas.drawPath(rightBottle, stroke);

        final basket = RRect.fromRectAndCorners(
          const Rect.fromLTWH(3.8, 10.6, 16.4, 9.4),
          topLeft: const Radius.circular(2.6),
          topRight: const Radius.circular(2.6),
          bottomLeft: const Radius.circular(5.2),
          bottomRight: const Radius.circular(5.2),
        );
        canvas.drawRRect(basket, fill);
        canvas.drawRRect(basket, stroke);

      case _TazaGlyph.winter:
        // Crisp 6-pointed geometric snowflake (Image 3!)
        const cx = 12.0;
        const cy = 12.0;
        const r = 8.2;
        for (var i = 0; i < 6; i++) {
          final angle = (i * math.pi) / 3.0;
          final dx = math.cos(angle);
          final dy = math.sin(angle);
          canvas.drawLine(
            const Offset(cx, cy),
            Offset(cx + dx * r, cy + dy * r),
            stroke,
          );
          // Small V branches at 62% of arm length
          final bx = cx + dx * (r * 0.62);
          final by = cy + dy * (r * 0.62);
          for (final side in [-1.0, 1.0]) {
            final branchAngle = angle + side * 0.65;
            canvas.drawLine(
              Offset(bx, by),
              Offset(
                bx + math.cos(branchAngle) * 2.5,
                by + math.sin(branchAngle) * 2.5,
              ),
              stroke,
            );
          }
        }

      case _TazaGlyph.gifting:
        // Crisp gift box with twin bow loops & ribbon (Image 3!)
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(4.2, 8.2, 15.6, 3.6),
            const Radius.circular(1.4),
          ),
          stroke,
        );
        canvas.drawRRect(
          RRect.fromRectAndCorners(
            const Rect.fromLTWH(5.4, 11.8, 13.2, 8.2),
            bottomLeft: const Radius.circular(2.2),
            bottomRight: const Radius.circular(2.2),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(12, 8.2), const Offset(12, 20.0), stroke);
        // Left & right ribbon loops
        canvas.drawPath(
          Path()
            ..moveTo(12, 8.2)
            ..cubicTo(9.2, 4.4, 6.2, 5.2, 7.6, 8.2),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(12, 8.2)
            ..cubicTo(14.8, 4.4, 17.8, 5.2, 16.4, 8.2),
          stroke,
        );

      case _TazaGlyph.beauty:
        // Crisp lipstick + makeup brush duo (Image 3!)
        // Left lipstick
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(5.2, 13.4, 4.6, 6.6),
            const Radius.circular(1.2),
          ),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(6.0, 13.4)
            ..lineTo(6.0, 7.2)
            ..lineTo(9.0, 5.2)
            ..lineTo(9.0, 13.4),
          stroke,
        );
        // Right brush
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(14.6, 11.2, 2.8, 8.8),
            const Radius.circular(1.2),
          ),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(13.2, 5.2)
            ..lineTo(18.8, 5.2)
            ..lineTo(17.6, 11.2)
            ..lineTo(14.4, 11.2)
            ..close(),
          stroke,
        );

      case _TazaGlyph.fruitsVeg:
        // Crisp apple / fruit silhouette with leaf
        canvas.drawPath(
          Path()
            ..moveTo(12, 8)
            ..cubicTo(8.5, 6.5, 4.5, 9, 5, 13.8)
            ..cubicTo(5.4, 18.2, 8.6, 20.5, 11, 20)
            ..quadraticBezierTo(12, 19.6, 13, 20)
            ..cubicTo(15.4, 20.5, 18.6, 18.2, 19, 13.8)
            ..cubicTo(19.5, 9, 15.5, 6.5, 12, 8),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(12, 7.8)
            ..quadraticBezierTo(12.2, 4.2, 15.2, 3.5),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(12.4, 6.4)
            ..quadraticBezierTo(15.8, 5.2, 16.5, 7.4)
            ..quadraticBezierTo(14.0, 8.0, 12.4, 6.4),
          stroke,
        );

      case _TazaGlyph.dairyEggs:
        // Milk carton outline
        canvas.drawPath(
          Path()
            ..moveTo(7, 9)
            ..lineTo(9.2, 5.5)
            ..lineTo(14.8, 5.5)
            ..lineTo(17, 9)
            ..lineTo(17, 20)
            ..lineTo(7, 20)
            ..close(),
          stroke,
        );
        canvas.drawLine(const Offset(9.2, 5.5), const Offset(9.2, 3.5), stroke);
        canvas.drawLine(const Offset(14.8, 5.5), const Offset(14.8, 3.5), stroke);
        canvas.drawLine(const Offset(9.2, 3.5), const Offset(14.8, 3.5), stroke);
        canvas.drawLine(const Offset(7, 11), const Offset(17, 11), stroke);

      case _TazaGlyph.bakery:
        // Loaf of bread
        canvas.drawPath(
          Path()
            ..moveTo(5, 12)
            ..cubicTo(4, 7.5, 8, 5, 12, 5)
            ..cubicTo(16, 5, 20, 7.5, 19, 12)
            ..lineTo(18.5, 19)
            ..lineTo(5.5, 19)
            ..close(),
          stroke,
        );
        canvas.drawLine(const Offset(9, 8.5), const Offset(11, 10.5), stroke);
        canvas.drawLine(const Offset(13, 8.5), const Offset(15, 10.5), stroke);

      case _TazaGlyph.attaRice:
        // Grain bowl
        canvas.drawPath(
          Path()
            ..moveTo(5, 12)
            ..quadraticBezierTo(5, 19.5, 12, 19.5)
            ..quadraticBezierTo(19, 19.5, 19, 12)
            ..close(),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(6.5, 12)
            ..quadraticBezierTo(12, 7.2, 17.5, 12),
          stroke,
        );
        canvas.drawLine(const Offset(9, 19.5), const Offset(15, 19.5), stroke);

      case _TazaGlyph.oilMasala:
        // Ladle with aromatic steam
        canvas.drawPath(
          Path()
            ..moveTo(5.5, 14)
            ..quadraticBezierTo(5.5, 19, 10.5, 19)
            ..quadraticBezierTo(15.5, 19, 15.5, 14)
            ..close(),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(15.5, 14)
            ..lineTo(17.5, 6)
            ..quadraticBezierTo(18.2, 4.5, 19.8, 5.2),
          stroke,
        );
        for (final x in [8.2, 10.6, 13.0]) {
          canvas.drawPath(
            Path()
              ..moveTo(x, 11.2)
              ..quadraticBezierTo(x - 0.8, 9.6, x, 8.2),
            stroke,
          );
        }

      case _TazaGlyph.teaCoffee:
        // Espresso cup on saucer
        canvas.drawPath(
          Path()
            ..moveTo(6.5, 7.5)
            ..lineTo(15.5, 7.5)
            ..lineTo(15.5, 13)
            ..quadraticBezierTo(15.5, 16.5, 11, 16.5)
            ..quadraticBezierTo(6.5, 16.5, 6.5, 13)
            ..close(),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(15.5, 9)
            ..quadraticBezierTo(19, 9, 19, 11.5)
            ..quadraticBezierTo(19, 14, 15.5, 14),
          stroke,
        );
        canvas.drawLine(const Offset(5.5, 19), const Offset(17.5, 19), stroke);

      case _TazaGlyph.coldDrinks:
        // Chilled glass with water drop
        canvas.drawPath(
          Path()
            ..moveTo(7.5, 5.5)
            ..lineTo(16.5, 5.5)
            ..lineTo(15.2, 19.5)
            ..lineTo(8.8, 19.5)
            ..close(),
          stroke,
        );
        canvas.drawLine(const Offset(8.1, 9.5), const Offset(15.9, 9.5), stroke);
        canvas.drawPath(
          Path()
            ..moveTo(12, 11.8)
            ..quadraticBezierTo(14, 14.5, 12, 16.2)
            ..quadraticBezierTo(10, 14.5, 12, 11.8),
          stroke,
        );

      case _TazaGlyph.biscuits:
        // Bitten cookie with chocolate chips
        canvas.drawPath(
          Path()
            ..moveTo(15.5, 5.5)
            ..arcToPoint(
              const Offset(19.2, 10.2),
              radius: const Radius.circular(3.5),
              clockwise: false,
            )
            ..arcToPoint(
              const Offset(15.5, 5.5),
              radius: const Radius.circular(7.8),
              largeArc: true,
              clockwise: true,
            ),
          stroke,
        );
        canvas.drawCircle(const Offset(9.5, 10.5), 1.0, fill);
        canvas.drawCircle(const Offset(10.5, 15.2), 1.0, fill);
        canvas.drawCircle(const Offset(14.5, 14.0), 1.0, fill);

      case _TazaGlyph.snacks:
        // Chips packet
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(6.5, 5.5, 11, 13.5),
            const Radius.circular(2.5),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(6.5, 9), const Offset(17.5, 9), stroke);
        canvas.drawCircle(const Offset(12, 13.8), 2.3, stroke);

      case _TazaGlyph.personalCare:
        // Lotus / botanical petals
        canvas.drawPath(
          Path()
            ..moveTo(12, 18.5)
            ..cubicTo(9, 14.5, 9.2, 8.5, 12, 5.5)
            ..cubicTo(14.8, 8.5, 15, 14.5, 12, 18.5),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(12, 18.5)
            ..cubicTo(7.5, 17.5, 5, 13.8, 6.2, 10)
            ..cubicTo(8.8, 10.8, 10.8, 14, 12, 18.5),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(12, 18.5)
            ..cubicTo(16.5, 17.5, 19, 13.8, 17.8, 10)
            ..cubicTo(15.2, 10.8, 13.2, 14, 12, 18.5),
          stroke,
        );

      case _TazaGlyph.bathBody:
        // Soapy hand with bubbles
        canvas.drawPath(
          Path()
            ..moveTo(5.5, 14.5)
            ..lineTo(14.5, 14.5)
            ..quadraticBezierTo(18.5, 14.5, 18.5, 17)
            ..quadraticBezierTo(18.5, 19, 14.5, 19)
            ..lineTo(6.5, 19)
            ..quadraticBezierTo(5.5, 19, 5.5, 17.5)
            ..close(),
          stroke,
        );
        canvas.drawCircle(const Offset(10, 10.5), 1.6, stroke);
        canvas.drawCircle(const Offset(14.2, 9.2), 2.0, stroke);
        canvas.drawCircle(const Offset(13.2, 6.0), 0.9, fill);

      case _TazaGlyph.hairCare:
        // Hair & wellness silhouette
        canvas.drawCircle(const Offset(11.5, 13), 6.2, stroke);
        canvas.drawPath(
          Path()
            ..moveTo(6.2, 11.5)
            ..quadraticBezierTo(10.5, 11, 14, 7.6),
          stroke,
        );
        canvas.drawCircle(const Offset(9.5, 13.5), 0.85, fill);
        canvas.drawCircle(const Offset(13.5, 13.5), 0.85, fill);
        canvas.drawPath(
          Path()
            ..moveTo(10, 16)
            ..quadraticBezierTo(11.5, 17.2, 13, 16),
          stroke,
        );
        canvas.drawLine(const Offset(18, 5.5), const Offset(18, 9.5), stroke);
        canvas.drawLine(const Offset(16, 7.5), const Offset(20, 7.5), stroke);

      case _TazaGlyph.oralCare:
        // Tooth silhouette
        canvas.drawPath(
          Path()
            ..moveTo(8.5, 6)
            ..cubicTo(6, 6, 5.5, 9.5, 6.5, 13)
            ..lineTo(7.8, 19)
            ..quadraticBezierTo(8.5, 20, 9.6, 18.5)
            ..lineTo(11.2, 15.2)
            ..quadraticBezierTo(12, 14.2, 12.8, 15.2)
            ..lineTo(14.4, 18.5)
            ..quadraticBezierTo(15.5, 20, 16.2, 19)
            ..lineTo(17.5, 13)
            ..cubicTo(18.5, 9.5, 18, 6, 15.5, 6)
            ..quadraticBezierTo(13.5, 6, 12, 7.4)
            ..quadraticBezierTo(10.5, 6, 8.5, 6),
          stroke,
        );

      case _TazaGlyph.cleaners:
        // Household sweeper
        canvas.drawPath(
          Path()
            ..moveTo(10.8, 5)
            ..lineTo(13.2, 5)
            ..lineTo(13.2, 11)
            ..lineTo(17, 12.2)
            ..lineTo(18, 19)
            ..lineTo(6, 19)
            ..lineTo(7, 12.2)
            ..lineTo(10.8, 11)
            ..close(),
          stroke,
        );
        canvas.drawLine(const Offset(9.5, 15.5), const Offset(9.5, 19), stroke);
        canvas.drawLine(const Offset(12, 15.5), const Offset(12, 19), stroke);
        canvas.drawLine(const Offset(14.5, 15.5), const Offset(14.5, 19), stroke);

      case _TazaGlyph.tissues:
        // Tissue box
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(5.5, 7.5, 13, 11.5),
            const Radius.circular(2.2),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(5.5, 11.5), const Offset(18.5, 11.5), stroke);
        canvas.drawLine(const Offset(10, 14.5), const Offset(14, 14.5), stroke);

      case _TazaGlyph.petCare:
        // Paw print
        canvas.drawPath(
          Path()
            ..moveTo(8.5, 16.5)
            ..cubicTo(7.5, 13.5, 10, 11.5, 12, 11.5)
            ..cubicTo(14, 11.5, 16.5, 13.5, 15.5, 16.5)
            ..cubicTo(14.8, 18.4, 13, 17.5, 12, 17.5)
            ..cubicTo(11, 17.5, 9.2, 18.4, 8.5, 16.5),
          fill,
        );
        canvas.drawCircle(const Offset(7.2, 11.2), 1.6, fill);
        canvas.drawCircle(const Offset(10.2, 8.2), 1.6, fill);
        canvas.drawCircle(const Offset(13.8, 8.2), 1.6, fill);
        canvas.drawCircle(const Offset(16.8, 11.2), 1.6, fill);

      case _TazaGlyph.laundry:
        // Detergent bottle
        canvas.drawPath(
          Path()
            ..moveTo(9, 5)
            ..lineTo(13, 5)
            ..lineTo(13, 8)
            ..lineTo(17, 10.5)
            ..lineTo(17, 19.5)
            ..lineTo(7, 19.5)
            ..lineTo(7, 9.5)
            ..lineTo(9, 8)
            ..close(),
          stroke,
        );
        canvas.drawCircle(const Offset(12, 14.5), 2.1, stroke);

      case _TazaGlyph.electronics:
        // Crisp over-ear headphones (Image 3!)
        canvas.drawPath(
          Path()
            ..moveTo(5.2, 14.5)
            ..lineTo(5.2, 11.8)
            ..arcToPoint(
              const Offset(18.8, 11.8),
              radius: const Radius.circular(6.8),
              clockwise: true,
            )
            ..lineTo(18.8, 14.5),
          stroke,
        );
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(5.2, 13.2, 3.6, 6.2),
            const Radius.circular(1.8),
          ),
          stroke,
        );
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(15.2, 13.2, 3.6, 6.2),
            const Radius.circular(1.8),
          ),
          stroke,
        );

      case _TazaGlyph.fashion:
        // T-shirt outline
        canvas.drawPath(
          Path()
            ..moveTo(8.5, 5.5)
            ..quadraticBezierTo(12, 8, 15.5, 5.5)
            ..lineTo(19.5, 8.5)
            ..lineTo(17.5, 12)
            ..lineTo(15.5, 11)
            ..lineTo(15.5, 19.5)
            ..lineTo(8.5, 19.5)
            ..lineTo(8.5, 11)
            ..lineTo(6.5, 12)
            ..lineTo(4.5, 8.5)
            ..close(),
          stroke,
        );

      case _TazaGlyph.pharmacy:
        // Plus health kit
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(5, 7, 14, 12),
            const Radius.circular(2.5),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(12, 10), const Offset(12, 16), stroke);
        canvas.drawLine(const Offset(9, 13), const Offset(15, 13), stroke);

      case _TazaGlyph.baby:
        // Baby feeding bottle
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(8.0, 9.2, 8.0, 10.6),
            const Radius.circular(2.4),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(7.2, 9.2), const Offset(16.8, 9.2), stroke);
        canvas.drawPath(
          Path()
            ..moveTo(9.8, 9.2)
            ..lineTo(10.5, 5.5)
            ..quadraticBezierTo(12, 4.0, 13.5, 5.5)
            ..lineTo(14.2, 9.2),
          stroke,
        );
        canvas.drawLine(const Offset(10.5, 13.0), const Offset(13.0, 13.0), stroke);
        canvas.drawLine(const Offset(10.5, 16.0), const Offset(12.2, 16.0), stroke);

      case _TazaGlyph.stationery:
        // Notebook & pencil
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTWH(5.5, 4.8, 12.5, 14.8),
            const Radius.circular(2.0),
          ),
          stroke,
        );
        canvas.drawLine(const Offset(9.0, 4.8), const Offset(9.0, 19.6), stroke);
        canvas.drawLine(const Offset(11.4, 9.2), const Offset(15.4, 9.2), stroke);
        canvas.drawLine(const Offset(11.4, 12.6), const Offset(15.4, 12.6), stroke);

      case _TazaGlyph.generic:
        // Crisp shopping basket
        canvas.drawPath(
          Path()
            ..moveTo(5.5, 10.5)
            ..lineTo(18.5, 10.5)
            ..lineTo(17, 19)
            ..lineTo(7, 19)
            ..close(),
          stroke,
        );
        canvas.drawPath(
          Path()
            ..moveTo(9, 10.5)
            ..lineTo(10.8, 6)
            ..moveTo(15, 10.5)
            ..lineTo(13.2, 6),
          stroke,
        );
    }
  }

  @override
  bool shouldRepaint(covariant _TazaLineArtPainter oldDelegate) =>
      oldDelegate.glyph != glyph ||
      oldDelegate.strokeColor != strokeColor ||
      oldDelegate.accentColor != accentColor;
}

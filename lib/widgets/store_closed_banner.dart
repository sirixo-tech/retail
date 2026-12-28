import 'package:flutter/material.dart';
import '../core/models.dart';
import '../core/theme.dart';

/// Zepto / Blinkit-inspired closed operational hours banner in the Taza
/// quick-commerce palette (deep espresso / warm slate surface, burnt-orange &
/// amber moon/clock badge, bold "Currently Closed", `nextOpenLabel` pill,
/// operating hours badge, and friendly subtext).
class StoreClosedBanner extends StatelessWidget {
  const StoreClosedBanner({
    super.key,
    required this.store,
    this.nextOpenLabel,
    this.hoursLabel,
    this.closedMessage,
    this.allowScheduledOrdersWhenClosed,
    this.selectedSlotLabel,
    this.onScheduleTap,
    this.compact = false,
  });

  final MarketplaceStore store;
  final String? nextOpenLabel;
  final String? hoursLabel;
  final String? closedMessage;
  final bool? allowScheduledOrdersWhenClosed;
  final String? selectedSlotLabel;
  final VoidCallback? onScheduleTap;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final effectiveNextOpen = (nextOpenLabel ?? store.nextOpenLabel)?.trim();
    final effectiveHours = (hoursLabel ?? store.hoursLabel)?.trim();
    final effectiveAllowScheduled =
        allowScheduledOrdersWhenClosed ?? store.allowScheduledOrdersWhenClosed;
    final rawMessage = (closedMessage ?? store.closedMessage)?.trim();
    final hasScheduledSlot =
        effectiveAllowScheduled && (selectedSlotLabel?.trim().isNotEmpty ?? false);

    final subtext = hasScheduledSlot
        ? 'Scheduled for ${selectedSlotLabel!.trim()} — your order is locked in for when we open.'
        : (rawMessage != null && rawMessage.isNotEmpty)
            ? rawMessage
            : (effectiveAllowScheduled
                ? 'Store is resting right now — pick a delivery slot to schedule your order ahead.'
                : 'Browse the catalog freely and place your order as soon as we reopen.');

    final surfaceColors = taza.isDark
        ? const [Color(0xFF1D2129), Color(0xFF14171D)]
        : const [Color(0xFF181B20), Color(0xFF262B34)];

    return Container(
      width: double.infinity,
      padding: EdgeInsets.all(compact ? 12 : 14),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: surfaceColors,
        ),
        borderRadius: BorderRadius.circular(compact ? 14 : 16),
        border: Border.all(
          color: TazaColors.warmGold.withValues(alpha: 0.36),
          width: 1,
        ),
        boxShadow: [
          BoxShadow(
            color: TazaColors.inkEspresso.withValues(
              alpha: taza.isDark ? 0.32 : 0.14,
            ),
            blurRadius: 14,
            offset: const Offset(0, 5),
          ),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Crisp burnt-orange / amber moon & clock badge
          Container(
            width: compact ? 38 : 42,
            height: compact ? 38 : 42,
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  TazaColors.brandBurntOrange,
                  TazaColors.warmGold,
                ],
              ),
              borderRadius: BorderRadius.circular(12),
              boxShadow: [
                BoxShadow(
                  color: TazaColors.brandBurntOrange.withValues(alpha: 0.35),
                  blurRadius: 8,
                  offset: const Offset(0, 2),
                ),
              ],
            ),
            alignment: Alignment.center,
            child: Icon(
              hasScheduledSlot
                  ? Icons.event_available_rounded
                  : Icons.nights_stay_rounded,
              color: Colors.white,
              size: compact ? 20 : 22,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      'Currently Closed',
                      style: TazaType.sectionTitle(
                        size: compact ? 14 : 15,
                        color: const Color(0xFFFFF8F2),
                      ),
                    ),
                    if (effectiveNextOpen != null &&
                        effectiveNextOpen.isNotEmpty)
                      Container(
                        key: const Key('store_closed_next_open_pill'),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: TazaColors.brandBurntOrange.withValues(
                            alpha: 0.28,
                          ),
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(
                            color: TazaColors.warmGold.withValues(alpha: 0.55),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.schedule_rounded,
                              size: 12,
                              color: Color(0xFFFAD07A),
                            ),
                            const SizedBox(width: 4),
                            Text(
                              effectiveNextOpen,
                              style: TazaType.badge(
                                size: 10.5,
                                color: const Color(0xFFFFE7B8),
                                weight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (effectiveHours != null && effectiveHours.isNotEmpty)
                      Container(
                        key: const Key('store_closed_hours_pill'),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.10),
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.16),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.access_time_rounded,
                              size: 11.5,
                              color: Color(0xFFE6D7CC),
                            ),
                            const SizedBox(width: 4),
                            Text(
                              effectiveHours,
                              style: TazaType.eta(
                                size: 10.5,
                                color: const Color(0xFFF3E9E0),
                                weight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 5),
                Text(
                  subtext,
                  maxLines: compact ? 2 : 3,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: compact ? 11.5 : 12.2,
                    height: 1.35,
                    fontWeight: FontWeight.w500,
                    color: hasScheduledSlot
                        ? TazaColors.mintTextDark
                        : const Color(0xFFE4D6CA),
                  ),
                ),
                if (effectiveAllowScheduled &&
                    !hasScheduledSlot &&
                    onScheduleTap != null) ...[
                  const SizedBox(height: 8),
                  InkWell(
                    key: const Key('store_closed_schedule_cta'),
                    onTap: onScheduleTap,
                    borderRadius: BorderRadius.circular(99),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 11,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: TazaColors.brandBurntOrange,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(
                            Icons.calendar_today_rounded,
                            size: 12,
                            color: Colors.white,
                          ),
                          const SizedBox(width: 5),
                          Text(
                            'Schedule a delivery slot',
                            style: TextStyle(
                              fontFamily: AppTheme.fontFamily,
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: Colors.white,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

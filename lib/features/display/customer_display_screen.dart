import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../../core/formatters.dart';
import '../../core/theme.dart';
import '../../services/cfd_service.dart';

/// Exact 1:1 Replica of SelfX Web Customer-Facing Secondary Display (`/customer-display`):
///  - Dark Slate `#0F172A` / `#020617` high-contrast customer monitor layout
///  - Top header with uploaded Store Logo + Store Name + Customer badge + optional Back/Close control
///  - Left split: Real-time scanned items table (`ITEM DESCRIPTION | QTY | PRICE | TOTAL`) or Idle Welcome screen
///  - Right split (420px):
///      • Idle / Scanning -> Billing Overview card
///      • Payment -> Live Backend Dynamic UPI QR (`qr_flutter`) ONLY when real gateway QR is active, or Awaiting Payment card
///      • Completed -> Emerald Payment Successful card with Invoice # & Change Due
///      • Bottom Running Totals: Subtotal, Savings / Discount, Taxes (GST), Tip, and large Emerald Amount Payable
class CustomerDisplayScreen extends StatefulWidget {
  final VoidCallback? onClose;
  final bool standalone;

  const CustomerDisplayScreen({
    super.key,
    this.onClose,
    this.standalone = false,
  });

  @override
  State<CustomerDisplayScreen> createState() => _CustomerDisplayScreenState();
}

class _CustomerDisplayScreenState extends State<CustomerDisplayScreen> {
  @override
  void initState() {
    super.initState();
    PosCfdService.instance.startListening();
    PosCfdService.instance.markInAppActive(true);
  }

  @override
  void dispose() {
    if (!widget.standalone) {
      PosCfdService.instance.markInAppActive(false);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<CfdPayload>(
      valueListenable: PosCfdService.instance.payload,
      builder: (context, data, _) {
        final isCompleted = data.status == 'completed';
        final isPayment = data.status == 'payment';
        final isIdle = data.items.isEmpty && !isCompleted;
        final wide = MediaQuery.of(context).size.width >= 900;

        return Scaffold(
          backgroundColor: const Color(0xFF0F172A),
          body: SafeArea(
            child: Column(
              children: [
                // Top CFD Header (#020617)
                Container(
                  height: 68,
                  padding: const EdgeInsets.symmetric(horizontal: 24),
                  decoration: const BoxDecoration(
                    color: Color(0xFF020617),
                    border: Border(bottom: BorderSide(color: Color(0xFF1E293B))),
                  ),
                  child: Row(
                    children: [
                      if (data.storeLogoUrl != null && data.storeLogoUrl!.isNotEmpty)
                        Container(
                          height: 40,
                          constraints: const BoxConstraints(maxWidth: 130),
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Image.network(
                            data.storeLogoUrl!,
                            fit: BoxFit.contain,
                            errorBuilder: (_, _, _) => _fallbackStoreIcon(),
                          ),
                        )
                      else
                        _fallbackStoreIcon(),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              data.storeName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 17,
                                fontWeight: FontWeight.w800,
                                letterSpacing: -0.2,
                              ),
                            ),
                            Text(
                              data.storeTagline,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: Color(0xFF94A3B8),
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (data.customerName != null && data.customerName!.isNotEmpty)
                        Container(
                          margin: const EdgeInsets.only(right: 12),
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                          decoration: BoxDecoration(
                            color: const Color(0xFF0F172A),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: const Color(0xFF1E293B)),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Text('Customer: ', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12, fontWeight: FontWeight.w600)),
                              Text(data.customerName!, style: const TextStyle(color: Colors.white, fontSize: 12.5, fontWeight: FontWeight.w700)),
                            ],
                          ),
                        ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: const Color(0xFF10B981).withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: const Color(0xFF10B981).withValues(alpha: 0.35)),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.circle, size: 7, color: Color(0xFF34D399)),
                            SizedBox(width: 6),
                            Text('LIVE SYNC', style: TextStyle(color: Color(0xFF34D399), fontSize: 10.5, fontWeight: FontWeight.w800, letterSpacing: 0.6)),
                          ],
                        ),
                      ),
                      if (widget.onClose != null) ...[
                        const SizedBox(width: 10),
                        IconButton(
                          tooltip: 'Back to POS',
                          onPressed: widget.onClose,
                          icon: const Icon(Icons.close_rounded, color: Color(0xFF94A3B8)),
                        ),
                      ],
                    ],
                  ),
                ),

                // Main Split Body
                Expanded(
                  child: wide
                      ? Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Expanded(child: _buildItemsPane(data, isIdle)),
                            SizedBox(width: 420, child: _buildTotalsAndStatusPane(data, isPayment, isCompleted)),
                          ],
                        )
                      : Column(
                          children: [
                            Expanded(child: _buildItemsPane(data, isIdle)),
                            _buildTotalsAndStatusPane(data, isPayment, isCompleted),
                          ],
                        ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _fallbackStoreIcon() {
    return Container(
      width: 40,
      height: 40,
      decoration: BoxDecoration(
        gradient: PosTheme.brandGradient,
        borderRadius: BorderRadius.circular(11),
      ),
      child: const Icon(Icons.storefront_rounded, color: Colors.white, size: 21),
    );
  }

  Widget _buildItemsPane(CfdPayload data, bool isIdle) {
    return Container(
      decoration: const BoxDecoration(
        color: Color(0xFF0F172A),
        border: Border(right: BorderSide(color: Color(0xFF1E293B))),
      ),
      child: Column(
        children: [
          Container(
            height: 46,
            padding: const EdgeInsets.symmetric(horizontal: 28),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: Color(0xFF1E293B))),
            ),
            child: const Row(
              children: [
                Expanded(
                  child: Text(
                    'ITEM DESCRIPTION',
                    style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8),
                  ),
                ),
                SizedBox(
                  width: 72,
                  child: Text('QTY', textAlign: TextAlign.center, style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8)),
                ),
                SizedBox(width: 24),
                SizedBox(
                  width: 96,
                  child: Text('PRICE', textAlign: TextAlign.right, style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8)),
                ),
                SizedBox(width: 24),
                SizedBox(
                  width: 110,
                  child: Text('TOTAL', textAlign: TextAlign.right, style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8)),
                ),
              ],
            ),
          ),
          Expanded(
            child: isIdle
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 68,
                          height: 68,
                          decoration: BoxDecoration(
                            color: const Color(0xFF1E293B),
                            borderRadius: BorderRadius.circular(18),
                          ),
                          child: const Icon(Icons.shopping_bag_outlined, color: Color(0xFF64748B), size: 34),
                        ),
                        const SizedBox(height: 16),
                        Text(
                          'Welcome to ${data.storeName}',
                          style: const TextStyle(color: Color(0xFFE2E8F0), fontSize: 20, fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          'Items scanned by the cashier will appear here in real-time.',
                          style: TextStyle(color: Color(0xFF64748B), fontSize: 13),
                        ),
                      ],
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 8),
                    itemCount: data.items.length,
                    separatorBuilder: (_, _) => const Divider(color: Color(0xFF1E293B), height: 1),
                    itemBuilder: (_, i) {
                      final item = data.items[i];
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    item.name,
                                    style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    'SKU: ${item.sku}',
                                    style: const TextStyle(color: Color(0xFF64748B), fontSize: 11.5, fontFamily: 'monospace'),
                                  ),
                                ],
                              ),
                            ),
                            Container(
                              width: 72,
                              padding: const EdgeInsets.symmetric(vertical: 5),
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: const Color(0xFF1E293B),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                PosFormat.qty(item.qty),
                                style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w700, fontFamily: 'monospace'),
                              ),
                            ),
                            const SizedBox(width: 24),
                            SizedBox(
                              width: 96,
                              child: Text(
                                PosFormat.inr(item.unitPricePaise),
                                textAlign: TextAlign.right,
                                style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 14, fontFamily: 'monospace'),
                              ),
                            ),
                            const SizedBox(width: 24),
                            SizedBox(
                              width: 110,
                              child: Text(
                                PosFormat.inr(item.lineTotalPaise),
                                textAlign: TextAlign.right,
                                style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700, fontFamily: 'monospace'),
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildTotalsAndStatusPane(CfdPayload data, bool isPayment, bool isCompleted) {
    final hasRealQr = data.qrString != null && data.qrString!.trim().isNotEmpty;

    return Container(
      color: const Color(0xFF020617),
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Top Status / QR Card
          if (isCompleted)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: const Color(0xFF10B981).withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: const Color(0xFF10B981).withValues(alpha: 0.3)),
              ),
              child: Column(
                children: [
                  const Icon(Icons.check_circle_rounded, color: Color(0xFF34D399), size: 52),
                  const SizedBox(height: 12),
                  const Text('Payment Successful!', style: TextStyle(color: Color(0xFF6EE7B7), fontSize: 19, fontWeight: FontWeight.w800)),
                  if (data.invoiceNumber != null) ...[
                    const SizedBox(height: 4),
                    Text('Invoice #${data.invoiceNumber}', style: const TextStyle(color: Color(0xFF34D399), fontSize: 12.5, fontFamily: 'monospace')),
                  ],
                  if (data.changeDuePaise > 0) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0F172A),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        'Change Due: ${PosFormat.inr(data.changeDuePaise)}',
                        style: const TextStyle(color: Colors.white, fontSize: 13.5, fontWeight: FontWeight.w800),
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  const Text('Thank you for shopping with us!', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12.5)),
                ],
              ),
            )
          else if (isPayment && hasRealQr)
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: PosTheme.accentViolet.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: PosTheme.accentViolet.withValues(alpha: 0.4)),
              ),
              child: Column(
                children: [
                  const Icon(Icons.qr_code_2_rounded, color: Color(0xFFA78BFA), size: 32),
                  const SizedBox(height: 6),
                  const Text('Scan & Pay via UPI', style: TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 2),
                  Text(
                    'Accepting GPay, PhonePe, Paytm, BHIM${data.qrProvider != null ? ' · ${data.qrProvider!.toUpperCase()}' : ''}',
                    style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 16),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: QrImageView(
                      data: data.qrString!,
                      size: 185,
                      backgroundColor: Colors.white,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    PosFormat.inr(data.totalPaise),
                    style: const TextStyle(color: Color(0xFFC4B5FD), fontSize: 22, fontWeight: FontWeight.w900, fontFamily: 'monospace'),
                  ),
                ],
              ),
            )
          else if (isPayment)
            Container(
              padding: const EdgeInsets.all(22),
              decoration: BoxDecoration(
                color: const Color(0xFF0F172A),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: const Color(0xFF334155)),
              ),
              child: Column(
                children: [
                  const Icon(Icons.payments_outlined, color: Color(0xFF818CF8), size: 36),
                  const SizedBox(height: 10),
                  const Text('Checkout in Progress', style: TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  Text(
                    'Please complete payment of ${PosFormat.inr(data.totalPaise)} with the cashier.',
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 12.5),
                  ),
                ],
              ),
            )
          else
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: const Color(0xFF0F172A),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: const Color(0xFF1E293B)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'BILLING OVERVIEW',
                    style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 0.8),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '${data.items.length} ${data.items.length == 1 ? 'item' : 'items'} currently scanned',
                    style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 13.5, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ),

          const SizedBox(height: 20),

          // Running Totals Block
          Container(
            padding: const EdgeInsets.only(top: 18),
            decoration: const BoxDecoration(
              border: Border(top: BorderSide(color: Color(0xFF1E293B))),
            ),
            child: Column(
              children: [
                _totalLine('Subtotal', PosFormat.inr(data.subtotalPaise), const Color(0xFF94A3B8), Colors.white),
                if (data.discountPaise > 0)
                  _totalLine('Savings / Discount', '- ${PosFormat.inr(data.discountPaise)}', const Color(0xFF34D399), const Color(0xFF34D399)),
                if (data.taxEnabled || data.taxPaise > 0) ...[
                  if (data.taxScope == 'global' && data.taxBreakdown.isNotEmpty)
                    for (final line in data.taxBreakdown)
                      _totalLine(
                        '${line.name} (${line.formattedRatePercent}%) · Global',
                        PosFormat.inr(line.amountPaise),
                        const Color(0xFF94A3B8),
                        Colors.white,
                      )
                  else
                    _totalLine(
                      data.taxScope == 'global' ? 'Taxes (Global)' : 'Taxes (GST)',
                      PosFormat.inr(data.taxPaise),
                      const Color(0xFF94A3B8),
                      Colors.white,
                    ),
                ],
                if (data.tipPaise > 0)
                  _totalLine('Tip', PosFormat.inr(data.tipPaise), const Color(0xFF94A3B8), Colors.white),
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0F172A),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: const Color(0xFF1E293B)),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Flexible(
                        child: Text(
                          'AMOUNT PAYABLE',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(color: Colors.white, fontSize: 13.5, fontWeight: FontWeight.w800, letterSpacing: 0.5),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Flexible(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerRight,
                          child: Text(
                            PosFormat.inr(data.totalPaise),
                            style: const TextStyle(color: Color(0xFF34D399), fontSize: 26, fontWeight: FontWeight.w900, fontFamily: 'monospace'),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _totalLine(String label, String value, Color labelColor, Color valColor) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: labelColor, fontSize: 13, fontWeight: FontWeight.w500),
            ),
          ),
          const SizedBox(width: 8),
          Text(value, style: TextStyle(color: valColor, fontSize: 13.5, fontWeight: FontWeight.w700, fontFamily: 'monospace')),
        ],
      ),
    );
  }
}

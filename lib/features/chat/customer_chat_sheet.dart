import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';

/// Live 5-second polling Customer ↔ Driver Chat Sheet with warm Taza bubbles
/// and 1-tap quick-reply chips.
class CustomerChatSheet extends StatefulWidget {
  const CustomerChatSheet({
    super.key,
    required this.state,
    required this.order,
  });

  final DriverState state;
  final DeliveryOrder order;

  static Future<void> show(
    BuildContext context, {
    required DriverState state,
    required DeliveryOrder order,
  }) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => CustomerChatSheet(state: state, order: order),
    );
  }

  @override
  State<CustomerChatSheet> createState() => _CustomerChatSheetState();
}

class _CustomerChatSheetState extends State<CustomerChatSheet> {
  static const List<String> _quickReplies = [
    'On my way',
    'Arriving in 2 mins',
    'At your gate',
    'Please share 6-digit OTP',
  ];

  final TextEditingController _inputCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();
  Timer? _pollTimer;
  bool _sending = false;
  bool _initialLoading = true;

  @override
  void initState() {
    super.initState();
    _loadInitial();
    if (widget.state.enableTimers) {
      _pollTimer = Timer.periodic(const Duration(seconds: 5), (_) {
        widget.state.loadOrderMessages(widget.order.id, silent: true);
      });
    }
  }

  Future<void> _loadInitial() async {
    await widget.state.loadOrderMessages(widget.order.id, silent: true);
    if (mounted) {
      setState(() => _initialLoading = false);
      _scrollToBottom();
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.animateTo(
          _scrollCtrl.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _send(String text, {bool clearInputOnSuccess = false}) async {
    final clean = text.trim();
    if (clean.isEmpty || _sending) return;
    setState(() => _sending = true);
    final ok = await widget.state.sendOrderMessage(widget.order.id, clean);
    if (!mounted) return;
    setState(() => _sending = false);
    if (ok) {
      if (clearInputOnSuccess || _inputCtrl.text.trim() == clean) {
        _inputCtrl.clear();
      }
      _scrollToBottom();
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _inputCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final viewInsets = MediaQuery.of(context).viewInsets.bottom;

    return AnimatedBuilder(
      animation: widget.state,
      builder: (context, _) {
        final messages = widget.state.messagesFor(widget.order.id);
        return Padding(
          padding: EdgeInsets.only(bottom: viewInsets),
          child: Container(
            key: const Key('customer_chat_sheet'),
            height: MediaQuery.of(context).size.height * 0.72,
            decoration: BoxDecoration(
              color: p.canvas,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
              border: Border(top: BorderSide(color: p.border)),
            ),
            child: Column(
              children: [
                // Header
                Container(
                  padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius:
                        const BorderRadius.vertical(top: Radius.circular(20)),
                    border: Border(bottom: BorderSide(color: p.border)),
                  ),
                  child: Column(
                    children: [
                      Container(
                        width: 40,
                        height: 4,
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          color: p.border,
                          borderRadius: BorderRadius.circular(99),
                        ),
                      ),
                      Row(
                        children: [
                          CircleAvatar(
                            radius: 18,
                            backgroundColor: p.brandSoft,
                            child: Text(
                              DriverType.initials(widget.order.customerName),
                              style: const TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w800,
                                color: DriverColors.brand,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  widget.order.customerName,
                                  style: Theme.of(context).textTheme.titleMedium,
                                ),
                                Text(
                                  'Order #${widget.order.number} · Live Chat',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            onPressed: () => Navigator.of(context).pop(),
                            icon: const Icon(Icons.close_rounded),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),

                // Messages list
                Expanded(
                  child: _initialLoading
                      ? const Center(
                          child: CircularProgressIndicator(
                            color: DriverColors.brand,
                          ),
                        )
                      : messages.isEmpty
                          ? Center(
                              child: Padding(
                                padding: const EdgeInsets.all(24),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(
                                      Icons.forum_outlined,
                                      size: 40,
                                      color: p.subtle,
                                    ),
                                    const SizedBox(height: 10),
                                    Text(
                                      'No messages yet',
                                      style:
                                          Theme.of(context).textTheme.titleMedium,
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      'Tap a quick reply below to update the customer.',
                                      textAlign: TextAlign.center,
                                      style:
                                          Theme.of(context).textTheme.bodyMedium,
                                    ),
                                  ],
                                ),
                              ),
                            )
                          : ListView.builder(
                              controller: _scrollCtrl,
                              padding: const EdgeInsets.all(16),
                              itemCount: messages.length,
                              itemBuilder: (context, idx) {
                                final m = messages[idx];
                                return _ChatBubble(message: m);
                              },
                            ),
                ),

                // Quick-reply chips
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
                  decoration: BoxDecoration(
                    color: p.surface,
                    border: Border(top: BorderSide(color: p.border)),
                  ),
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _quickReplies.map((reply) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ActionChip(
                            label: Text(
                              reply,
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: DriverColors.brand,
                              ),
                            ),
                            backgroundColor: p.brandSoft,
                            side: BorderSide(
                              color: DriverColors.brand.withValues(alpha: 0.35),
                            ),
                            onPressed: _sending ? null : () => _send(reply),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                ),

                // Input bar
                Container(
                  color: p.surface,
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 16),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const Key('chat_message_input'),
                          controller: _inputCtrl,
                          textInputAction: TextInputAction.send,
                          onSubmitted: (v) =>
                              _send(v, clearInputOnSuccess: true),
                          decoration: const InputDecoration(
                            hintText: 'Message customer...',
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        key: const Key('chat_send_btn'),
                        onPressed: _sending
                            ? null
                            : () => _send(
                                  _inputCtrl.text,
                                  clearInputOnSuccess: true,
                                ),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(48, 48),
                          padding: EdgeInsets.zero,
                        ),
                        child: _sending
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(Icons.send_rounded, size: 20),
                      ),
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
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({required this.message});

  final DeliveryMessage message;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final mine = message.isFromDriver;

    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 290),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: mine ? DriverColors.brand : p.surface,
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(16),
            topRight: const Radius.circular(16),
            bottomLeft: Radius.circular(mine ? 16 : 4),
            bottomRight: Radius.circular(mine ? 4 : 16),
          ),
          border: mine ? null : Border.all(color: p.border),
        ),
        child: Column(
          crossAxisAlignment:
              mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
          children: [
            Text(
              mine ? 'You' : message.senderName,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: 10.5,
                fontWeight: FontWeight.w700,
                color: mine ? const Color(0xFFFFE5D9) : p.muted,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              message.body,
              style: TextStyle(
                fontFamily: DriverType.fontFamily,
                fontSize: 13.5,
                fontWeight: FontWeight.w500,
                color: mine ? Colors.white : p.ink,
              ),
            ),
            if (message.createdAt.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                DriverType.shortTime(message.createdAt),
                style: DriverType.tabular(
                  fontSize: 10,
                  fontWeight: FontWeight.w600,
                  color: mine ? const Color(0xFFFFD6C4) : p.subtle,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

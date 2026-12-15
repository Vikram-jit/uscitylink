import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';
import 'package:uscitylink/services/security/pending_entry_queue.dart';
import 'package:uscitylink/views/security/security_strings.dart';
import 'package:uscitylink/views/security/widgets/big_choice.dart';

/// Dashboard strip: "2 waiting to send" (amber) or "1 could not be sent — tap to fix" (red).
/// Hidden when nothing is waiting.
class PendingEntriesBanner extends StatelessWidget {
  const PendingEntriesBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final q = PendingEntryQueue.to;
    return Obx(() {
      SecurityLang.to.lang.value;
      q.items.length;
      final failed = q.failedCount;
      final waiting = q.waitingCount;
      if (failed == 0 && waiting == 0) return const SizedBox.shrink();
      final bad = failed > 0;
      final color = bad ? kWizardRed : const Color(0xFFD97706);
      final text = bad ? st('pending_failed', {'n': '$failed'}) : st('pending_banner', {'n': '$waiting'});
      return Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Material(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            borderRadius: BorderRadius.circular(14),
            onTap: () => Get.to(() => const PendingEntriesView()),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: color.withValues(alpha: 0.5), width: 1.5),
              ),
              child: Row(children: [
                Icon(bad ? Icons.error_rounded : Icons.cloud_upload_rounded, color: color, size: 28),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(text, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: color)),
                ),
                Icon(Icons.chevron_right_rounded, color: color, size: 28),
              ]),
            ),
          ),
        ),
      );
    });
  }
}

/// Entries saved on the phone that the server does not have yet.
class PendingEntriesView extends StatelessWidget {
  const PendingEntriesView({super.key});

  @override
  Widget build(BuildContext context) {
    final q = PendingEntryQueue.to;
    final df = DateFormat('MMM d, h:mm a');
    return Obx(() {
      SecurityLang.to.lang.value;
      final list = q.items.toList();
      return Scaffold(
        backgroundColor: const Color(0xFFF3F4F6),
        appBar: AppBar(
          backgroundColor: const Color(0xFF1F2937),
          foregroundColor: Colors.white,
          iconTheme: const IconThemeData(color: Colors.white),
          title: Text(st('pending_title'),
              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Colors.white)),
          actions: [
            IconButton(
              tooltip: st('try_again'),
              onPressed: q.processNow,
              icon: const Icon(Icons.refresh_rounded, size: 28, color: Colors.white),
            ),
          ],
        ),
        body: list.isEmpty
            ? Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.check_circle_rounded, size: 96, color: kWizardGreen),
                  const SizedBox(height: 12),
                  Text(st('saved'), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800)),
                ]),
              )
            : ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 12),
                itemBuilder: (context, i) {
                  final e = list[i];
                  final failed = e.state == PendingState.failed;
                  final sending = e.state == PendingState.sending;
                  final color = failed ? kWizardRed : const Color(0xFFD97706);
                  return Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 720),
                      child: Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: color.withValues(alpha: 0.4), width: 1.5),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Icon(e.status == 'entry' ? Icons.login_rounded : Icons.logout_rounded,
                                  color: e.status == 'entry' ? kWizardGreen : kWizardRed, size: 28),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(e.label,
                                    style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
                              ),
                            ]),
                            const SizedBox(height: 6),
                            Text(df.format(e.createdAt),
                                style: TextStyle(fontSize: 15, color: Colors.grey.shade600)),
                            const SizedBox(height: 6),
                            Row(children: [
                              if (sending)
                                const SizedBox(
                                    width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                              else
                                Icon(failed ? Icons.error_rounded : Icons.wifi_off_rounded, size: 20, color: color),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  sending ? st('sending') : (failed ? (e.error ?? st('saved_failed')) : st('waiting_net')),
                                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: color),
                                ),
                              ),
                            ]),
                            const SizedBox(height: 12),
                            Row(children: [
                              Expanded(
                                child: SizedBox(
                                  height: 56,
                                  child: ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: const Color(0xFF2563EB),
                                      foregroundColor: Colors.white,
                                      side: BorderSide.none,
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                                    ),
                                    onPressed: sending ? null : () => q.retry(e),
                                    icon: const Icon(Icons.refresh_rounded),
                                    label: Text(st('try_again'),
                                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 12),
                              SizedBox(
                                height: 56,
                                child: OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    side: const BorderSide(color: kWizardRed, width: 1.5),
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                                  ),
                                  onPressed: sending ? null : () => _confirmDelete(context, e),
                                  icon: const Icon(Icons.delete_outline_rounded, color: kWizardRed),
                                  label: Text(st('delete'),
                                      style: const TextStyle(
                                          fontSize: 18, fontWeight: FontWeight.w800, color: kWizardRed)),
                                ),
                              ),
                            ]),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
      );
    });
  }

  Future<void> _confirmDelete(BuildContext context, PendingEntry e) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(st('delete'), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
        content: Text(e.label, style: const TextStyle(fontSize: 18)),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(st('back'), style: const TextStyle(fontSize: 18))),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(st('delete'),
                  style: const TextStyle(fontSize: 18, color: kWizardRed, fontWeight: FontWeight.w800))),
        ],
      ),
    );
    if (ok == true) await PendingEntryQueue.to.remove(e);
  }
}

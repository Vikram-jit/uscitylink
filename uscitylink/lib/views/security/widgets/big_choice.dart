import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:uscitylink/services/security/security_voice_service.dart';
import 'package:uscitylink/services/security/speech_input.dart';
import 'package:uscitylink/views/security/security_strings.dart';

const kWizardGreen = Color(0xFF16A34A);
const kWizardRed = Color(0xFFDC2626);

/// One option of a [BigChoiceGrid].
class BigOption<T> {
  final T value;
  final String label;
  final IconData? icon;
  final Color? color;
  const BigOption(this.value, this.label, {this.icon, this.color});
}

/// Large tap targets (at least 64 px) for one-tap answers. Selected = filled colour + tick.
class BigChoiceGrid<T> extends StatelessWidget {
  final List<BigOption<T>> options;
  final T? value;
  final ValueChanged<T> onChanged;
  final Color color;
  final int columns;
  final double height;

  const BigChoiceGrid({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
    required this.color,
    this.columns = 2,
    this.height = 84,
  });

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      const gap = 12.0;
      final cols = columns.clamp(1, options.length);
      final w = (box.maxWidth - gap * (cols - 1)) / cols;
      return Wrap(
        spacing: gap,
        runSpacing: gap,
        children: [
          for (final o in options)
            SizedBox(
              width: w,
              height: height,
              child: _BigButton(
                label: o.label,
                icon: o.icon,
                selected: o.value == value,
                color: o.color ?? color,
                onTap: () => onChanged(o.value),
              ),
            ),
        ],
      );
    });
  }
}

class _BigButton extends StatelessWidget {
  final String label;
  final IconData? icon;
  final bool selected;
  final Color color;
  final VoidCallback onTap;

  const _BigButton({
    required this.label,
    required this.icon,
    required this.selected,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final fg = selected ? Colors.white : const Color(0xFF1F2937);
    return Material(
      color: selected ? color : Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: selected ? color : const Color(0xFFD1D5DB), width: 2),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[
                Icon(icon, size: 30, color: selected ? Colors.white : color),
                const SizedBox(width: 10),
              ],
              Flexible(
                // One line, shrunk to fit when needed (long names, larger Punjabi text).
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    label,
                    maxLines: 1,
                    style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800, color: fg),
                  ),
                ),
              ),
              if (selected) ...[
                const SizedBox(width: 8),
                const Icon(Icons.check_circle_rounded, color: Colors.white, size: 24),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// A question row with big ✓ Yes / ✗ No buttons ('yes' / 'no' values).
class BigYesNoRow extends StatelessWidget {
  final String label;
  final IconData icon;
  final String? value;
  final ValueChanged<String> onChanged;
  final bool highlight;

  const BigYesNoRow({
    super.key,
    required this.label,
    required this.icon,
    required this.value,
    required this.onChanged,
    this.highlight = false,
  });

  @override
  Widget build(BuildContext context) {
    final missing = highlight && value == null;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: missing ? kWizardRed : const Color(0xFFE5E7EB), width: missing ? 2 : 1),
      ),
      child: LayoutBuilder(builder: (context, box) {
        final question = Row(
          children: [
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(color: const Color(0xFFF3F4F6), borderRadius: BorderRadius.circular(12)),
              child: Icon(icon, size: 28, color: const Color(0xFF374151)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(label,
                  style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
            ),
          ],
        );
        final buttons = Row(
          children: [
            Expanded(child: _yn('yes')),
            const SizedBox(width: 10),
            Expanded(child: _yn('no')),
          ],
        );
        if (box.maxWidth >= 420) {
          return Row(children: [
            Expanded(flex: 5, child: question),
            const SizedBox(width: 12),
            Expanded(flex: 4, child: buttons),
          ]);
        }
        return Column(children: [question, const SizedBox(height: 12), buttons]);
      }),
    );
  }

  Widget _yn(String v) {
    final yes = v == 'yes';
    final color = yes ? kWizardGreen : kWizardRed;
    final selected = value == v;
    return SizedBox(
      height: 64,
      child: Material(
        color: selected ? color : Colors.white,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => onChanged(v),
          child: Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: selected ? color : color.withValues(alpha: 0.45), width: 2),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(yes ? Icons.check_rounded : Icons.close_rounded,
                    size: 30, color: selected ? Colors.white : color),
                const SizedBox(width: 6),
                Text(st(v),
                    style: TextStyle(
                        fontSize: 21, fontWeight: FontWeight.w800, color: selected ? Colors.white : color)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Five big fuel buttons drawn as a gauge: Empty, ¼, ½, ¾, Full (values empty/1Q/half/3Q/full).
class FuelGaugePicker extends StatelessWidget {
  final String? value;
  final ValueChanged<String> onChanged;
  final Color color;

  const FuelGaugePicker({super.key, required this.value, required this.onChanged, required this.color});

  static const values = ['empty', '1Q', 'half', '3Q', 'full'];
  static const _labels = ['E', '¼', '½', '¾', 'F'];

  static String label(String? v) {
    final i = values.indexOf(v ?? '');
    if (i < 0) return '—';
    return i == 0 ? st('fuel_empty') : (i == 4 ? st('fuel_full') : _labels[i]);
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (var i = 0; i < values.length; i++) ...[
          if (i > 0) const SizedBox(width: 10),
          Expanded(child: _cell(i)),
        ],
      ],
    );
  }

  Widget _cell(int i) {
    final selected = value == values[i];
    final fill = i / 4;
    final barColor = i == 0 ? kWizardRed : (i == 1 ? const Color(0xFFF59E0B) : kWizardGreen);
    return Material(
      color: selected ? color.withValues(alpha: 0.1) : Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => onChanged(values[i]),
        child: Container(
          height: 116,
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: selected ? color : const Color(0xFFD1D5DB), width: selected ? 3 : 2),
          ),
          child: Column(
            children: [
              Expanded(
                child: Container(
                  width: 34,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0xFF9CA3AF), width: 2),
                  ),
                  alignment: Alignment.bottomCenter,
                  padding: const EdgeInsets.all(3),
                  child: FractionallySizedBox(
                    heightFactor: i == 0 ? 0.06 : fill,
                    widthFactor: 1,
                    child: Container(
                      decoration: BoxDecoration(color: barColor, borderRadius: BorderRadius.circular(4)),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Text(_labels[i],
                  style: TextStyle(
                      fontSize: 24, fontWeight: FontWeight.w900, color: selected ? color : const Color(0xFF374151))),
            ],
          ),
        ),
      ),
    );
  }
}

/// Big dropdown for picking a truck or trailer: shows the chosen number with ▼; tapping
/// opens the full list with a number search at the top.
class BigDropdownPicker<T> extends StatelessWidget {
  final String label;
  final List<T> items;
  final String Function(T) number;
  final String? Function(T) subtitle;
  final T? selected;
  final ValueChanged<T> onSelected;
  final Color color;
  final IconData icon;
  final bool highlight;

  /// Speak-to-search: the server voice step ('truck' / 'trailer') that matches spoken
  /// numbers against the real list, the answer field it returns ('truckId' / 'trailerId'),
  /// and each item's id. Without these the search mic still types the spoken number.
  final String? voiceStep;
  final String? voiceField;
  final int? Function(T)? idOf;

  const BigDropdownPicker({
    super.key,
    required this.label,
    required this.items,
    required this.number,
    required this.subtitle,
    required this.selected,
    required this.onSelected,
    required this.color,
    required this.icon,
    this.highlight = false,
    this.voiceStep,
    this.voiceField,
    this.idOf,
  });

  Future<void> _open(BuildContext context) async {
    final picked = await showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => _DropdownSheet<T>(
        voiceStep: voiceStep,
        voiceField: voiceField,
        idOf: idOf,
        title: label,
        items: items,
        number: number,
        subtitle: subtitle,
        selected: selected,
        color: color,
        icon: icon,
      ),
    );
    if (picked != null) onSelected(picked);
  }

  @override
  Widget build(BuildContext context) {
    final sel = selected;
    final missing = highlight && sel == null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
        const SizedBox(height: 8),
        Material(
          color: sel != null ? color.withValues(alpha: 0.08) : Colors.white,
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => _open(context),
            child: Container(
              height: 72,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                    color: missing ? kWizardRed : (sel != null ? color : const Color(0xFFD1D5DB)), width: 2),
              ),
              child: Row(children: [
                Icon(icon, size: 32, color: sel != null ? color : Colors.grey.shade400),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    sel != null ? '#${number(sel)}' : st('choose'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: sel != null ? 28 : 21,
                      fontWeight: sel != null ? FontWeight.w900 : FontWeight.w600,
                      color: sel != null ? color : Colors.grey.shade500,
                    ),
                  ),
                ),
                Icon(Icons.arrow_drop_down_circle_rounded, size: 34, color: sel != null ? color : Colors.grey.shade500),
              ]),
            ),
          ),
        ),
      ],
    );
  }
}

class _DropdownSheet<T> extends StatefulWidget {
  final String title;
  final List<T> items;
  final String Function(T) number;
  final String? Function(T) subtitle;
  final T? selected;
  final Color color;
  final IconData icon;
  final String? voiceStep;
  final String? voiceField;
  final int? Function(T)? idOf;

  const _DropdownSheet({
    this.voiceStep,
    this.voiceField,
    this.idOf,
    required this.title,
    required this.items,
    required this.number,
    required this.subtitle,
    required this.selected,
    required this.color,
    required this.icon,
  });

  @override
  State<_DropdownSheet<T>> createState() => _DropdownSheetState<T>();
}

class _DropdownSheetState<T> extends State<_DropdownSheet<T>> {
  final _search = TextEditingController();
  late T? _picked = widget.selected; // highlighted until the guard taps Done
  bool _listening = false;
  bool _matching = false;
  String _heard = '';

  @override
  void dispose() {
    if (_listening) SpeechInput.cancel();
    _search.dispose();
    super.dispose();
  }

  // ---- speak to search ----------------------------------------------------------

  void _setSearch(String value) {
    _search.value = TextEditingValue(text: value, selection: TextSelection.collapsed(offset: value.length));
  }

  Future<void> _mic() async {
    if (_listening) return SpeechInput.stop();
    FocusScope.of(context).unfocus();
    if (SpeechInput.isListening) await SpeechInput.cancel(); // a card mic was still on
    if (!mounted) return;
    setState(() {
      _listening = true;
      _heard = '';
    });
    try {
      final ok = await SpeechInput.listen(
        lang: SecurityLang.to.lang.value,
        context: '${widget.voiceStep ?? 'number'}Search',
        onWords: (w) {
          if (!mounted) return;
          setState(() {
            _heard = w;
            _setSearch(SpeechInput.toSearchValue(w));
          });
        },
        onDone: _matchHeard,
      );
      if (!ok && mounted) {
        setState(() {
          _listening = false;
          _heard = st('mic_permission');
        });
      }
    } catch (_) {
      if (mounted) setState(() => _listening = false);
    }
  }

  /// When online, Claude matches the spoken words to the exact truck / trailer and it is
  /// highlighted; offline (or no match) the spoken number simply stays in the search box.
  Future<void> _matchHeard() async {
    if (!mounted) return;
    setState(() => _listening = false);
    final words = _heard.trim();
    final step = widget.voiceStep, field = widget.voiceField, idOf = widget.idOf;
    if (words.isEmpty || step == null || field == null || idOf == null) return;
    final conn = await Connectivity().checkConnectivity();
    if (conn.contains(ConnectivityResult.none)) return;
    setState(() => _matching = true);
    try {
      final result = await SecurityVoiceService().fill(
        transcript: words,
        step: step,
        lang: SecurityLang.to.lang.value,
      );
      final id = result.fields[field];
      T? match;
      for (final t in widget.items) {
        if (id != null && idOf(t) == id) {
          match = t;
          break;
        }
      }
      if (!mounted) return;
      if (match != null) {
        final found = match;
        setState(() {
          _picked = found;
          _setSearch(widget.number(found));
        });
      }
    } catch (_) {
      // Keep what was typed from the speech; the guard can tap the right number.
    } finally {
      if (mounted) setState(() => _matching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.text.trim().toLowerCase();
    int rank(T t) {
      final n = widget.number(t).toLowerCase();
      return n == q ? 0 : (n.startsWith(q) ? 1 : 2);
    }

    // Number order (4120, 4127, … then T530, T533 …); exact / starts-with matches first.
    int byNumber(T a, T b) {
      final x = widget.number(a), y = widget.number(b);
      final nx = int.tryParse(x), ny = int.tryParse(y);
      if (nx != null && ny != null) return nx.compareTo(ny);
      final byLength = x.length.compareTo(y.length);
      return byLength != 0 ? byLength : x.compareTo(y);
    }

    final list = (q.isEmpty
        ? widget.items.toList()
        : widget.items.where((t) => widget.number(t).toLowerCase().contains(q)).toList())
      ..sort((a, b) {
        final r = q.isEmpty ? 0 : rank(a).compareTo(rank(b));
        return r != 0 ? r : byNumber(a, b);
      });
    final border = OutlineInputBorder(
      borderRadius: BorderRadius.circular(16),
      borderSide: const BorderSide(color: Color(0xFFD1D5DB), width: 2),
    );
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.8,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: Column(
              children: [
                const SizedBox(height: 6),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 14, 8, 8),
                  child: Row(children: [
                    Icon(widget.icon, color: widget.color, size: 30),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(widget.title, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(context),
                      icon: const Icon(Icons.close_rounded, size: 30),
                    ),
                  ]),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: TextField(
                    controller: _search,
                    keyboardType: TextInputType.visiblePassword, // letters + numbers (trailers like T533)
                    autocorrect: false,
                    style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      hintText: st('search_number'),
                      hintStyle: TextStyle(fontSize: 21, color: Colors.grey.shade400, fontWeight: FontWeight.w500),
                      prefixIcon: const Icon(Icons.search_rounded, size: 30),
                      suffixIcon: Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: _matching
                            ? Padding(
                                padding: const EdgeInsets.all(14),
                                child: SizedBox(
                                    width: 24,
                                    height: 24,
                                    child: CircularProgressIndicator(strokeWidth: 3, color: widget.color)),
                              )
                            : IconButton(
                                tooltip: st('speak_optional'),
                                onPressed: _mic,
                                style: IconButton.styleFrom(
                                  backgroundColor: _listening ? kWizardRed : widget.color.withValues(alpha: 0.12),
                                ),
                                icon: Icon(_listening ? Icons.stop_rounded : Icons.mic_rounded,
                                    size: 30, color: _listening ? Colors.white : widget.color),
                              ),
                      ),
                      filled: true,
                      fillColor: const Color(0xFFF9FAFB),
                      contentPadding: const EdgeInsets.symmetric(vertical: 18, horizontal: 16),
                      border: border,
                      enabledBorder: border,
                      focusedBorder: border.copyWith(borderSide: BorderSide(color: widget.color, width: 2)),
                    ),
                  ),
                ),
                if (_listening || _matching || _heard.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(24, 8, 24, 0),
                    child: Row(children: [
                      Icon(_listening ? Icons.graphic_eq_rounded : Icons.record_voice_over_rounded,
                          size: 20, color: _listening ? kWizardRed : Colors.grey.shade600),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _listening && _heard.isEmpty
                              ? st('speak_number')
                              : '${st('i_heard')}: “$_heard”',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              fontSize: 17,
                              fontStyle: _listening ? FontStyle.italic : null,
                              color: _listening ? kWizardRed : Colors.grey.shade700,
                              fontWeight: FontWeight.w600),
                        ),
                      ),
                    ]),
                  ),
                const SizedBox(height: 10),
                Expanded(
                  child: list.isEmpty
                      ? Padding(
                          padding: const EdgeInsets.all(24),
                          child: Text(st('no_match'),
                              style: const TextStyle(fontSize: 20, color: kWizardRed, fontWeight: FontWeight.w700)),
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
                          itemCount: list.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (context, i) {
                            final t = list[i];
                            final on = identical(t, _picked);
                            final sub = widget.subtitle(t) ?? '';
                            return Material(
                              color: on ? widget.color : Colors.white,
                              borderRadius: BorderRadius.circular(14),
                              child: InkWell(
                                borderRadius: BorderRadius.circular(14),
                                onTap: () => setState(() => _picked = t),
                                child: Container(
                                  height: 68,
                                  padding: const EdgeInsets.symmetric(horizontal: 16),
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(14),
                                    border: Border.all(color: on ? widget.color : const Color(0xFFE5E7EB), width: 2),
                                  ),
                                  child: Row(children: [
                                    Text('#${widget.number(t)}',
                                        style: TextStyle(
                                            fontSize: 24,
                                            fontWeight: FontWeight.w900,
                                            color: on ? Colors.white : const Color(0xFF111827))),
                                    const SizedBox(width: 16),
                                    Expanded(
                                      child: Text(sub,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                              fontSize: 17, color: on ? Colors.white70 : Colors.grey.shade600)),
                                    ),
                                    if (on) const Icon(Icons.check_circle_rounded, color: Colors.white, size: 28),
                                  ]),
                                ),
                              ),
                            );
                          },
                        ),
                ),
                Container(
                  padding: EdgeInsets.fromLTRB(20, 10, 20, 12 + MediaQuery.paddingOf(context).bottom),
                  decoration: const BoxDecoration(
                    color: Colors.white,
                    boxShadow: [BoxShadow(color: Color(0x14000000), blurRadius: 10, offset: Offset(0, -2))],
                  ),
                  child: SizedBox(
                    height: 64,
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: widget.color,
                        disabledBackgroundColor: const Color(0xFFD1D5DB),
                        foregroundColor: Colors.white,
                        disabledForegroundColor: Colors.white,
                        elevation: 0,
                        side: BorderSide.none,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                      ),
                      onPressed: _picked == null ? null : () => Navigator.pop(context, _picked),
                      icon: const Icon(Icons.check_rounded, size: 30),
                      label: Text(
                        _picked == null ? st('done') : '${st('done')}  ·  #${widget.number(_picked as T)}',
                        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Big labelled text box used inside wizard steps.
class BigTextBox extends StatelessWidget {
  final String label;
  final TextEditingController controller;
  final TextInputType? keyboardType;
  final int maxLines;
  final bool highlight;
  final ValueChanged<String>? onChanged;

  const BigTextBox({
    super.key,
    required this.label,
    required this.controller,
    this.keyboardType,
    this.maxLines = 1,
    this.highlight = false,
    this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final missing = highlight && controller.text.trim().isEmpty;
    final border = OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: BorderSide(color: missing ? kWizardRed : const Color(0xFFD1D5DB), width: 2),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: Color(0xFF111827))),
          const SizedBox(height: 8),
          TextField(
            controller: controller,
            keyboardType: keyboardType,
            maxLines: maxLines,
            onChanged: onChanged,
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600),
            decoration: InputDecoration(
              filled: true,
              fillColor: Colors.white,
              contentPadding: const EdgeInsets.symmetric(vertical: 18, horizontal: 16),
              border: border,
              enabledBorder: border,
              focusedBorder: border.copyWith(borderSide: const BorderSide(color: Color(0xFF2563EB), width: 2)),
            ),
          ),
        ],
      ),
    );
  }
}

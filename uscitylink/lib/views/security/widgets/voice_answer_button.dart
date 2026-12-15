import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:uscitylink/services/security/security_voice_service.dart';
import 'package:uscitylink/services/security/speech_input.dart';
import 'package:uscitylink/views/security/security_strings.dart';

enum _VoiceState { idle, listening, understanding, done, error }

/// "Speak to fill (optional)" for one form card.
/// The phone's own speech recognizer turns the guard's Punjabi / English into words (shown
/// live), then Claude on the server turns the words into this card's answers, which go to
/// [onFields]. Nothing is submitted: the guard checks the answers and taps Next.
class VoiceAnswerButton extends StatefulWidget {
  final String step;
  final Color color;
  final List<String> guards;

  /// Applies the answers; returns the keys that were filled.
  final List<String> Function(Map<String, dynamic> fields) onFields;

  const VoiceAnswerButton({
    super.key,
    required this.step,
    required this.color,
    required this.onFields,
    this.guards = const [],
  });

  @override
  State<VoiceAnswerButton> createState() => _VoiceAnswerButtonState();
}

class _VoiceAnswerButtonState extends State<VoiceAnswerButton> with SingleTickerProviderStateMixin {
  final _service = SecurityVoiceService();
  late final AnimationController _pulse =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  _VoiceState _state = _VoiceState.idle;
  String _messageKey = '';
  String _words = '';
  int _filledCount = 0;
  bool _finishing = false;

  @override
  void dispose() {
    if (_state == _VoiceState.listening) SpeechInput.cancel();
    _pulse.dispose();
    super.dispose();
  }

  Future<void> _tap() async {
    if (_state == _VoiceState.listening) return SpeechInput.stop();
    if (_state == _VoiceState.understanding) return;
    if (SpeechInput.isListening) await SpeechInput.cancel(); // another card's mic

    final conn = await Connectivity().checkConnectivity();
    if (conn.contains(ConnectivityResult.none)) return _fail('mic_needs_net');

    try {
      _startListening();
      final ok = await SpeechInput.listen(
        lang: SecurityLang.to.lang.value,
        context: widget.step,
        onWords: (w) {
          if (mounted) setState(() => _words = w);
        },
        onDone: _finish,
      );
      if (!ok) _fail('mic_permission');
    } catch (_) {
      _fail('voice_none');
    }
  }

  void _startListening() {
    setState(() {
      _state = _VoiceState.listening;
      _words = '';
      _messageKey = '';
      _finishing = false;
    });
    _pulse.repeat(reverse: true);
  }

  /// Called once when the guard stops talking (or taps stop): send the words to Claude.
  Future<void> _finish() async {
    if (_finishing || _state != _VoiceState.listening || !mounted) return;
    _finishing = true;
    _pulse.stop();
    final words = _words.trim();
    if (words.isEmpty) return _fail('voice_none');
    setState(() => _state = _VoiceState.understanding);
    try {
      final result = await _service.fill(
        transcript: words,
        step: widget.step,
        lang: SecurityLang.to.lang.value,
        guards: widget.guards,
      );
      final filled = widget.onFields(result.fields);
      if (!mounted) return;
      setState(() {
        _filledCount = filled.length;
        _state = filled.isEmpty ? _VoiceState.error : _VoiceState.done;
        _messageKey = filled.isEmpty ? 'voice_none' : 'voice_filled';
      });
    } catch (_) {
      _fail('voice_none');
    }
  }

  void _fail(String messageKey) {
    _pulse.stop();
    if (!mounted) return;
    setState(() {
      _state = _VoiceState.error;
      _messageKey = messageKey;
    });
  }

  @override
  Widget build(BuildContext context) {
    final listening = _state == _VoiceState.listening;
    final busy = _state == _VoiceState.understanding;
    final active = listening || busy;
    final ring = listening ? const Color(0xFFDC2626) : widget.color;
    final showBox = active || _state == _VoiceState.done || _state == _VoiceState.error;
    final good = _state == _VoiceState.done;
    final boxColor = active
        ? const Color(0xFFF9FAFB)
        : (good ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2));
    final boxBorder = active
        ? const Color(0xFFE5E7EB)
        : (good ? const Color(0xFFA7F3D0) : const Color(0xFFFECACA));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Align(
          alignment: Alignment.centerLeft,
          child: Material(
            color: active ? ring : Colors.white,
            borderRadius: BorderRadius.circular(30),
            child: InkWell(
              borderRadius: BorderRadius.circular(30),
              onTap: _tap,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(30),
                  border: Border.all(color: ring, width: 2),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (busy)
                    const SizedBox(
                        width: 22, height: 22, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5))
                  else
                    AnimatedBuilder(
                      animation: _pulse,
                      builder: (_, __) => Icon(listening ? Icons.stop_circle_rounded : Icons.mic_rounded,
                          size: 24 + (listening ? _pulse.value * 4 : 0), color: active ? Colors.white : ring),
                    ),
                  const SizedBox(width: 8),
                  Text(
                    listening ? st('listening') : (busy ? st('understanding') : st('speak_optional')),
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: active ? Colors.white : ring),
                  ),
                ]),
              ),
            ),
          ),
        ),
        if (showBox) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: boxColor,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: boxBorder),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _words.isEmpty ? (listening ? st('speak_now') : '') : '${st('i_heard')}: “$_words”',
                  style: TextStyle(fontSize: 16, color: Colors.grey.shade800, fontStyle: listening ? FontStyle.italic : null),
                ),
                if (!active && _messageKey.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Row(children: [
                    Icon(good ? Icons.check_circle_rounded : Icons.info_rounded,
                        size: 20, color: good ? const Color(0xFF16A34A) : const Color(0xFFDC2626)),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        good ? '${st(_messageKey)} ($_filledCount)' : st(_messageKey),
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: good ? const Color(0xFF15803D) : const Color(0xFFB91C1C),
                        ),
                      ),
                    ),
                  ]),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }
}

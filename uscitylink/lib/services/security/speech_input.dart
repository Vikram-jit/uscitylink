import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:speech_to_text/speech_recognition_result.dart';
import 'package:speech_to_text/speech_to_text.dart';

/// The phone's own speech recognizer (iOS / Android), shared by every mic on the security
/// gate form. Turns what the guard says into words; nothing is recorded or stored.
class SpeechInput {
  static final SpeechToText _stt = SpeechToText();
  static List<String>? _localeIds;
  static void Function()? _onDone;
  static bool _active = false;

  /// Preview/test hook: pretend the guard said this (no microphone). [context] is the
  /// form step asking ('truckCard', 'truckSearch', 'trailerSearch', …).
  @visibleForTesting
  static String Function(String context)? debugSpeech;

  static bool get isListening => _active;

  /// Best recognizer language on this phone: Punjabi → Hindi → Indian English for 'pa';
  /// US / Indian English for 'en'.
  static Future<String?> _localeFor(String lang) async {
    _localeIds ??= (await _stt.locales()).map((l) => l.localeId).toList();
    String? find(String prefix) {
      for (final id in _localeIds!) {
        if (id.replaceAll('-', '_').toLowerCase().startsWith(prefix)) return id;
      }
      return null;
    }

    return lang == 'pa'
        ? find('pa') ?? find('hi') ?? find('en_in')
        : find('en_us') ?? find('en_in') ?? find('en');
  }

  /// Starts listening. [onWords] gets the words so far (live); [onDone] is called once
  /// when the guard stops talking, taps stop, or an error ends it.
  /// Returns false when the phone has no speech recognizer or permission was refused.
  static Future<bool> listen({
    required String lang,
    required String context,
    required void Function(String words) onWords,
    required void Function() onDone,
  }) async {
    var finished = false;
    void done() {
      if (finished) return;
      finished = true;
      _active = false;
      _onDone = null;
      onDone();
    }

    final fake = debugSpeech;
    if (fake != null) {
      final said = fake(context);
      _active = true;
      _onDone = done;
      unawaited(() async {
        for (var i = 1; i <= 3; i++) {
          await Future.delayed(const Duration(milliseconds: 400));
          if (finished) return;
          onWords(said.substring(0, (said.length * i / 3).round()));
        }
        await Future.delayed(const Duration(milliseconds: 600));
        done();
      }());
      return true;
    }

    final ok = await _stt.initialize(
      onError: (_) => _onDone?.call(),
      onStatus: (status) {
        if (status == 'done' || status == 'notListening') {
          Future.delayed(const Duration(milliseconds: 300), () => _onDone?.call());
        }
      },
    );
    if (!ok) return false;
    final locale = await _localeFor(lang);
    _active = true;
    _onDone = done;
    await _stt.listen(
      onResult: (SpeechRecognitionResult r) {
        onWords(r.recognizedWords);
        if (r.finalResult) done();
      },
      listenOptions: SpeechListenOptions(
        localeId: locale,
        partialResults: true,
        listenMode: ListenMode.dictation,
        cancelOnError: true,
        pauseFor: const Duration(seconds: 3),
        listenFor: const Duration(seconds: 30),
      ),
    );
    return true;
  }

  /// Guard tapped stop: end now and deliver the words heard so far.
  static Future<void> stop() async {
    if (debugSpeech == null) await _stt.stop();
    _onDone?.call();
  }

  /// Screen closed: end without delivering anything.
  static Future<void> cancel() async {
    _onDone = null;
    _active = false;
    if (debugSpeech == null) await _stt.cancel();
  }

  static const _digitWords = {
    // English (and common mishearings)
    'zero': '0', 'oh': '0', 'one': '1', 'two': '2', 'to': '2', 'too': '2', 'three': '3', 'four': '4',
    'for': '4', 'five': '5', 'six': '6', 'seven': '7', 'eight': '8', 'nine': '9',
    // Punjabi
    'ਸਿਫ਼ਰ': '0', 'ਸਿਫਰ': '0', 'ਜ਼ੀਰੋ': '0', 'ਜੀਰੋ': '0', 'ਇੱਕ': '1', 'ਇਕ': '1', 'ਦੋ': '2', 'ਤਿੰਨ': '3',
    'ਚਾਰ': '4', 'ਪੰਜ': '5', 'ਛੇ': '6', 'ਸੱਤ': '7', 'ਸਤ': '7', 'ਅੱਠ': '8', 'ਅਠ': '8', 'ਨੌਂ': '9', 'ਨੌ': '9',
    // Hindi
    'शून्य': '0', 'ज़ीरो': '0', 'एक': '1', 'दो': '2', 'तीन': '3', 'चार': '4', 'पांच': '5', 'पाँच': '5',
    'छह': '6', 'छः': '6', 'सात': '7', 'आठ': '8', 'नौ': '9',
  };

  /// What the guard said → a search value: Gurmukhi / Devanagari digits and spoken
  /// single digits become 0-9 ("ਚਾਰ ਇੱਕ ਦੋ ਸੱਤ" → 4127, "truck 41 27" → 4127,
  /// "trailer T533" → T533). Other words ("truck", "number", …) are dropped.
  static String toSearchValue(String said) {
    final buffer = StringBuffer();
    for (final rune in said.runes) {
      if (rune >= 0x0A66 && rune <= 0x0A6F) {
        buffer.writeCharCode(0x30 + rune - 0x0A66); // ੦-੯
      } else if (rune >= 0x0966 && rune <= 0x096F) {
        buffer.writeCharCode(0x30 + rune - 0x0966); // ०-९
      } else {
        buffer.writeCharCode(rune);
      }
    }
    final out = StringBuffer();
    for (final raw in buffer.toString().split(RegExp(r'[\s,.\-–]+'))) {
      final token = raw.trim();
      if (token.isEmpty) continue;
      final word = _digitWords[token.toLowerCase()];
      if (word != null) {
        out.write(word);
      } else if (RegExp(r'\d').hasMatch(token) && RegExp(r'^[A-Za-z]?\d+[A-Za-z]?$').hasMatch(token)) {
        out.write(token.toUpperCase());
      }
    }
    return out.toString();
  }
}

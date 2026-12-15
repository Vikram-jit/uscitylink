import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:uscitylink/constant.dart';
import 'package:uscitylink/controller/user_preference_controller.dart';

class VoiceFillResult {
  final String transcript;
  final Map<String, dynamic> fields;
  VoiceFillResult(this.transcript, this.fields);
}

/// Sends the words the phone heard for one form card to POST /security/entries/voice.
/// Claude (on the server) turns them into that card's answers; nothing is submitted here.
class SecurityVoiceService {
  final _prefs = UserPreferenceController();

  Future<VoiceFillResult> fill({
    required String transcript,
    required String step,
    required String lang, // 'pa' | 'en'
    List<String> guards = const [],
  }) async {
    final token = await _prefs.getToken();
    final response = await http
        .post(
          Uri.parse('${Constant.url}/security/entries/voice'),
          headers: {
            'Content-Type': 'application/json',
            if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
          },
          body: jsonEncode({
            'step': step,
            'lang': lang,
            'transcript': transcript,
            if (guards.isNotEmpty) 'guards': guards,
          }),
        )
        .timeout(const Duration(seconds: 40));
    Map<String, dynamic>? json;
    try {
      json = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {}
    if (response.statusCode == 200 && json?['data'] is Map) {
      final data = json!['data'] as Map<String, dynamic>;
      return VoiceFillResult(
        (data['transcript'] ?? '').toString(),
        Map<String, dynamic>.from(data['fields'] ?? {}),
      );
    }
    throw Exception(json?['message'] ?? 'Voice service error (${response.statusCode}).');
  }
}

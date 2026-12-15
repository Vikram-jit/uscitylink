import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:uscitylink/constant.dart';
import 'package:uscitylink/controller/user_preference_controller.dart';

/// Multipart request that reports how many bytes have been sent.
class _ProgressMultipartRequest extends http.MultipartRequest {
  final void Function(int sent, int total) onProgress;

  _ProgressMultipartRequest(super.method, super.url, {required this.onProgress});

  @override
  http.ByteStream finalize() {
    final stream = super.finalize();
    final total = contentLength;
    var sent = 0;
    return http.ByteStream(stream.transform(
      StreamTransformer<List<int>, List<int>>.fromHandlers(
        handleData: (data, sink) {
          sent += data.length;
          onProgress(sent, total);
          sink.add(data);
        },
      ),
    ));
  }
}

/// Uploads one gate photo to POST /security/entries/images.
class SecurityEntryImageService {
  final _prefs = UserPreferenceController();

  /// Returns `{key, fileName, mimeType, size}`; [onProgress] gets 0.0–1.0.
  Future<Map<String, dynamic>> upload(
    File file, {
    required void Function(double progress) onProgress,
  }) async {
    final request = _ProgressMultipartRequest(
      'POST',
      Uri.parse('${Constant.url}/security/entries/images'),
      onProgress: (sent, total) {
        if (total > 0) onProgress((sent / total).clamp(0.0, 1.0));
      },
    );
    final token = await _prefs.getToken();
    if (token != null && token.isNotEmpty) {
      request.headers['Authorization'] = 'Bearer $token';
    }
    request.files.add(await http.MultipartFile.fromPath(
      'file',
      file.path,
      contentType: _mediaTypeFor(file.path),
    ));

    try {
      final streamed = await request.send().timeout(const Duration(minutes: 5));
      final body = await streamed.stream.bytesToString();
      Map<String, dynamic>? json;
      try {
        json = jsonDecode(body) as Map<String, dynamic>;
      } catch (_) {}
      if (streamed.statusCode == 201 || streamed.statusCode == 200) {
        final data = json?['data'];
        if (data is Map<String, dynamic> && data['key'] is String) return data;
      }
      throw Exception(json?['message'] ?? 'Upload failed (${streamed.statusCode}).');
    } on SocketException {
      throw Exception('No internet connection.');
    } on TimeoutException {
      throw Exception('Upload timed out.');
    }
  }

  MediaType _mediaTypeFor(String path) {
    final p = path.toLowerCase();
    if (p.endsWith('.png')) return MediaType('image', 'png');
    if (p.endsWith('.heic')) return MediaType('image', 'heic');
    if (p.endsWith('.heif')) return MediaType('image', 'heif');
    if (p.endsWith('.webp')) return MediaType('image', 'webp');
    return MediaType('image', 'jpeg');
  }
}

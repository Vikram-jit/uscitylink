import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uscitylink/constant.dart';
import 'package:uscitylink/controller/user_preference_controller.dart';
import 'package:uscitylink/services/security/security_entry_image_service.dart';

enum PendingState { waiting, sending, failed }

enum SendOutcome { sent, queued, failed }

/// One entry kept on the phone until the server has it.
class PendingEntry {
  final String ref;
  final String status; // 'entry' | 'depart'
  final String label; // e.g. "Truck 4127 · T533"
  final Map<String, dynamic> payload; // VehicleEntryPayload.toJson() without images
  final List<PendingPhoto> photos;

  /// New trailer license plate photo waiting to upload (sent as trailerPlatePhoto).
  final PendingPhoto? platePhoto;
  final DateTime createdAt;
  PendingState state;
  String? error;

  PendingEntry({
    required this.ref,
    required this.status,
    required this.label,
    required this.payload,
    required this.photos,
    this.platePhoto,
    required this.createdAt,
    this.state = PendingState.waiting,
    this.error,
  });

  Map<String, dynamic> toJson() => {
        'ref': ref,
        'status': status,
        'label': label,
        'payload': payload,
        'photos': photos.map((p) => p.toJson()).toList(),
        'platePhoto': platePhoto?.toJson(),
        'createdAt': createdAt.toIso8601String(),
        'state': state == PendingState.failed ? 'failed' : 'waiting',
        'error': error,
      };

  factory PendingEntry.fromJson(Map<String, dynamic> j) => PendingEntry(
        ref: j['ref'],
        status: j['status'],
        label: j['label'] ?? '',
        payload: Map<String, dynamic>.from(j['payload'] ?? {}),
        photos: (j['photos'] as List? ?? [])
            .map((p) => PendingPhoto.fromJson(Map<String, dynamic>.from(p)))
            .toList(),
        platePhoto: j['platePhoto'] == null
            ? null
            : PendingPhoto.fromJson(Map<String, dynamic>.from(j['platePhoto'])),
        createdAt: DateTime.tryParse(j['createdAt'] ?? '') ?? DateTime.now(),
        state: j['state'] == 'failed' ? PendingState.failed : PendingState.waiting,
        error: j['error'],
      );
}

class PendingPhoto {
  final String path; // copy in the app documents folder (null after upload is fine)
  final String? category; // seal / temp / alarm / paperwork / damage, null = general
  Map<String, dynamic>? uploaded; // {key, fileName, mimeType, size, category?}

  PendingPhoto({required this.path, this.uploaded, this.category});

  Map<String, dynamic> toJson() => {'path': path, 'uploaded': uploaded, 'category': category};
  factory PendingPhoto.fromJson(Map<String, dynamic> j) => PendingPhoto(
        path: j['path'],
        category: j['category'],
        uploaded: j['uploaded'] == null ? null : Map<String, dynamic>.from(j['uploaded']),
      );
}

/// Keeps vehicle entries on the phone and sends them (photos first, one by one, then the
/// entry) whenever the internet is there: right away, when the connection comes back,
/// and every minute while something is waiting. The server ignores a repeat of the same
/// `clientRef`, so a re-send after a dropped answer never saves twice.
class PendingEntryQueue extends GetxService {
  static const _prefKey = 'security_pending_entries_v1';

  static PendingEntryQueue get to =>
      Get.isRegistered<PendingEntryQueue>() ? Get.find<PendingEntryQueue>() : Get.put(PendingEntryQueue(), permanent: true);

  final items = <PendingEntry>[].obs;
  final _imageService = SecurityEntryImageService();
  final _prefs = UserPreferenceController();
  StreamSubscription? _connSub;
  Timer? _timer;
  bool _running = false;
  final _loaded = Completer<void>();

  int get waitingCount => items.where((e) => e.state != PendingState.failed).length;
  int get failedCount => items.where((e) => e.state == PendingState.failed).length;

  @override
  void onInit() {
    super.onInit();
    _load().then((_) => processNow());
    _connSub = Connectivity().onConnectivityChanged.listen((result) {
      if (!result.contains(ConnectivityResult.none)) processNow();
    });
    _timer = Timer.periodic(const Duration(seconds: 60), (_) {
      if (items.any((e) => e.state == PendingState.waiting)) processNow();
    });
  }

  @override
  void onClose() {
    _connSub?.cancel();
    _timer?.cancel();
    super.onClose();
  }

  Future<void> _load() async {
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString(_prefKey);
      if (raw != null) {
        items.assignAll((jsonDecode(raw) as List)
            .map((e) => PendingEntry.fromJson(Map<String, dynamic>.from(e))));
      }
    } catch (_) {}
    if (!_loaded.isCompleted) _loaded.complete();
  }

  Future<void> _save() async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_prefKey, jsonEncode(items.map((e) => e.toJson()).toList()));
  }

  Future<Directory> _dirFor(String ref) async {
    final docs = await getApplicationDocumentsDirectory();
    final dir = Directory('${docs.path}/pending_entries/$ref');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return dir;
  }

  /// Saves the entry on the phone, then tries to send it straight away.
  /// [uploadedPhotos] are already on the server; [localPhotos] still need uploading.
  Future<(SendOutcome, String?)> submit({
    required String ref,
    required String status,
    required String label,
    required Map<String, dynamic> payload,
    required List<Map<String, dynamic>> uploadedPhotos,
    required List<File> localPhotos,
    List<String?> localPhotoCategories = const [],
    File? localPlatePhoto,
  }) async {
    await _loaded.future;
    final dir = await _dirFor(ref);
    final photos = <PendingPhoto>[
      for (final u in uploadedPhotos) PendingPhoto(path: '', uploaded: u),
    ];
    for (var i = 0; i < localPhotos.length; i++) {
      final copy = await localPhotos[i].copy('${dir.path}/photo_$i${_ext(localPhotos[i].path)}');
      photos.add(PendingPhoto(
        path: copy.path,
        category: i < localPhotoCategories.length ? localPhotoCategories[i] : null,
      ));
    }
    PendingPhoto? platePhoto;
    if (localPlatePhoto != null) {
      final copy = await localPlatePhoto.copy('${dir.path}/plate${_ext(localPlatePhoto.path)}');
      platePhoto = PendingPhoto(path: copy.path);
    }
    final item = PendingEntry(
      ref: ref,
      platePhoto: platePhoto,
      status: status,
      label: label,
      payload: Map<String, dynamic>.from(payload)..remove('images'),
      photos: photos,
      createdAt: DateTime.now(),
    );
    items.add(item);
    await _save();

    await processNow().timeout(const Duration(seconds: 45), onTimeout: () {});
    final still = items.firstWhereOrNull((e) => e.ref == ref);
    if (still == null) return (SendOutcome.sent, null);
    if (still.state == PendingState.failed) return (SendOutcome.failed, still.error);
    return (SendOutcome.queued, null);
  }

  void retry(PendingEntry item) {
    item.state = PendingState.waiting;
    item.error = null;
    items.refresh();
    _save();
    processNow();
  }

  Future<void> remove(PendingEntry item) async {
    items.remove(item);
    await _save();
    _deleteFiles(item.ref);
  }

  /// Sends every waiting entry, oldest first. Safe to call any time.
  Future<void> processNow() async {
    if (_running) return;
    _running = true;
    try {
      await _loaded.future;
      for (final item in items.where((e) => e.state == PendingState.waiting).toList()) {
        item.state = PendingState.sending;
        items.refresh();
        final result = await _send(item);
        if (result == SendOutcome.sent) {
          items.remove(item);
          _deleteFiles(item.ref);
        } else if (result == SendOutcome.failed) {
          item.state = PendingState.failed;
        } else {
          item.state = PendingState.waiting;
          items.refresh();
          await _save();
          break; // no internet: stop for now, the next trigger tries again
        }
        items.refresh();
        await _save();
      }
    } finally {
      for (final e in items) {
        if (e.state == PendingState.sending) e.state = PendingState.waiting;
      }
      _running = false;
    }
  }

  Future<SendOutcome> _send(PendingEntry item) async {
    // 1. Photos, one by one. A photo that keeps failing on the server is dropped so the
    //    entry itself is never blocked by it (a required plate photo then fails the entry
    //    with the server's message, so the guard sees it).
    for (final photo in [if (item.platePhoto != null) item.platePhoto!, ...item.photos]) {
      if (photo.uploaded != null) continue;
      final file = File(photo.path);
      if (!file.existsSync()) continue;
      try {
        final up = await _imageService.upload(file, onProgress: (_) {});
        photo.uploaded = {...up, if (photo.category != null) 'category': photo.category};
        await _save();
      } on SocketException {
        return SendOutcome.queued;
      } on TimeoutException {
        return SendOutcome.queued;
      } catch (e) {
        final msg = e.toString();
        final fileRejected = msg.contains('too large') || msg.contains('Only image files');
        if (!fileRejected) return SendOutcome.queued; // network, session or server trouble: retry later
        // The server will never take this file: skip it so the entry still goes through.
        photo.uploaded = null;
        await file.delete().catchError((_) => file);
      }
    }

    // 2. The entry.
    final body = Map<String, dynamic>.from(item.payload)
      ..['clientRef'] = item.ref
      ..['trailerPlatePhoto'] = item.platePhoto?.uploaded ?? item.payload['trailerPlatePhoto']
      ..['images'] = item.photos.where((p) => p.uploaded != null).map((p) => p.uploaded).toList();
    try {
      final headers = {'Content-Type': 'application/json'};
      final token = await _prefs.getToken();
      if (token != null && token.isNotEmpty) headers['Authorization'] = 'Bearer $token';
      final res = await http
          .post(Uri.parse('${Constant.url}/security/entries'), headers: headers, body: jsonEncode(body))
          .timeout(const Duration(seconds: 25));
      if (res.statusCode == 200 || res.statusCode == 201) return SendOutcome.sent;
      if (res.statusCode == 400 || res.statusCode == 422) {
        String? message;
        try {
          message = (jsonDecode(res.body) as Map)['message']?.toString();
        } catch (_) {}
        item.error = message ?? 'The server did not accept this entry.';
        return SendOutcome.failed;
      }
      return SendOutcome.queued; // 401/5xx: try again later
    } on SocketException {
      return SendOutcome.queued;
    } on TimeoutException {
      return SendOutcome.queued;
    } on http.ClientException {
      return SendOutcome.queued;
    }
  }

  void _deleteFiles(String ref) async {
    try {
      final docs = await getApplicationDocumentsDirectory();
      final dir = Directory('${docs.path}/pending_entries/$ref');
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    } catch (_) {}
  }

  String _ext(String path) {
    final dot = path.lastIndexOf('.');
    return dot == -1 ? '.jpg' : path.substring(dot);
  }
}

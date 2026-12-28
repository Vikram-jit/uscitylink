import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:uscitylink/model/security/place_models.dart';
import 'package:uscitylink/model/security/security_driver_model.dart';
import 'package:uscitylink/model/security/security_trailer_model.dart';
import 'package:uscitylink/model/security/security_truck_model.dart';
import 'package:uscitylink/model/security/trailer_status_check_result.dart';
import 'package:uscitylink/model/security/vehicle_entry_payload.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uscitylink/services/security/pending_entry_queue.dart';
import 'package:uscitylink/services/security/security_entry_image_service.dart';
import 'package:uuid/uuid.dart';
import 'package:uscitylink/services/security/security_entry_service.dart';
import 'package:uscitylink/utils/utils.dart';

enum VehicleEntryStatus { entry, depart }

enum EntryPhotoState { waiting, uploading, done, failed }

/// One gate photo: uploads on its own, one after another, with progress 0.0–1.0.
/// [category] says which question it answers (seal, temp, alarm, paperwork, damage);
/// null = a general gate photo.
class EntryPhoto {
  final File file;
  final String? category;
  final progress = 0.0.obs;
  final state = EntryPhotoState.waiting.obs;
  String? error;
  Map<String, dynamic>? uploaded;

  EntryPhoto(this.file, {this.category});
}

/// Photo questions (same categories the web saves on daily_vehicle_entry_images).
class EntryPhotoCategory {
  static const seal = 'seal';
  static const temp = 'temp';
  static const alarm = 'alarm';
  static const paperwork = 'paperwork';
  static const damage = 'damage';
  static const truckAlarm = 'truck_alarm';
}

extension VehicleEntryStatusX on VehicleEntryStatus {
  String get apiValue => this == VehicleEntryStatus.entry ? 'entry' : 'depart';
  String get label => this == VehicleEntryStatus.entry ? 'Vehicle Entry' : 'Vehicle Exit';
}

/// Yard origin (1601 S Union Ave, Bakersfield, CA) — exact same fixed point
/// the web reference uses (dashboard.blade.php YARD_ORIGIN).
const double _kYardLat = 35.3352865;
const double _kYardLng = -119.0039316;

/// Hardcoded security guard roster — mirrors the web's <select name="security">
/// options exactly (dashboard.blade.php), not a DB-driven list.
const List<String> kSecurityGuardOptions = [
  'Gurmeet Singh',
  'Chanan Singh',
  'Ranjodh Singh',
  'Kamal',
  'Sucha Singh',
];

class VehicleEntryFormController extends GetxController {
  /// Delivery Schedule is filled on the web security dashboard only — hidden in the app.
  static const bool showDeliverySchedule = false;

  final VehicleEntryStatus status;
  late final List<Worker> _ruleWorkers;
  VehicleEntryFormController(this.status) {
    // SEALED appears only for a loaded trailer with Trailer Seal YES, and is then picked
    // for the guard; it goes away again if that stops being true.
    _ruleWorkers = [
      ever<String?>(seal, (_) => _syncSealedLoadLocks()),
      ever<String?>(emptyLoaded, (_) => _syncSealedLoadLocks()),
    ];
  }

  final _entryService = SecurityEntryService();
  final _imageService = SecurityEntryImageService();

  // ---- Gate photos (optional) ----
  final photos = <EntryPhoto>[].obs;
  bool _uploadingQueue = false;

  bool get photosUploading => photos.any((p) =>
      p.state.value == EntryPhotoState.waiting || p.state.value == EntryPhotoState.uploading);

  void addPhotos(List<File> files, {String? category}) {
    if (files.isEmpty) return;
    photos.addAll(files.map((f) => EntryPhoto(f, category: category)));
    _runUploadQueue();
  }

  List<EntryPhoto> photosFor(String? category) =>
      photos.where((p) => p.category == category).toList();

  /// A photo for a question that no longer applies (e.g. seal changed to NO) is not sent.
  bool _photoApplies(EntryPhoto p) {
    switch (p.category) {
      case null:
        return true;
      case EntryPhotoCategory.seal:
        return needsSealPhoto;
      case EntryPhotoCategory.temp:
        return needsTempPhoto;
      case EntryPhotoCategory.alarm:
        return needsAlarmDetails;
      case EntryPhotoCategory.paperwork:
        return needsPaperworkPhoto;
      case EntryPhotoCategory.damage:
        return needsDamagePhoto;
      case EntryPhotoCategory.truckAlarm:
        return needsTruckAlarmDetails;
      default:
        return false;
    }
  }

  List<EntryPhoto> get _photosToSend => photos.where(_photoApplies).toList();

  /// The uploaded-photo map sent to the server, tagged with its question.
  static Map<String, dynamic> _withCategory(EntryPhoto p) =>
      {...p.uploaded!, if (p.category != null) 'category': p.category};

  void removePhoto(EntryPhoto photo) {
    // A photo that is mid-upload finishes in the background; it just won't be linked.
    photos.remove(photo);
  }

  void retryPhoto(EntryPhoto photo) {
    photo.state.value = EntryPhotoState.waiting;
    photo.progress.value = 0;
    photo.error = null;
    photos.refresh();
    _runUploadQueue();
  }

  /// Uploads waiting photos strictly one at a time.
  Future<void> _runUploadQueue() async {
    if (_uploadingQueue) return;
    _uploadingQueue = true;
    try {
      while (true) {
        final next = photos.firstWhereOrNull((p) => p.state.value == EntryPhotoState.waiting);
        if (next == null) break;
        next.state.value = EntryPhotoState.uploading;
        next.progress.value = 0;
        try {
          next.uploaded = await _imageService.upload(
            next.file,
            onProgress: (v) => next.progress.value = v,
          );
          next.progress.value = 1;
          next.state.value = EntryPhotoState.done;
        } catch (e) {
          next.error = e.toString().replaceFirst('Exception: ', '');
          next.state.value = EntryPhotoState.failed;
        }
        photos.refresh();
      }
    } finally {
      _uploadingQueue = false;
    }
  }

  // ---- Trailer license plate check ----
  // Trailer has a plate photo on file: the guard answers "same?" — NO needs a new photo.
  // No photo on file: the guard may add one (optional). A new photo becomes the trailer's
  // current one on the server; the old one stays in its history.
  final plateMatch = Rxn<String>(); // 'yes' | 'no'
  final platePhoto = Rxn<EntryPhoto>();

  bool get trailerHasPlatePhoto => selectedTrailer.value?.hasPlatePhoto ?? false;
  bool get platePhotoRequired => trailerHasPlatePhoto && plateMatch.value == 'no';
  bool get showPlatePhotoPicker =>
      hasTrailer && (!trailerHasPlatePhoto || plateMatch.value == 'no');
  bool get platePhotoUploading {
    final s = platePhoto.value?.state.value;
    return s == EntryPhotoState.waiting || s == EntryPhotoState.uploading;
  }

  void setPlateMatch(String? v) {
    plateMatch.value = v;
    if (v == 'yes') platePhoto.value = null;
  }

  void setPlatePhoto(File file) {
    final photo = EntryPhoto(file);
    platePhoto.value = photo;
    _uploadPlatePhoto(photo);
  }

  void removePlatePhoto() => platePhoto.value = null;

  void retryPlatePhoto() {
    final photo = platePhoto.value;
    if (photo != null) _uploadPlatePhoto(photo);
  }

  void _resetPlateCheck() {
    plateMatch.value = null;
    platePhoto.value = null;
  }

  Future<void> _uploadPlatePhoto(EntryPhoto photo) async {
    photo.state.value = EntryPhotoState.uploading;
    photo.progress.value = 0;
    photo.error = null;
    platePhoto.refresh();
    try {
      photo.uploaded = await _imageService.upload(
        photo.file,
        onProgress: (v) => photo.progress.value = v,
      );
      photo.progress.value = 1;
      photo.state.value = EntryPhotoState.done;
    } catch (e) {
      photo.error = e.toString().replaceFirst('Exception: ', '');
      photo.state.value = EntryPhotoState.failed;
    }
    platePhoto.refresh();
  }

  /// The plate photo when it should go with this entry (not when the guard said "same").
  EntryPhoto? get _platePhotoToSend =>
      (hasTrailer && plateMatch.value != 'yes') ? platePhoto.value : null;

  var loadingFormData = false.obs;
  var submitting = false.obs;

  var trucks = <SecurityTruckModel>[].obs;
  var trailers = <SecurityTrailerModel>[].obs;
  var drivers = <SecurityDriverModel>[].obs;

  var selectedTruck = Rxn<SecurityTruckModel>();
  var selectedTrailer = Rxn<SecurityTrailerModel>();

  var truckLicensePlateController = TextEditingController();
  var trailerLicensePlateController = TextEditingController();
  var truckFuel = Rxn<String>();
  var trailerFuel = Rxn<String>();

  var emptyLoaded = Rxn<String>(); // 'empty' | 'loaded'
  var loadType = Rxn<String>(); // 'refer' | 'dry'

  // Truck-level inspection checklist — required once a truck is selected,
  // regardless of whether a trailer is attached.
  var truckKeyAttached = Rxn<String>();
  var truckMatt = Rxn<String>();
  var logBookStand = Rxn<String>();
  var securityGuardInspect = Rxn<String>();
  var prePass = Rxn<String>();
  var truckPaperwork = Rxn<String>();
  // Truck has its own Log Book (NO → remark) and Any Alarm (YES → details + photo).
  var truckLogBook = Rxn<String>();
  var truckLogBookRemark = Rxn<String>();
  var truckAlarm = Rxn<String>();
  var truckAlarmDescriptionController = TextEditingController();

  var spareTyre = Rxn<String>();
  var damage = Rxn<String>();
  var fireExt = Rxn<String>();
  var warningTriangles = Rxn<String>();
  var seal = Rxn<String>();
  var alartm = Rxn<String>();
  var loadLocks = Rxn<String>(); // 'yes' | 'no' | 'sealed' (sealed: loaded + seal YES only)

  // Same add-ons as the web security dashboard.
  var registration = Rxn<String>(); // Paper Work (empty trailer)
  var bol = Rxn<String>(); // Do you have BOL? (loaded trailer)
  var scale = Rxn<String>(); // Scale (loaded trailer)
  var loadLockCountController = TextEditingController();
  var alarmDescriptionController = TextEditingController();

  var damageDescriptionController = TextEditingController();
  var setTempController = TextEditingController();
  var runningTempController = TextEditingController();
  var descriptionController = TextEditingController();

  var logBookOk = Rxn<String>();
  var logBookRemark = Rxn<String>();
  var fuelCard = Rxn<String>();
  var fuelCardRemarkController = TextEditingController();

  var selectedDriverIds = <int>[].obs;

  var deliveryAddressController = TextEditingController();
  var deliveryCity = ''.obs;
  var deliveryState = ''.obs;
  var deliveryZipcode = ''.obs;
  var deliveryCountry = ''.obs;
  var deliveryLat = Rxn<double>();
  var deliveryLng = Rxn<double>();
  var deliveryDistanceMiles = Rxn<double>();
  var deliveryDurationMinutes = Rxn<int>();
  var deliverAt = Rxn<DateTime>();
  var departureAt = Rxn<DateTime>();

  var selectedSecurity = Rxn<String>();

  bool get hasTrailer => selectedTrailer.value != null;
  bool get isLoaded => emptyLoaded.value == 'loaded';
  bool get isEmptyTrailer => emptyLoaded.value == 'empty';
  bool get isRefer => loadType.value == 'refer';

  /// Loaded + Trailer Seal YES: Load Locks is asked too, with SEALED picked by default.
  bool get isSealedLoaded => hasTrailer && isLoaded && seal.value == 'yes';
  bool get asksLoadLocks => hasTrailer && (isEmptyTrailer || isSealedLoaded);
  bool get needsLoadLockCount => asksLoadLocks && loadLocks.value == 'yes';
  bool get needsPaperworkPhoto => hasTrailer && isEmptyTrailer && registration.value == 'yes';
  bool get needsDamagePhoto => hasTrailer && isEmptyTrailer && damage.value == 'yes';
  bool get needsSealPhoto => isSealedLoaded;
  bool get needsTempPhoto => hasTrailer && isLoaded && isRefer;
  /// Trailer Any Alarm is asked as soon as a trailer is picked.
  bool get asksTrailerAlarm => hasTrailer;
  bool get needsAlarmDetails => asksTrailerAlarm && alartm.value == 'yes';
  bool get needsTruckAlarmDetails => selectedTruck.value != null && truckAlarm.value == 'yes';

  void _syncSealedLoadLocks() {
    if (isSealedLoaded) {
      if (loadLocks.value == null || loadLocks.value == 'no') loadLocks.value = 'sealed';
    } else if (loadLocks.value == 'sealed') {
      loadLocks.value = null;
    }
  }

  @override
  void onInit() {
    super.onInit();
    fetchFormData();
  }

  /// Shows the list saved on the phone at once, then swaps in the fresh list from
  /// the server when it arrives, so the form never waits on the network to open.
  Future<void> fetchFormData() async {
    final cached = await _entryService.cachedFormData();
    if (cached != null) {
      trucks.value = cached.trucks;
      trailers.value = cached.trailers;
      drivers.value = cached.drivers;
    } else {
      loadingFormData.value = true;
    }
    try {
      final response = await _entryService.getFormData();
      trucks.value = response.data.trucks;
      trailers.value = response.data.trailers;
      drivers.value = response.data.drivers;
      // A truck/trailer picked from the saved list: point it at the fresh copy
      // (the plate the guard may have edited is left alone).
      final truckId = selectedTruck.value?.id;
      if (truckId != null) {
        selectedTruck.value = trucks.firstWhereOrNull((t) => t.id == truckId) ?? selectedTruck.value;
      }
      final trailerId = selectedTrailer.value?.id;
      if (trailerId != null) {
        selectedTrailer.value = trailers.firstWhereOrNull((t) => t.id == trailerId) ?? selectedTrailer.value;
      }
    } catch (error) {
      if (cached == null) Utils.snackBar('Error', error.toString());
    } finally {
      loadingFormData.value = false;
    }
  }

  void selectTruck(SecurityTruckModel? truck) {
    selectedTruck.value = truck;
    truckLicensePlateController.text = truck?.licensePlateNumber ?? '';
  }

  void selectTrailer(SecurityTrailerModel? trailer) {
    if (trailer?.id != selectedTrailer.value?.id) _resetPlateCheck();
    selectedTrailer.value = trailer;
    trailerLicensePlateController.text = trailer?.licensePlateNumber ?? '';
    if (trailer == null) {
      emptyLoaded.value = null;
    }
  }

  void selectReadyTrailer(ReadyTrailerOption option) {
    SecurityTrailerModel? match;
    for (final t in trailers) {
      if (t.id == option.id) {
        match = t;
        break;
      }
    }
    selectTrailer(match ?? SecurityTrailerModel(id: option.id, number: option.number));
  }

  /// Runs the "empty trailer not ready" check only when it applies — mirrors the web's
  /// verifyTrailerReadiness(): Exit only, and only once Empty is selected. Best-effort: a
  /// network error is treated as "allow through" (returns null), matching the web's own
  /// fetch-catch behavior of not blocking on a check failure.
  Future<TrailerStatusCheckResult?> checkTrailerReadiness() async {
    if (status != VehicleEntryStatus.depart) return null;
    if (emptyLoaded.value != 'empty') return null;
    final trailerId = selectedTrailer.value?.id;
    if (trailerId == null) return null;

    try {
      final response = await _entryService.checkTrailerStatus(trailerId);
      return response.data.blocked ? response.data : null;
    } catch (e) {
      return null;
    }
  }

  static String readyStatusLabel(String? raw) {
    switch (raw) {
      case 'not-ready':
        return 'not ready';
      case 'processing':
        return 'processing';
      case 'out-of-yard':
        return 'out of yard';
      default:
        return raw ?? '';
    }
  }

  void applyPlaceDetails(PlaceDetails details) {
    deliveryCity.value = details.city;
    deliveryState.value = details.state;
    deliveryZipcode.value = details.zipcode;
    deliveryCountry.value = details.country;
    deliveryLat.value = details.lat;
    deliveryLng.value = details.lng;
    if (details.lat != null && details.lng != null) {
      _calculateRoute(details.lat!, details.lng!);
    }
  }

  // Straight-line distance × a circuity correction factor (same buckets as
  // the web's estimateRouteFallback), then a flat 55mph time model — this
  // reproduces the web app's actual time math exactly (it discards the live
  // Directions API duration and always recomputes minutes this same way).
  void _calculateRoute(double lat, double lng) {
    final straightMiles = _haversineMiles(_kYardLat, _kYardLng, lat, lng);
    final factor =
        straightMiles <= 100 ? 1.30 : (straightMiles <= 500 ? 1.20 : 1.13);
    final roadMiles = straightMiles * factor;
    final minutes = ((roadMiles / 55) * 60).round();
    deliveryDistanceMiles.value = double.parse(roadMiles.toStringAsFixed(2));
    deliveryDurationMinutes.value = minutes;
    recomputeDepartureAt();
  }

  double _haversineMiles(double lat1, double lng1, double lat2, double lng2) {
    const r = 3958.8; // Earth radius in miles
    double toRad(double deg) => deg * (math.pi / 180);
    final dLat = toRad(lat2 - lat1);
    final dLng = toRad(lng2 - lng1);
    final a = math.sin(dLat / 2) * math.sin(dLat / 2) +
        math.cos(toRad(lat1)) *
            math.cos(toRad(lat2)) *
            math.sin(dLng / 2) *
            math.sin(dLng / 2);
    final c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a));
    return r * c;
  }

  bool get _isCaliforniaDelivery {
    final state = deliveryState.value.trim().toLowerCase();
    return state == 'california' || state == 'ca';
  }

  /// e.g. "200.0 mi from yard • Est: 3.6 hr + Grace (25%): 0.9 hr = Total: 4.5 hr
  /// (estimated)" — mirrors the web's applyRouteResult() banner text exactly.
  String? get routeInfoLabel {
    final miles = deliveryDistanceMiles.value;
    final minutes = deliveryDurationMinutes.value;
    if (miles == null || minutes == null) return null;

    final graceFactor = _isCaliforniaDelivery ? 1.25 : 1.05;
    final gracePercentLabel = _isCaliforniaDelivery ? '25%' : '5%';
    final estHours = minutes / 60;
    final graceHours = estHours * (graceFactor - 1);
    final totalHours = estHours * graceFactor;
    String fmt(double h) => ((h * 10).round() / 10).toStringAsFixed(1);

    return '${miles.toStringAsFixed(1)} mi from yard • '
        'Est: ${fmt(estHours)} hr + Grace ($gracePercentLabel): ${fmt(graceHours)} hr '
        '= Total: ${fmt(totalHours)} hr (estimated)';
  }

  void setDeliverAt(DateTime dt) {
    deliverAt.value = dt;
    recomputeDepartureAt();
  }

  void recomputeDepartureAt() {
    final minutes = deliveryDurationMinutes.value;
    final deliver = deliverAt.value;
    if (minutes == null || deliver == null) return;
    final graceFactor = _isCaliforniaDelivery ? 1.25 : 1.05;
    final bufferedMinutes = (minutes * graceFactor).round();
    departureAt.value = deliver.subtract(Duration(minutes: bufferedMinutes));
  }

  /// Mirrors the backend's required-field rules so the guard sees a clear
  /// message before a network round trip, not just a generic API error.
  String? validate() {
    if (selectedSecurity.value == null) return 'Please select a security guard.';
    if (selectedTruck.value == null) return 'Please select a truck.';
    if (truckFuel.value == null) return 'Please select truck fuel.';
    if (truckLicensePlateController.text.trim().isEmpty) {
      return 'Truck license plate is required.';
    }

    final truckChecklist = <String, String?>{
      'Truck Key Attached': truckKeyAttached.value,
      'Truck Matt': truckMatt.value,
      'Log Book Stand': logBookStand.value,
      'Log Book (Truck)': truckLogBook.value,
      'Pre Pass': prePass.value,
      'Paperwork': truckPaperwork.value,
      'Any Alarm (Truck)': truckAlarm.value,
    };
    for (final entry in truckChecklist.entries) {
      if (entry.value == null) return '${entry.key} is required.';
    }
    if (needsTruckAlarmDetails) {
      if (truckAlarmDescriptionController.text.trim().isEmpty) return 'Please enter the truck alarm details.';
      if (photosFor(EntryPhotoCategory.truckAlarm).isEmpty) return 'Please add a photo of the truck alarm.';
    }

    if (hasTrailer) {
      if (trailerFuel.value == null) return 'Please select trailer fuel.';
      if (trailerLicensePlateController.text.trim().isEmpty) {
        return 'Trailer license plate is required.';
      }
      if (trailerHasPlatePhoto && plateMatch.value == null) {
        return 'Is the trailer license plate the same as the photo? Please answer Yes or No.';
      }
      if (platePhotoRequired && platePhoto.value == null) {
        return 'The plate is not the same: please take a new photo of the trailer license plate.';
      }
      if (emptyLoaded.value == null) return 'Please choose Empty or Loaded.';

      final requiredToggles = <String, String?>{
        // Spare tire / Paper Work / Damage are asked for an empty trailer only (like the web).
        if (isEmptyTrailer) 'Spare Tyre': spareTyre.value,
        if (isEmptyTrailer) 'Registration': registration.value,
        'Log Book (Trailer)': logBookOk.value,
        'Fire Ext.': fireExt.value,
        'Warning Triangles': warningTriangles.value,
        if (isEmptyTrailer) 'Damage': damage.value,
      };
      for (final entry in requiredToggles.entries) {
        if (entry.value == null) return '${entry.key} is required.';
      }

      if (isLoaded) {
        if (loadType.value == null) return 'Please select load type.';
        if (bol.value == null) return 'Please answer "Do you have BOL?".';
        if (scale.value == null) return 'Please answer Scale.';
        if (seal.value == null) return 'Please answer Seal.';
        if (needsSealPhoto && photosFor(EntryPhotoCategory.seal).isEmpty) {
          return 'Please add a photo of the trailer seal.';
        }

        if (showDeliverySchedule) {
          if (deliveryAddressController.text.trim().isEmpty) {
            return 'Delivery address is required.';
          }
          if (deliverAt.value == null) return 'Deliver At is required.';
          if (deliverAt.value!.isBefore(DateTime.now())) {
            return 'Deliver At time cannot be in the past.';
          }
        }
        if (isRefer) {
          if (setTempController.text.trim().isEmpty) {
            return 'Set Temp is required.';
          }
          if (runningTempController.text.trim().isEmpty) {
            return 'Running Temp is required.';
          }
          if (photosFor(EntryPhotoCategory.temp).isEmpty) {
            return 'Please add a photo of the set / running temp.';
          }
        }
      }

      if (asksTrailerAlarm) {
        if (alartm.value == null) return 'Please answer Any Alarm for the trailer.';
        if (needsAlarmDetails) {
          if (alarmDescriptionController.text.trim().isEmpty) return 'Please enter the alarm details.';
          if (photosFor(EntryPhotoCategory.alarm).isEmpty) return 'Please add a photo of the alarm.';
        }
      }

      if (isEmptyTrailer) {
        if (needsPaperworkPhoto && photosFor(EntryPhotoCategory.paperwork).isEmpty) {
          return 'Please add a photo of the trailer side where the registration is attached.';
        }
        if (needsDamagePhoto && photosFor(EntryPhotoCategory.damage).isEmpty) {
          return 'Please add a photo of the damage.';
        }
      }

      if (asksLoadLocks) {
        if (loadLocks.value == null) return 'Please answer Load Locks.';
        if (needsLoadLockCount) {
          final n = int.tryParse(loadLockCountController.text.trim());
          if (n == null || n < 1 || n > 50) return 'Enter how many load locks (1–50).';
        }
      }
    }
    // Asked at the bottom, next to the Security name (sign-off).
    if (securityGuardInspect.value == null) return 'Did Security Guard Inspect is required.';
    return null;
  }

  /// Everything the guard filled in, shaped for POST /security/entries.
  VehicleEntryPayload buildPayload({
    List<Map<String, dynamic>> images = const [],
    String? clientRef,
    Map<String, dynamic>? trailerPlatePhoto,
  }) {
    return VehicleEntryPayload(
      images: images,
      clientRef: clientRef,
      trailerPlateMatch: (hasTrailer && trailerHasPlatePhoto) ? plateMatch.value : null,
      trailerPlatePhoto: trailerPlatePhoto,
      formVersion: 2,
      registration: (hasTrailer && isEmptyTrailer) ? registration.value : null,
      bol: (hasTrailer && isLoaded) ? bol.value : null,
      loadLockCount: needsLoadLockCount ? int.tryParse(loadLockCountController.text.trim()) : null,
      alarmDescription: needsAlarmDetails ? alarmDescriptionController.text.trim() : null,
      status: status.apiValue,
      truckId: selectedTruck.value?.id,
      truckFuel: truckFuel.value,
      truckLicensePlate: truckLicensePlateController.text.trim(),
      security: selectedSecurity.value,
      trailerId: selectedTrailer.value?.id,
      trailerFuel: hasTrailer ? trailerFuel.value : null,
      trailerLicensePlate:
          hasTrailer ? trailerLicensePlateController.text.trim() : null,
      emptyLoaded: hasTrailer ? emptyLoaded.value : null,
      loadType: isLoaded ? loadType.value : null,
      truckKeyAttached: truckKeyAttached.value,
      truckMatt: truckMatt.value,
      logBookStand: logBookStand.value,
      securityGuardInspect: securityGuardInspect.value,
      prePass: prePass.value,
      truckPaperwork: truckPaperwork.value,
      truckLogBook: truckLogBook.value,
      truckLogBookRemark: truckLogBook.value == 'no' ? truckLogBookRemark.value : null,
      truckAlarm: truckAlarm.value,
      truckAlarmDescription: needsTruckAlarmDetails ? truckAlarmDescriptionController.text.trim() : null,
      scale: (hasTrailer && isLoaded) ? scale.value : null,
      anualInspection: hasTrailer ? logBookOk.value : null,
      spareTyre: (hasTrailer && isEmptyTrailer) ? spareTyre.value : null,
      damage: (hasTrailer && isEmptyTrailer) ? damage.value : null,
      damageDescription:
          needsDamagePhoto ? damageDescriptionController.text.trim() : null,
      fireExt: hasTrailer ? fireExt.value : null,
      warningTriangles: hasTrailer ? warningTriangles.value : null,
      seal: isLoaded ? seal.value : null,
      alartm: asksTrailerAlarm ? alartm.value : null,
      loadLocks: asksLoadLocks ? loadLocks.value : null,
      setTemp: isRefer ? setTempController.text.trim() : null,
      runningTemp: isRefer ? runningTempController.text.trim() : null,
      driverIds: selectedDriverIds,
      description: descriptionController.text.trim(),
      logBookRemark: (hasTrailer && logBookOk.value == 'no') ? logBookRemark.value : null,
      fuelCard: fuelCard.value,
      fuelCardRemark:
          fuelCard.value == 'no' ? fuelCardRemarkController.text.trim() : null,
      deliveryAddress:
          (isLoaded && showDeliverySchedule) ? deliveryAddressController.text.trim() : null,
      deliveryCity: (isLoaded && showDeliverySchedule) ? deliveryCity.value : null,
      deliveryState: (isLoaded && showDeliverySchedule) ? deliveryState.value : null,
      deliveryZipcode: (isLoaded && showDeliverySchedule) ? deliveryZipcode.value : null,
      deliveryCountry: (isLoaded && showDeliverySchedule) ? deliveryCountry.value : null,
      deliveryLat: (isLoaded && showDeliverySchedule) ? deliveryLat.value : null,
      deliveryLng: (isLoaded && showDeliverySchedule) ? deliveryLng.value : null,
      deliveryDistanceMiles: (isLoaded && showDeliverySchedule) ? deliveryDistanceMiles.value : null,
      deliveryDurationMinutes: (isLoaded && showDeliverySchedule) ? deliveryDurationMinutes.value : null,
      deliverAt: (isLoaded && showDeliverySchedule) ? deliverAt.value?.toIso8601String() : null,
      departureAt: (isLoaded && showDeliverySchedule) ? departureAt.value?.toIso8601String() : null,
    );
  }

  // ---- Easy wizard support ----------------------------------------------------------

  static const _lastGuardKey = 'security_last_guard';

  /// The guard picked last time on this phone (the wizard skips the "Who are you?" step).
  Future<String?> loadRememberedGuard() async {
    final p = await SharedPreferences.getInstance();
    final name = p.getString(_lastGuardKey);
    if (name != null && kSecurityGuardOptions.contains(name)) {
      selectedSecurity.value ??= name;
      return name;
    }
    return null;
  }

  Future<void> rememberGuard(String name) async {
    selectedSecurity.value = name;
    final p = await SharedPreferences.getInstance();
    await p.setString(_lastGuardKey, name);
  }

  String get summaryLabel {
    final parts = <String>[
      if (selectedTruck.value?.number != null) 'Truck ${selectedTruck.value!.number}',
      if (selectedTrailer.value?.number != null) 'Trailer ${selectedTrailer.value!.number}',
    ];
    return parts.isEmpty ? status.label : parts.join(' · ');
  }

  /// Saves the entry through the phone's send queue (works with no internet).
  /// Photos already uploaded go along as keys; the rest are copied and uploaded later.
  Future<(SendOutcome, String?)> submitViaQueue() async {
    final error = validate();
    if (error != null) return (SendOutcome.failed, error);
    submitting.value = true;
    try {
      final send = _photosToSend;
      final uploaded = send
          .where((p) => p.state.value == EntryPhotoState.done && p.uploaded != null)
          .map(_withCategory)
          .toList();
      final pending = send.where((p) => p.state.value != EntryPhotoState.done || p.uploaded == null);
      final local = pending.map((p) => p.file).toList();
      final localCategories = pending.map((p) => p.category).toList();
      final plate = _platePhotoToSend;
      final plateDone = plate != null && plate.state.value == EntryPhotoState.done && plate.uploaded != null;
      final ref = const Uuid().v4();
      return await PendingEntryQueue.to.submit(
        ref: ref,
        status: status.apiValue,
        label: '${status.label} · $summaryLabel',
        payload: buildPayload(clientRef: ref, trailerPlatePhoto: plateDone ? plate.uploaded : null).toJson(),
        uploadedPhotos: uploaded,
        localPhotos: local,
        localPhotoCategories: localCategories,
        localPlatePhoto: (plate != null && !plateDone) ? plate.file : null,
      );
    } finally {
      submitting.value = false;
    }
  }

  /// Puts answers understood from the guard's voice into the form.
  /// Returns the keys that were filled, so the screen can highlight them.
  List<String> applyVoiceFields(Map<String, dynamic> f) {
    final filled = <String>[];
    void yn(String key, Rxn<String> rx) {
      final v = f[key];
      if (v == 'yes' || v == 'no') {
        rx.value = v;
        filled.add(key);
      }
    }

    if (f['security'] is String && kSecurityGuardOptions.contains(f['security'])) {
      rememberGuard(f['security']);
      filled.add('security');
    }
    if (f['truckId'] != null) {
      final t = trucks.firstWhereOrNull((t) => t.id == f['truckId']);
      if (t != null) {
        selectTruck(t);
        filled.add('truckId');
      }
    }
    if (f['truckFuel'] is String) {
      truckFuel.value = f['truckFuel'];
      filled.add('truckFuel');
    }
    yn('truckKeyAttached', truckKeyAttached);
    yn('truckMatt', truckMatt);
    yn('logBookStand', logBookStand);
    yn('securityGuardInspect', securityGuardInspect);
    if (f['hasTrailer'] == false) {
      selectTrailer(null);
      filled.add('hasTrailer');
    }
    if (f['trailerId'] != null) {
      final t = trailers.firstWhereOrNull((t) => t.id == f['trailerId']);
      if (t != null) {
        selectTrailer(t);
        filled.add('trailerId');
      }
    }
    if (f['trailerFuel'] is String) {
      trailerFuel.value = f['trailerFuel'];
      filled.add('trailerFuel');
    }
    if (f['emptyLoaded'] == 'empty' || f['emptyLoaded'] == 'loaded') {
      emptyLoaded.value = f['emptyLoaded'];
      filled.add('emptyLoaded');
    }
    if (f['loadType'] == 'refer' || f['loadType'] == 'dry') {
      loadType.value = f['loadType'];
      filled.add('loadType');
    }
    if (f['setTemp'] is num) {
      setTempController.text = _num(f['setTemp']);
      filled.add('setTemp');
    }
    if (f['runningTemp'] is num) {
      runningTempController.text = _num(f['runningTemp']);
      filled.add('runningTemp');
    }
    yn('seal', seal);
    yn('alartm', alartm);
    yn('loadLocks', loadLocks);
    yn('spareTyre', spareTyre);
    yn('fireExt', fireExt);
    yn('warningTriangles', warningTriangles);
    yn('damage', damage);
    if (f['damageDescription'] is String) {
      damageDescriptionController.text = f['damageDescription'];
      filled.add('damageDescription');
    }
    if (f['deliveryAddressText'] is String) {
      deliveryAddressController.text = f['deliveryAddressText'];
      filled.add('deliveryAddressText');
    }
    if (f['driverIds'] is List) {
      final ids = (f['driverIds'] as List)
          .map((e) => e is int ? e : int.tryParse('$e'))
          .whereType<int>()
          .where((id) => drivers.any((d) => d.id == id))
          .toList();
      if (ids.isNotEmpty) {
        selectedDriverIds.value = {...selectedDriverIds, ...ids}.toList();
        filled.add('driverIds');
      }
    }
    yn('logBookOk', logBookOk);
    if (f['logBookRemark'] is String) {
      logBookRemark.value = f['logBookRemark'];
      filled.add('logBookRemark');
    }
    yn('fuelCard', fuelCard);
    if (f['fuelCardRemark'] is String) {
      fuelCardRemarkController.text = f['fuelCardRemark'];
      filled.add('fuelCardRemark');
    }
    return filled;
  }

  String _num(dynamic v) {
    final d = (v as num).toDouble();
    return d == d.roundToDouble() ? d.toInt().toString() : d.toString();
  }

  Future<bool> submit() async {
    final error = validate();
    if (error != null) {
      Utils.snackBar('Missing Information', error);
      return false;
    }

    final send = _photosToSend;
    if (send.any((p) =>
        p.state.value == EntryPhotoState.waiting || p.state.value == EntryPhotoState.uploading)) {
      Utils.snackBar('Photos uploading', 'Please wait until all photos finish uploading.');
      return false;
    }
    if (send.any((p) => p.state.value == EntryPhotoState.failed)) {
      Utils.snackBar('Photo upload failed', 'Retry or remove the photos marked as failed.');
      return false;
    }
    final plate = _platePhotoToSend;
    if (plate != null && platePhotoUploading) {
      Utils.snackBar('Photo uploading', 'Please wait until the license plate photo finishes uploading.');
      return false;
    }
    if (plate != null && plate.state.value == EntryPhotoState.failed) {
      Utils.snackBar('Photo upload failed', 'Retry or remove the license plate photo.');
      return false;
    }

    submitting.value = true;
    final payload = buildPayload(
      trailerPlatePhoto: plate?.uploaded,
      images: send
          .where((p) => p.state.value == EntryPhotoState.done && p.uploaded != null)
          .map(_withCategory)
          .toList(),
    );

    try {
      final response = await _entryService.submitEntry(payload);
      submitting.value = false;
      Utils.snackBar('Success', response.message);
      return true;
    } catch (e) {
      submitting.value = false;
      Utils.snackBar('Error', e.toString());
      return false;
    }
  }

  @override
  void onClose() {
    truckLicensePlateController.dispose();
    trailerLicensePlateController.dispose();
    damageDescriptionController.dispose();
    setTempController.dispose();
    runningTempController.dispose();
    descriptionController.dispose();
    deliveryAddressController.dispose();
    fuelCardRemarkController.dispose();
    loadLockCountController.dispose();
    alarmDescriptionController.dispose();
    truckAlarmDescriptionController.dispose();
    for (final w in _ruleWorkers) {
      w.dispose();
    }
    super.onClose();
  }
}

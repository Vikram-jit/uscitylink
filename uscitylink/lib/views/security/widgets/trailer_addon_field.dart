import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:uscitylink/controller/vehicle_entry_form_controller.dart';
import 'package:uscitylink/views/security/security_strings.dart';

import 'choice_pills.dart';
import 'compact_yes_no_toggle.dart';
import 'entry_photos_field.dart';
import 'labeled_dropdown.dart';
import 'labeled_text_field.dart';

/// The trailer add-on questions the web security dashboard asks. Each part shows only
/// when it applies, so the forms can drop them in where they belong:
///  - empty trailer: Paper Work (YES → photo), Damage photo, Load Locks (YES → how many)
///  - loaded trailer: BOL, Seal photo, Load Locks with SEALED (seal YES), temp photo
///    (refer), alarm details + photo (alarm YES)
enum TrailerAddonPart {
  paperwork,
  damagePhotos,
  loadLocks,
  bol,
  scale,
  sealPhotos,
  tempPhotos,
  alarm,
  trailerLogBook,
  truckLogBook,
  truckAlarm,
}

class TrailerAddonField extends StatelessWidget {
  final VehicleEntryFormController controller;
  final TrailerAddonPart part;
  final Color accentColor;
  final bool tablet;

  /// The wizard draws its own big Yes/No rows and uses this only for the extras.
  final bool extrasOnly;

  const TrailerAddonField({
    super.key,
    required this.controller,
    required this.part,
    required this.accentColor,
    this.tablet = false,
    this.extrasOnly = false,
  });

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      final c = controller;
      // Read the values this part depends on so Obx rebuilds when they change.
      c.selectedTrailer.value;
      c.emptyLoaded.value;
      c.loadType.value;
      c.seal.value;
      c.alartm.value;
      c.damage.value;
      c.registration.value;
      c.bol.value;
      c.loadLocks.value;
      c.scale.value;
      c.logBookOk.value;
      c.logBookRemark.value;
      c.truckLogBook.value;
      c.truckLogBookRemark.value;
      c.truckAlarm.value;
      c.selectedTruck.value;
      c.photos.length;

      final children = _build(c);
      if (children.isEmpty) return const SizedBox.shrink();
      return Padding(
        padding: EdgeInsets.only(top: tablet ? 12 : 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
      );
    });
  }

  List<Widget> _build(VehicleEntryFormController c) {
    switch (part) {
      case TrailerAddonPart.paperwork:
        if (!(c.hasTrailer && c.isEmptyTrailer)) return [];
        return [
          if (!extrasOnly) _yn(st('c_paperwork'), c.registration),
          if (c.needsPaperworkPhoto) _photos(st('paperwork_photo'), EntryPhotoCategory.paperwork),
        ];
      case TrailerAddonPart.damagePhotos:
        if (!c.needsDamagePhoto) return [];
        return [_photos(st('damage_photo_req'), EntryPhotoCategory.damage)];
      case TrailerAddonPart.loadLocks:
        if (!c.asksLoadLocks) return [];
        return [
          if (!extrasOnly)
            c.isSealedLoaded
                ? ChoicePills(
                    label: st('c_loadlocks'),
                    required: true,
                    value: c.loadLocks.value,
                    options: [
                      ChoicePillOption('yes', st('yes'), const Color(0xFF16A34A)),
                      ChoicePillOption('no', st('no'), const Color(0xFFDC2626)),
                      ChoicePillOption('sealed', st('sealed'), const Color(0xFF2563EB)),
                    ],
                    onChanged: (v) => c.loadLocks.value = v,
                  )
                : _yn(st('c_loadlocks'), c.loadLocks),
          if (c.needsLoadLockCount) ...[
            const SizedBox(height: 8),
            LabeledTextField(
              label: st('load_lock_count'),
              required: true,
              controller: c.loadLockCountController,
              keyboardType: TextInputType.number,
              hint: '1 – 50',
            ),
          ],
        ];
      case TrailerAddonPart.bol:
        if (!(c.hasTrailer && c.isLoaded)) return [];
        return [
          if (!extrasOnly) _yn(st('c_bol'), c.bol),
          if (c.bol.value == 'no')
            Padding(
              padding: const EdgeInsets.only(top: 4, bottom: 4),
              child: Text(
                st('bol_no_note'),
                style: TextStyle(
                  fontSize: tablet ? 14 : 12.5,
                  color: const Color(0xFFB45309),
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
        ];
      case TrailerAddonPart.scale:
        if (!(c.hasTrailer && c.isLoaded) || extrasOnly) return [];
        return [_yn(st('c_scale'), c.scale)];
      case TrailerAddonPart.trailerLogBook:
        if (!c.hasTrailer) return [];
        return [
          if (!extrasOnly) _yn(st('c_logbook'), c.logBookOk),
          if (c.logBookOk.value == 'no') _remark(c.logBookRemark),
        ];
      case TrailerAddonPart.truckLogBook:
        if (c.selectedTruck.value == null) return [];
        return [
          if (!extrasOnly) _yn(st('c_truck_logbook'), c.truckLogBook),
          if (c.truckLogBook.value == 'no') _remark(c.truckLogBookRemark),
        ];
      case TrailerAddonPart.truckAlarm:
        if (c.selectedTruck.value == null) return [];
        return [
          if (!extrasOnly) _yn(st('c_truck_alarm'), c.truckAlarm),
          if (c.needsTruckAlarmDetails) ...[
            LabeledTextField(
              label: st('truck_alarm_details'),
              required: true,
              controller: c.truckAlarmDescriptionController,
              maxLines: 3,
            ),
            _photos(st('truck_alarm_photo'), EntryPhotoCategory.truckAlarm),
          ],
        ];
      case TrailerAddonPart.sealPhotos:
        if (!c.needsSealPhoto) return [];
        return [_photos(st('seal_photo'), EntryPhotoCategory.seal)];
      case TrailerAddonPart.tempPhotos:
        if (!c.needsTempPhoto) return [];
        return [_photos(st('temp_photo'), EntryPhotoCategory.temp)];
      case TrailerAddonPart.alarm:
        if (!c.needsAlarmDetails) return [];
        return [
          LabeledTextField(
            label: st('alarm_details'),
            required: true,
            controller: c.alarmDescriptionController,
            maxLines: 3,
          ),
          _photos(st('alarm_photo'), EntryPhotoCategory.alarm),
        ];
    }
  }

  Widget _yn(String label, Rxn<String> rx) => CompactYesNoToggle(
        label: label,
        required: true,
        positiveLabel: st('yes'),
        negativeLabel: st('no'),
        value: rx.value,
        onChanged: (v) => rx.value = v,
      );

  Widget _remark(Rxn<String> rx) => Padding(
        padding: const EdgeInsets.only(top: 6, bottom: 6),
        child: LabeledDropdown<String>(
          label: st('logbook_remark'),
          value: rx.value,
          options: const ['Not provided by driver', 'Lost'],
          labelBuilder: (v) => st(v == 'Lost' ? 'remark_lost' : 'remark_not_provided'),
          onChanged: (v) => rx.value = v,
        ),
      );

  Widget _photos(String label, String category) => Padding(
        padding: const EdgeInsets.only(top: 10, bottom: 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: tablet ? 15 : 13.5,
                fontWeight: FontWeight.w700,
                color: Colors.grey.shade800,
              ),
            ),
            const SizedBox(height: 8),
            EntryPhotosField(
              controller: controller,
              accentColor: accentColor,
              tablet: tablet,
              category: category,
              emptyHint: st('photo_required_hint'),
            ),
          ],
        ),
      );
}

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';
import 'package:uscitylink/controller/vehicle_entry_form_controller.dart';
import 'package:uscitylink/utils/utils.dart';
import 'package:uscitylink/views/security/security_strings.dart';
import 'package:uscitylink/views/security/widgets/entry_photos_field.dart';

/// Trailer license plate check, shown once a trailer is picked (same rules as the web):
///  - photo on file: show it and ask "same?". YES = ok, NO = a new photo is required.
///  - no photo on file: the guard may add one (optional).
/// A new photo becomes the trailer's current plate photo; the old one stays in history.
class TrailerPlateCheckField extends StatelessWidget {
  final VehicleEntryFormController controller;
  final Color accentColor;
  final bool tablet;

  const TrailerPlateCheckField({
    super.key,
    required this.controller,
    required this.accentColor,
    this.tablet = false,
  });

  static final _picker = ImagePicker();

  Future<void> _pick(ImageSource source) async {
    try {
      final shot = await _picker.pickImage(
        source: source,
        imageQuality: 75,
        maxWidth: 2000,
        maxHeight: 2000,
      );
      if (shot != null) controller.setPlatePhoto(File(shot.path));
    } catch (e) {
      Utils.snackBar(
        source == ImageSource.camera ? 'Camera unavailable' : 'Photos unavailable',
        'Could not open the ${source == ImageSource.camera ? 'camera' : 'photo library'}. Check permission.',
      );
    }
  }

  void _openFull(BuildContext context, String url) {
    showDialog(
      context: context,
      builder: (_) => Dialog(
        insetPadding: const EdgeInsets.all(12),
        backgroundColor: Colors.black,
        child: Stack(
          children: [
            InteractiveViewer(
              maxScale: 5,
              child: Center(child: Image.network(url, fit: BoxFit.contain)),
            ),
            Positioned(
              top: 6,
              right: 6,
              child: IconButton(
                icon: const Icon(Icons.close_rounded, color: Colors.white),
                onPressed: () => Navigator.of(context).pop(),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final fs = tablet ? 15.0 : 13.5;
    return Obx(() {
      final c = controller;
      final trailer = c.selectedTrailer.value;
      if (trailer == null) return const SizedBox.shrink();
      final url = trailer.licensePlatePhotoUrl;
      final hasPhoto = trailer.hasPlatePhoto;
      final match = c.plateMatch.value;
      final newPhoto = c.platePhoto.value;
      final thumb = tablet ? 132.0 : 104.0;

      return Container(
        padding: EdgeInsets.all(tablet ? 16 : 12),
        decoration: BoxDecoration(
          color: Colors.grey.shade50,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: Colors.grey.shade300),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              st('plate_photo_title').toUpperCase(),
              style: TextStyle(
                fontSize: tablet ? 13 : 11.5,
                fontWeight: FontWeight.w800,
                letterSpacing: 0.4,
                color: Colors.grey.shade700,
              ),
            ),
            const SizedBox(height: 10),
            if (hasPhoto) ...[
              Align(
                alignment: Alignment.centerLeft,
                child: GestureDetector(
                  onTap: () => _openFull(context, url),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.network(
                      url!,
                      height: tablet ? 200 : 150,
                      fit: BoxFit.contain,
                      loadingBuilder: (_, child, progress) => progress == null
                          ? child
                          : SizedBox(
                              height: tablet ? 200 : 150,
                              width: tablet ? 260 : 200,
                              child: const Center(child: CircularProgressIndicator(strokeWidth: 2.5)),
                            ),
                      errorBuilder: (_, __, ___) => Container(
                        height: 80,
                        width: tablet ? 260 : 200,
                        color: Colors.grey.shade200,
                        alignment: Alignment.center,
                        padding: const EdgeInsets.all(8),
                        child: Text(
                          st('plate_photo_load_failed'),
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: fs - 1, color: const Color(0xFFDC2626)),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                st('plate_same_q'),
                style: TextStyle(fontSize: fs + 1, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  _answer('yes', st('yes'), const Color(0xFF16A34A), match),
                  SizedBox(width: tablet ? 14 : 10),
                  _answer('no', st('no'), const Color(0xFFDC2626), match),
                ],
              ),
            ] else
              Text(
                st('plate_no_photo'),
                style: TextStyle(fontSize: fs, color: const Color(0xFFB45309), fontWeight: FontWeight.w600),
              ),
            if (c.showPlatePhotoPicker) ...[
              const SizedBox(height: 14),
              Text(
                st(c.platePhotoRequired ? 'plate_new_required' : 'plate_new_optional'),
                style: TextStyle(
                  fontSize: fs,
                  fontWeight: FontWeight.w700,
                  color: c.platePhotoRequired ? const Color(0xFFDC2626) : Colors.grey.shade800,
                ),
              ),
              const SizedBox(height: 8),
              if (newPhoto == null)
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: () => _pick(ImageSource.camera),
                        icon: const Icon(Icons.photo_camera_rounded),
                        label: Text(st('take_photo')),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: accentColor,
                          foregroundColor: Colors.white,
                          elevation: 0,
                          padding: EdgeInsets.symmetric(vertical: tablet ? 16 : 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                      ),
                    ),
                    SizedBox(width: tablet ? 16 : 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pick(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_rounded),
                        label: Text(st('gallery')),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: accentColor,
                          side: BorderSide(color: accentColor.withValues(alpha: 0.5)),
                          padding: EdgeInsets.symmetric(vertical: tablet ? 16 : 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                      ),
                    ),
                  ],
                )
              else
                Align(
                  alignment: Alignment.centerLeft,
                  child: EntryPhotoTile(
                    photo: newPhoto,
                    size: thumb,
                    onRetry: c.retryPlatePhoto,
                    onRemove: c.removePlatePhoto,
                  ),
                ),
              if (newPhoto?.state.value == EntryPhotoState.failed && newPhoto?.error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    newPhoto!.error!,
                    style: TextStyle(fontSize: fs - 1.5, color: const Color(0xFFDC2626)),
                  ),
                ),
            ],
          ],
        ),
      );
    });
  }

  Widget _answer(String value, String label, Color color, String? current) {
    final selected = current == value;
    return Expanded(
      child: OutlinedButton(
        onPressed: () => controller.setPlateMatch(value),
        style: OutlinedButton.styleFrom(
          backgroundColor: selected ? color : Colors.white,
          foregroundColor: selected ? Colors.white : color,
          side: BorderSide(color: color, width: selected ? 2 : 1.2),
          padding: EdgeInsets.symmetric(vertical: tablet ? 16 : 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
        child: Text(label, style: TextStyle(fontSize: tablet ? 17 : 15, fontWeight: FontWeight.w800)),
      ),
    );
  }
}

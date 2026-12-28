import 'dart:io';

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';
import 'package:uscitylink/controller/vehicle_entry_form_controller.dart';
import 'package:uscitylink/utils/utils.dart';

/// Optional gate photos: take with the camera (one per tap, as many as needed) or pick
/// several from the gallery. Each photo uploads on its own, one after another, showing a
/// percentage; failed ones can be retried, any can be removed.
class EntryPhotosField extends StatelessWidget {
  final VehicleEntryFormController controller;
  final Color accentColor;
  final bool tablet;

  /// Photos for one question (seal, temp, alarm, paperwork, damage); null = general photos.
  final String? category;

  /// Text shown before any photo is added (defaults to the general "optional" hint).
  final String? emptyHint;

  const EntryPhotosField({
    super.key,
    required this.controller,
    required this.accentColor,
    this.tablet = false,
    this.category,
    this.emptyHint,
  });

  static final _picker = ImagePicker();

  Future<void> _takePhoto() async {
    try {
      final shot = await _picker.pickImage(
        source: ImageSource.camera,
        imageQuality: 75,
        maxWidth: 2000,
        maxHeight: 2000,
      );
      if (shot != null) controller.addPhotos([File(shot.path)], category: category);
    } catch (e) {
      Utils.snackBar('Camera unavailable', 'Could not open the camera. Check camera permission.');
    }
  }

  Future<void> _pickFromGallery() async {
    try {
      final picked = await _picker.pickMultiImage(
        imageQuality: 75,
        maxWidth: 2000,
        maxHeight: 2000,
      );
      controller.addPhotos(picked.map((x) => File(x.path)).toList(), category: category);
    } catch (e) {
      Utils.snackBar('Photos unavailable', 'Could not open the photo library. Check permission.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final thumb = tablet ? 132.0 : 96.0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: _actionButton(
                icon: Icons.photo_camera_rounded,
                label: 'Take Photo',
                filled: true,
                onTap: _takePhoto,
              ),
            ),
            SizedBox(width: tablet ? 16 : 10),
            Expanded(
              child: _actionButton(
                icon: Icons.photo_library_rounded,
                label: tablet ? 'Choose from Gallery' : 'Gallery',
                filled: false,
                onTap: _pickFromGallery,
              ),
            ),
          ],
        ),
        Obx(() {
          final list = controller.photos.where((p) => p.category == category).toList();
          if (list.isEmpty) {
            return Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(
                emptyHint ??
                    'Optional — add as many photos as needed. Each one uploads as soon as you add it.',
                style: TextStyle(fontSize: tablet ? 13.5 : 12, color: Colors.grey.shade500),
              ),
            );
          }
          final done = list.where((p) => p.state.value == EntryPhotoState.done).length;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 14, bottom: 10),
                child: Text(
                  '${list.length} photo${list.length == 1 ? '' : 's'} · $done uploaded',
                  style: TextStyle(
                    fontSize: tablet ? 14 : 12.5,
                    fontWeight: FontWeight.w600,
                    color: Colors.grey.shade700,
                  ),
                ),
              ),
              Wrap(
                spacing: tablet ? 14 : 10,
                runSpacing: tablet ? 14 : 10,
                children: [
                  for (final p in list)
                    EntryPhotoTile(
                      photo: p,
                      size: thumb,
                      onRetry: () => controller.retryPhoto(p),
                      onRemove: () => controller.removePhoto(p),
                    ),
                ],
              ),
            ],
          );
        }),
      ],
    );
  }

  Widget _actionButton({
    required IconData icon,
    required String label,
    required bool filled,
    required VoidCallback onTap,
  }) {
    final style = filled
        ? ElevatedButton.styleFrom(
            backgroundColor: accentColor,
            foregroundColor: Colors.white,
            elevation: 0,
          )
        : OutlinedButton.styleFrom(
            foregroundColor: accentColor,
            side: BorderSide(color: accentColor.withValues(alpha: 0.5)),
          );
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
    final padding = EdgeInsets.symmetric(vertical: tablet ? 16 : 12);
    final text = Text(label,
        style: TextStyle(fontSize: tablet ? 15 : 13.5, fontWeight: FontWeight.w700));
    final iconW = Icon(icon, size: tablet ? 22 : 19);
    return filled
        ? ElevatedButton.icon(
            onPressed: onTap,
            icon: iconW,
            label: text,
            style: style.copyWith(
              shape: WidgetStatePropertyAll(shape),
              padding: WidgetStatePropertyAll(padding),
            ),
          )
        : OutlinedButton.icon(
            onPressed: onTap,
            icon: iconW,
            label: text,
            style: style.copyWith(
              shape: WidgetStatePropertyAll(shape),
              padding: WidgetStatePropertyAll(padding),
            ),
          );
  }
}

/// One photo with its upload progress, retry on failure and a remove button.
class EntryPhotoTile extends StatelessWidget {
  final EntryPhoto photo;
  final double size;
  final VoidCallback onRetry;
  final VoidCallback onRemove;

  const EntryPhotoTile({
    super.key,
    required this.photo,
    required this.size,
    required this.onRetry,
    required this.onRemove,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: Obx(() {
        final state = photo.state.value;
        final pct = (photo.progress.value * 100).round();
        return Stack(
          fit: StackFit.expand,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Image.file(
                photo.file,
                fit: BoxFit.cover,
                cacheWidth: (size * 3).round(),
                errorBuilder: (_, __, ___) => Container(
                  color: Colors.grey.shade200,
                  child: Icon(Icons.broken_image_outlined, color: Colors.grey.shade400),
                ),
              ),
            ),
            if (state != EntryPhotoState.done)
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  color: state == EntryPhotoState.failed
                      ? const Color(0xFFDC2626).withValues(alpha: 0.55)
                      : Colors.black.withValues(alpha: 0.45),
                  alignment: Alignment.center,
                  child: switch (state) {
                    EntryPhotoState.uploading => Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          SizedBox(
                            width: size * 0.36,
                            height: size * 0.36,
                            child: CircularProgressIndicator(
                              value: photo.progress.value,
                              strokeWidth: 3.5,
                              color: Colors.white,
                              backgroundColor: Colors.white24,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text('$pct%',
                              style: const TextStyle(
                                  color: Colors.white, fontSize: 14, fontWeight: FontWeight.w800)),
                        ],
                      ),
                    EntryPhotoState.waiting => const Text('Waiting…',
                        style: TextStyle(
                            color: Colors.white, fontSize: 12.5, fontWeight: FontWeight.w700)),
                    _ => InkWell(
                        onTap: onRetry,
                        child: const Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.refresh_rounded, color: Colors.white, size: 26),
                            SizedBox(height: 2),
                            Text('Retry',
                                style: TextStyle(
                                    color: Colors.white, fontSize: 12.5, fontWeight: FontWeight.w800)),
                          ],
                        ),
                      ),
                  },
                ),
              ),
            if (state == EntryPhotoState.done)
              Positioned(
                left: 6,
                bottom: 6,
                child: Container(
                  padding: const EdgeInsets.all(3),
                  decoration: const BoxDecoration(color: Color(0xFF16A34A), shape: BoxShape.circle),
                  child: const Icon(Icons.check_rounded, color: Colors.white, size: 14),
                ),
              ),
            Positioned(
              top: 4,
              right: 4,
              child: Material(
                color: Colors.black.withValues(alpha: 0.55),
                shape: const CircleBorder(),
                child: InkWell(
                  customBorder: const CircleBorder(),
                  onTap: onRemove,
                  child: const Padding(
                    padding: EdgeInsets.all(4),
                    child: Icon(Icons.close_rounded, color: Colors.white, size: 16),
                  ),
                ),
              ),
            ),
          ],
        );
      }),
    );
  }
}

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:uscitylink/model/security/security_entry_detail.dart';

/// Thumbnails of an entry's gate photos; tap one to view full screen and swipe.
class EntryPhotoGallery extends StatelessWidget {
  final List<SecurityEntryImage> images;
  final bool tablet;

  const EntryPhotoGallery({super.key, required this.images, this.tablet = false});

  @override
  Widget build(BuildContext context) {
    final size = tablet ? 140.0 : 96.0;
    final shown = images.where((i) => i.url != null).toList();
    return Wrap(
      spacing: tablet ? 14 : 10,
      runSpacing: tablet ? 14 : 10,
      children: [
        for (var i = 0; i < shown.length; i++)
          GestureDetector(
            onTap: () => Navigator.of(context).push(MaterialPageRoute(
              fullscreenDialog: true,
              builder: (_) => _PhotoViewer(images: shown, initialIndex: i),
            )),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: CachedNetworkImage(
                imageUrl: shown[i].url!,
                cacheKey: 'entry-image-${shown[i].id}',
                width: size,
                height: size,
                fit: BoxFit.cover,
                placeholder: (_, __) => Container(
                  width: size,
                  height: size,
                  color: Colors.grey.shade200,
                  alignment: Alignment.center,
                  child: const SizedBox(
                      width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
                ),
                errorWidget: (_, __, ___) => Container(
                  width: size,
                  height: size,
                  color: Colors.grey.shade200,
                  child: Icon(Icons.broken_image_outlined, color: Colors.grey.shade400),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _PhotoViewer extends StatefulWidget {
  final List<SecurityEntryImage> images;
  final int initialIndex;

  const _PhotoViewer({required this.images, required this.initialIndex});

  @override
  State<_PhotoViewer> createState() => _PhotoViewerState();
}

class _PhotoViewerState extends State<_PhotoViewer> {
  late final PageController _page = PageController(initialPage: widget.initialIndex);
  late int _index = widget.initialIndex;

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text('Photo ${_index + 1} of ${widget.images.length}',
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
      ),
      body: PageView.builder(
        controller: _page,
        itemCount: widget.images.length,
        onPageChanged: (i) => setState(() => _index = i),
        itemBuilder: (_, i) => InteractiveViewer(
          maxScale: 5,
          child: Center(
            child: CachedNetworkImage(
              imageUrl: widget.images[i].url!,
              cacheKey: 'entry-image-${widget.images[i].id}',
              fit: BoxFit.contain,
              placeholder: (_, __) =>
                  const CircularProgressIndicator(color: Colors.white),
              errorWidget: (_, __, ___) =>
                  const Icon(Icons.broken_image_outlined, color: Colors.white54, size: 48),
            ),
          ),
        ),
      ),
    );
  }
}

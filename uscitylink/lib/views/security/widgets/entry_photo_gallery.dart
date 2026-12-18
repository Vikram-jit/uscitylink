import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:uscitylink/model/security/security_entry_detail.dart';

/// An entry's gate photos as a swipeable slider (counter + dots). Tap a photo
/// to open it full screen, where it can be swiped, zoomed and picked from a
/// thumbnail strip.
class EntryPhotoGallery extends StatefulWidget {
  final List<SecurityEntryImage> images;
  final bool tablet;

  const EntryPhotoGallery({super.key, required this.images, this.tablet = false});

  @override
  State<EntryPhotoGallery> createState() => _EntryPhotoGalleryState();
}

class _EntryPhotoGalleryState extends State<EntryPhotoGallery> {
  final _page = PageController();
  int _index = 0;

  List<SecurityEntryImage> get _shown => widget.images.where((i) => i.url != null).toList();

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  void _openViewer(int i) {
    Navigator.of(context).push(MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) => EntryPhotoViewer(images: _shown, initialIndex: i),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final shown = _shown;
    if (shown.isEmpty) return const SizedBox.shrink();
    return Column(
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(14),
          child: AspectRatio(
            aspectRatio: widget.tablet ? 16 / 8 : 4 / 3,
            child: Stack(
              children: [
                PageView.builder(
                  controller: _page,
                  itemCount: shown.length,
                  onPageChanged: (i) => setState(() => _index = i),
                  itemBuilder: (_, i) => GestureDetector(
                    onTap: () => _openViewer(i),
                    child: Container(
                      color: Colors.grey.shade900,
                      child: _NetPhoto(image: shown[i], fit: BoxFit.cover),
                    ),
                  ),
                ),
                if (shown.length > 1) ...[
                  _Arrow(
                    left: true,
                    onTap: () => _page.previousPage(
                        duration: const Duration(milliseconds: 250), curve: Curves.easeOut),
                    visible: _index > 0,
                  ),
                  _Arrow(
                    left: false,
                    onTap: () => _page.nextPage(
                        duration: const Duration(milliseconds: 250), curve: Curves.easeOut),
                    visible: _index < shown.length - 1,
                  ),
                ],
                Positioned(
                  right: 10,
                  bottom: 10,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.55),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.zoom_out_map_rounded, size: 14, color: Colors.white),
                        const SizedBox(width: 6),
                        Text('${_index + 1} / ${shown.length}',
                            style: const TextStyle(
                                color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700)),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (shown.length > 1) ...[
          const SizedBox(height: 10),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              for (var i = 0; i < shown.length; i++)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  margin: const EdgeInsets.symmetric(horizontal: 3),
                  width: i == _index ? 18 : 7,
                  height: 7,
                  decoration: BoxDecoration(
                    color: i == _index ? Colors.grey.shade800 : Colors.grey.shade300,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

class _Arrow extends StatelessWidget {
  final bool left;
  final bool visible;
  final VoidCallback onTap;

  const _Arrow({required this.left, required this.onTap, required this.visible});

  @override
  Widget build(BuildContext context) {
    return Positioned(
      left: left ? 8 : null,
      right: left ? null : 8,
      top: 0,
      bottom: 0,
      child: Center(
        child: AnimatedOpacity(
          opacity: visible ? 1 : 0,
          duration: const Duration(milliseconds: 150),
          child: IgnorePointer(
            ignoring: !visible,
            child: Material(
              color: Colors.black.withValues(alpha: 0.45),
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.all(6),
                  child: Icon(left ? Icons.chevron_left_rounded : Icons.chevron_right_rounded,
                      color: Colors.white, size: 28),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _NetPhoto extends StatelessWidget {
  final SecurityEntryImage image;
  final BoxFit fit;

  const _NetPhoto({required this.image, required this.fit});

  @override
  Widget build(BuildContext context) {
    return CachedNetworkImage(
      imageUrl: image.url!,
      cacheKey: 'entry-image-${image.id}',
      fit: fit,
      width: double.infinity,
      height: double.infinity,
      placeholder: (_, __) => Center(
        child: SizedBox(
          width: 24,
          height: 24,
          child: CircularProgressIndicator(
              strokeWidth: 2.2, color: Colors.white70),
        ),
      ),
      errorWidget: (_, __, ___) => Center(
        child: Icon(Icons.broken_image_outlined,
            color: Colors.white54, size: 36),
      ),
    );
  }
}

/// Full-screen photo slider: swipe or use the arrows, pinch to zoom, tap a
/// thumbnail to jump.
class EntryPhotoViewer extends StatefulWidget {
  final List<SecurityEntryImage> images;
  final int initialIndex;

  const EntryPhotoViewer({super.key, required this.images, this.initialIndex = 0});

  @override
  State<EntryPhotoViewer> createState() => _EntryPhotoViewerState();
}

class _EntryPhotoViewerState extends State<EntryPhotoViewer> {
  late final PageController _page = PageController(initialPage: widget.initialIndex);
  late int _index = widget.initialIndex;

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  void _go(int i) => _page.animateToPage(i,
      duration: const Duration(milliseconds: 250), curve: Curves.easeOut);

  @override
  Widget build(BuildContext context) {
    final n = widget.images.length;
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        iconTheme: const IconThemeData(color: Colors.white),
        title: Text('Photo ${_index + 1} of $n',
            style: const TextStyle(
                fontSize: 16, fontWeight: FontWeight.w600, color: Colors.white)),
      ),
      body: SafeArea(
        top: false,
        child: Column(
          children: [
            Expanded(
              child: Stack(
                children: [
                  PageView.builder(
                    controller: _page,
                    itemCount: n,
                    onPageChanged: (i) => setState(() => _index = i),
                    itemBuilder: (_, i) => InteractiveViewer(
                      maxScale: 5,
                      child: _NetPhoto(image: widget.images[i], fit: BoxFit.contain),
                    ),
                  ),
                  if (n > 1) ...[
                    _Arrow(left: true, visible: _index > 0, onTap: () => _go(_index - 1)),
                    _Arrow(left: false, visible: _index < n - 1, onTap: () => _go(_index + 1)),
                  ],
                ],
              ),
            ),
            if (n > 1)
              SizedBox(
                height: 76,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  itemCount: n,
                  separatorBuilder: (_, __) => const SizedBox(width: 8),
                  itemBuilder: (_, i) => GestureDetector(
                    onTap: () => _go(i),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 150),
                      width: 72,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                            color: i == _index ? const Color(0xFF22C55E) : Colors.transparent,
                            width: 2),
                      ),
                      child: Opacity(
                        opacity: i == _index ? 1 : 0.55,
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(6),
                          child: _NetPhoto(image: widget.images[i], fit: BoxFit.cover),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

import 'package:flutter/material.dart';

/// iPad / tablet rules for the Security screens, in one place.
///
/// "Tablet" means the screen's shortest side is at least 600 points (iPad mini and every
/// larger iPad, in either orientation). Phones never match, so on a phone every helper
/// here returns the old behaviour unchanged.
class SecurityResponsive {
  SecurityResponsive._();

  static const double tabletShortestSide = 600;

  /// Text on tablets is this much larger, so it reads at arm's length on a big screen.
  static const double tabletTextScale = 1.25;

  /// Content never stretches wider than this; wider screens get even side margins.
  static const double contentMaxWidth = 1080;

  /// From this width (11"+ iPads in portrait, every iPad in landscape) pages use two columns.
  static const double twoColumnMinWidth = 820;

  static bool isTablet(BuildContext context) =>
      MediaQuery.sizeOf(context).shortestSide >= tabletShortestSide;

  static bool twoColumns(BuildContext context) =>
      isTablet(context) && MediaQuery.sizeOf(context).width >= twoColumnMinWidth;

  /// Outer page padding: roomier on tablets.
  static double pagePadding(BuildContext context, {double phone = 16}) =>
      isTablet(context) ? 28 : phone;

  /// Side padding for full-width scroll views (lists, forms): on tablets it also centres
  /// the content within [contentMaxWidth], so the whole screen still scrolls.
  static double sideInset(BuildContext context, {double phone = 20}) {
    if (!isTablet(context)) return phone;
    final width = MediaQuery.sizeOf(context).width;
    final extra = width > contentMaxWidth ? (width - contentMaxWidth) / 2 : 0.0;
    return extra + 28;
  }

  /// Gap between cards / columns.
  static double gap(BuildContext context, {double phone = 16}) =>
      isTablet(context) ? 20 : phone;

  /// Size for a value that should grow on tablets (icons, touch targets, fixed heights).
  static double size(BuildContext context, double phone, double tablet) =>
      isTablet(context) ? tablet : phone;
}

/// Wrap a whole Security screen with this. On tablets it enlarges all text by
/// [SecurityResponsive.tabletTextScale] (on top of the user's own text-size setting);
/// on phones it does nothing.
class SecurityTabletScope extends StatelessWidget {
  final Widget child;

  const SecurityTabletScope({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    if (!SecurityResponsive.isTablet(context)) return child;
    final mq = MediaQuery.of(context);
    final userScale = mq.textScaler.scale(14) / 14;
    final scale = (userScale * SecurityResponsive.tabletTextScale).clamp(1.0, 2.0);
    return MediaQuery(
      data: mq.copyWith(textScaler: TextScaler.linear(scale)),
      child: child,
    );
  }
}

/// Centres [child] and caps its width on tablets; full width on phones.
class SecurityContent extends StatelessWidget {
  final Widget child;
  final double maxWidth;

  const SecurityContent({
    super.key,
    required this.child,
    this.maxWidth = SecurityResponsive.contentMaxWidth,
  });

  @override
  Widget build(BuildContext context) {
    if (!SecurityResponsive.isTablet(context)) return child;
    return Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth),
        child: child,
      ),
    );
  }
}

/// Two side-by-side columns of cards on wide tablets, one stacked column otherwise
/// (phones get exactly `left` then `right`, separated by [gap]).
class SecurityColumns extends StatelessWidget {
  final List<Widget> left;
  final List<Widget> right;

  /// Space between cards stacked in a column.
  final double gap;

  /// Space between the two columns (defaults to [gap]).
  final double? columnGap;

  /// Only split when at least this much width is available.
  final double minWidth;

  const SecurityColumns({
    super.key,
    required this.left,
    required this.right,
    this.gap = 16,
    this.columnGap,
    this.minWidth = 720,
  });

  List<Widget> _spaced(List<Widget> items) => [
        for (var i = 0; i < items.length; i++) ...[
          if (i != 0) SizedBox(height: gap),
          items[i],
        ],
      ];

  @override
  Widget build(BuildContext context) {
    final stacked = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: _spaced([...left, ...right]),
    );
    if (!SecurityResponsive.isTablet(context) || right.isEmpty || left.isEmpty) {
      return stacked;
    }
    return LayoutBuilder(
      builder: (context, constraints) =>
          constraints.maxWidth >= minWidth ? _row() : stacked,
    );
  }

  Widget _row() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _spaced(left),
          ),
        ),
        SizedBox(width: columnGap ?? gap),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _spaced(right),
          ),
        ),
      ],
    );
  }
}

/// Splits [count] list items into rows of [columns] for a paged ListView.builder, so
/// long lists can show as a grid on tablets while keeping infinite scroll as it is.
class SecurityGridRows {
  final int count;
  final int columns;

  const SecurityGridRows(this.count, this.columns);

  int get rowCount => (count + columns - 1) ~/ columns;

  /// One row: cards share the row's height; an odd last card keeps its width.
  Widget row(int rowIndex, Widget Function(int index) itemBuilder, {double gap = 16}) {
    if (columns == 1) return itemBuilder(rowIndex);
    final start = rowIndex * columns;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var c = 0; c < columns; c++) ...[
            if (c != 0) SizedBox(width: gap),
            Expanded(
              child: start + c < count ? itemBuilder(start + c) : const SizedBox(),
            ),
          ],
        ],
      ),
    );
  }
}

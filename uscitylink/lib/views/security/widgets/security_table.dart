import 'package:flutter/material.dart';

import 'security_responsive.dart';

/// iPad building blocks for the Security screens: a clean page header and a bordered
/// table (heading row + data rows). Phones keep their card layouts and never use these.

const Color _kBorder = Color(0xFFE5E7EB);
const Color _kHeadBg = Color(0xFFF8FAFC);
const double _kRadius = 16;

/// Solid colour header with a large left-aligned title, optional subtitle, a back button
/// and actions on the right. Content lines up with the page body below it.
class SecurityTabletHeader extends StatelessWidget implements PreferredSizeWidget {
  final String title;
  final String? subtitle;
  final Color color;
  final List<Widget> actions;
  final bool showBack;

  /// Optional row under the title (e.g. tabs).
  final Widget? bottom;
  final double bottomHeight;

  const SecurityTabletHeader({
    super.key,
    required this.title,
    required this.color,
    this.subtitle,
    this.actions = const [],
    this.showBack = true,
    this.bottom,
    this.bottomHeight = 0,
  });

  @override
  Size get preferredSize => Size.fromHeight(116 + bottomHeight);

  @override
  Widget build(BuildContext context) {
    final side = SecurityResponsive.sideInset(context);
    final topInset = MediaQuery.of(context).padding.top;
    final dark = HSLColor.fromColor(color);
    final deeper = dark.withLightness((dark.lightness - 0.08).clamp(0.0, 1.0)).toColor();

    return Container(
      width: double.infinity,
      padding: EdgeInsets.fromLTRB(side, topInset + 18, side, bottom == null ? 22 : 0),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [color, deeper],
        ),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              if (showBack && Navigator.of(context).canPop()) ...[
                Material(
                  color: Colors.white.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(12),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: () => Navigator.of(context).maybePop(),
                    child: const SizedBox(
                      width: 48,
                      height: 48,
                      child: Icon(Icons.arrow_back_rounded, color: Colors.white, size: 26),
                    ),
                  ),
                ),
                const SizedBox(width: 18),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 24,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.3,
                      ),
                    ),
                    if (subtitle != null) ...[
                      const SizedBox(height: 2),
                      Text(
                        subtitle!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.78),
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              ...actions,
            ],
          ),
          if (bottom != null) ...[
            const SizedBox(height: 12),
            SizedBox(height: bottomHeight - 12, child: bottom),
          ],
        ],
      ),
    );
  }
}

/// White pill button for header actions (e.g. "New Inspection").
class SecurityHeaderButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onPressed;

  const SecurityHeaderButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onPressed,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 20, color: Colors.grey.shade900),
              const SizedBox(width: 8),
              Text(label,
                  style: TextStyle(
                      fontSize: 14, fontWeight: FontWeight.w700, color: Colors.grey.shade900)),
            ],
          ),
        ),
      ),
    );
  }
}

/// White search box for the toolbar above a table.
class SecuritySearchBox extends StatelessWidget {
  final String hint;
  final ValueChanged<String> onChanged;

  const SecuritySearchBox({super.key, required this.hint, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    return TextField(
      onChanged: onChanged,
      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: TextStyle(fontSize: 15, color: Colors.grey.shade500),
        prefixIcon: Icon(Icons.search_rounded, color: Colors.grey.shade500, size: 24),
        filled: true,
        fillColor: Colors.white,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(vertical: 16),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: _kBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: _kBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: Colors.grey.shade500, width: 1.4),
        ),
      ),
    );
  }
}

class SecurityTableColumn {
  final String label;
  final int flex;
  final bool alignEnd;

  const SecurityTableColumn(this.label, {this.flex = 1, this.alignEnd = false});
}

const double _kCellH = 24;

/// The heading row of a table (top of the bordered box).
class SecurityTableHeader extends StatelessWidget {
  final List<SecurityTableColumn> columns;
  final double trailingWidth;

  const SecurityTableHeader({super.key, required this.columns, this.trailingWidth = 32});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: _kCellH, vertical: 14),
      decoration: const BoxDecoration(
        color: _kHeadBg,
        borderRadius: BorderRadius.vertical(top: Radius.circular(_kRadius)),
        border: Border.fromBorderSide(BorderSide(color: _kBorder)),
      ),
      child: Row(
        children: [
          for (final c in columns)
            Expanded(
              flex: c.flex,
              child: Text(
                c.label.toUpperCase(),
                textAlign: c.alignEnd ? TextAlign.end : TextAlign.start,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: Colors.grey.shade600,
                  letterSpacing: 0.6,
                ),
              ),
            ),
          SizedBox(width: trailingWidth),
        ],
      ),
    );
  }
}

/// One data row. Rows stack under the header to form one bordered table.
class SecurityTableRow extends StatelessWidget {
  final List<SecurityTableColumn> columns;
  final List<Widget> cells;
  final VoidCallback? onTap;
  final bool isLast;

  /// Narrow strip on the left edge (status colour), optional.
  final Color? statusColor;

  /// Shown after the cells (defaults to a chevron when [onTap] is set).
  final Widget? trailing;
  final double trailingWidth;

  const SecurityTableRow({
    super.key,
    required this.columns,
    required this.cells,
    this.onTap,
    this.isLast = false,
    this.statusColor,
    this.trailing,
    this.trailingWidth = 32,
  });

  @override
  Widget build(BuildContext context) {
    final radius = isLast
        ? const BorderRadius.vertical(bottom: Radius.circular(_kRadius))
        : BorderRadius.zero;
    return Material(
      color: Colors.white,
      borderRadius: radius,
      child: InkWell(
        onTap: onTap,
        borderRadius: radius,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: radius,
            border: const Border(
              left: BorderSide(color: _kBorder),
              right: BorderSide(color: _kBorder),
              bottom: BorderSide(color: _kBorder),
            ),
          ),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(width: 4, color: statusColor ?? Colors.transparent),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(_kCellH - 4, 18, _kCellH, 18),
                    child: Row(
                      children: [
                        for (var i = 0; i < columns.length; i++)
                          Expanded(
                            flex: columns[i].flex,
                            child: Padding(
                              padding: const EdgeInsets.only(right: 12),
                              child: Align(
                                alignment: columns[i].alignEnd
                                    ? Alignment.centerRight
                                    : Alignment.centerLeft,
                                child: cells[i],
                              ),
                            ),
                          ),
                        SizedBox(
                          width: trailingWidth,
                          child: Align(
                            alignment: Alignment.centerRight,
                            child: trailing ??
                                (onTap != null
                                    ? Icon(Icons.chevron_right_rounded,
                                        color: Colors.grey.shade400, size: 26)
                                    : null),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Text styles for table cells.
class SecurityCell {
  SecurityCell._();

  static Widget primary(String text, {Color? color}) => Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 15.5,
          fontWeight: FontWeight.w700,
          color: color ?? Colors.grey.shade900,
        ),
      );

  static Widget text(String text, {Color? color, int maxLines = 1, FontWeight? weight}) => Text(
        text,
        maxLines: maxLines,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 14.5,
          fontWeight: weight ?? FontWeight.w500,
          color: color ?? Colors.grey.shade700,
        ),
      );

  static Widget muted(String text) => Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(fontSize: 14.5, color: Colors.grey.shade400),
      );

  static Widget badge(String text, Color color) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(
          text,
          maxLines: 1,
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: color),
        ),
      );
}

/// Centred message used when a table has no rows.
class SecurityTableEmpty extends StatelessWidget {
  final IconData icon;
  final String message;

  const SecurityTableEmpty({super.key, required this.icon, required this.message});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 56, color: Colors.grey.shade300),
          const SizedBox(height: 14),
          Text(message, style: TextStyle(fontSize: 16, color: Colors.grey.shade500)),
        ],
      ),
    );
  }
}

/// iPad form section: numbered heading, short description, then the fields.
class SecurityFormSection extends StatelessWidget {
  final int number;
  final String title;
  final String? subtitle;
  final Color color;
  final Widget child;

  const SecurityFormSection({
    super.key,
    required this.number,
    required this.title,
    required this.color,
    required this.child,
    this.subtitle,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(_kRadius),
        border: Border.all(color: _kBorder),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 18),
            child: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                  child: Text('$number',
                      style: const TextStyle(
                          color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(title,
                          style: TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                              color: Colors.grey.shade900,
                              letterSpacing: -0.2)),
                      if (subtitle != null) ...[
                        const SizedBox(height: 2),
                        Text(subtitle!,
                            style: TextStyle(fontSize: 13.5, color: Colors.grey.shade500)),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1, thickness: 1, color: _kBorder),
          Padding(padding: const EdgeInsets.all(24), child: child),
        ],
      ),
    );
  }
}

/// Small uppercase heading inside a form section (e.g. "Trailer condition").
class SecurityFormSubhead extends StatelessWidget {
  final String text;
  const SecurityFormSubhead(this.text, {super.key});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 24, bottom: 12),
      child: Text(
        text.toUpperCase(),
        style: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w700,
          color: Colors.grey.shade600,
          letterSpacing: 0.6,
        ),
      ),
    );
  }
}

/// Fields side by side with equal gaps; [flex] sets relative widths.
class SecurityFieldRow extends StatelessWidget {
  final List<Widget> children;
  final List<int>? flex;
  final double gap;

  const SecurityFieldRow(this.children, {super.key, this.flex, this.gap = 20});

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < children.length; i++) ...[
          if (i > 0) SizedBox(width: gap),
          Expanded(flex: flex?[i] ?? 1, child: children[i]),
        ],
      ],
    );
  }
}

/// Yes/No checklist items in a two-column grid of light tiles.
class SecurityCheckGrid extends StatelessWidget {
  final List<Widget> items;
  final int columns;

  const SecurityCheckGrid(this.items, {super.key, this.columns = 2});

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var r = 0; r * columns < items.length; r++) {
      if (r > 0) rows.add(const SizedBox(height: 12));
      rows.add(IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var c = 0; c < columns; c++) ...[
              if (c > 0) const SizedBox(width: 16),
              Expanded(
                child: r * columns + c < items.length
                    ? Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF9FAFB),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFEEF0F3)),
                        ),
                        alignment: Alignment.center,
                        child: items[r * columns + c],
                      )
                    : const SizedBox(),
              ),
            ],
          ],
        ),
      ));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: rows);
  }
}

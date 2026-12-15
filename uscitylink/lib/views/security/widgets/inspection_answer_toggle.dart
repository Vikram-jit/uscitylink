import 'package:flutter/material.dart';
import 'security_responsive.dart';

/// Icon-button OK/Problem toggle for vehicle inspection checklists — always
/// tinted with its color (not flat gray) so the two options read at a glance
/// without needing to read the text, and fills solid once selected.
class InspectionAnswerToggle extends StatelessWidget {
  final String label;
  final String? value; // 'ok' | 'problem' | null (unanswered)
  final ValueChanged<String> onChanged;

  static const _okColor = Color(0xFF16A34A);
  static const _problemColor = Color(0xFFDC2626);

  const InspectionAnswerToggle({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final tablet = SecurityResponsive.isTablet(context);
    return Padding(
      padding: EdgeInsets.symmetric(vertical: tablet ? 7 : 5),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: Colors.grey.shade800,
              ),
            ),
          ),
          const SizedBox(width: 10),
          _iconButton(Icons.check_rounded, 'ok', _okColor, tablet),
          SizedBox(width: tablet ? 12 : 8),
          _iconButton(Icons.priority_high_rounded, 'problem', _problemColor, tablet),
        ],
      ),
    );
  }

  Widget _iconButton(IconData icon, String v, Color color, bool tablet) {
    final selected = value == v;
    return InkWell(
      onTap: () => onChanged(v),
      borderRadius: BorderRadius.circular(10),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        width: tablet ? 44 : 34,
        height: tablet ? 44 : 34,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: selected ? color : color.withOpacity(0.08),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: selected ? color : color.withOpacity(0.3),
            width: 1.3,
          ),
        ),
        child: Icon(icon,
            size: tablet ? 22 : 17, color: selected ? Colors.white : color),
      ),
    );
  }
}

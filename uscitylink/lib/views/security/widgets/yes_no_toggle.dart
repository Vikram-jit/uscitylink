import 'package:flutter/material.dart';
import 'security_responsive.dart';
import 'section_card.dart';

/// Reusable Yes/No pill toggle. Value convention is lowercase 'yes'/'no'
/// strings, matching the backend's string columns. Used for every boolean
/// inspection field so none of them hand-roll their own toggle UI.
class YesNoToggle extends StatelessWidget {
  final String label;
  final String? value;
  final ValueChanged<String> onChanged;
  final bool required;
  final String yesLabel;
  final String noLabel;

  const YesNoToggle({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    this.required = false,
    this.yesLabel = 'Yes',
    this.noLabel = 'No',
  });

  @override
  Widget build(BuildContext context) {
    final tablet = SecurityResponsive.isTablet(context);
    return FieldLabel(
      label: label,
      required: required,
      child: Row(
        children: [
          Expanded(child: _pill(yesLabel, 'yes', const Color(0xFF16A34A), tablet)),
          const SizedBox(width: 10),
          Expanded(child: _pill(noLabel, 'no', const Color(0xFFDC2626), tablet)),
        ],
      ),
    );
  }

  Widget _pill(String text, String pillValue, Color color, bool tablet) {
    final selected = value == pillValue;
    return InkWell(
      onTap: () => onChanged(pillValue),
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: EdgeInsets.symmetric(vertical: tablet ? 14 : 10),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: selected ? color.withOpacity(0.1) : const Color(0xFFF5F6FA),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? color : Colors.grey.shade200,
            width: 1.4,
          ),
        ),
        child: Text(
          text,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w700,
            color: selected ? color : Colors.grey.shade600,
          ),
        ),
      ),
    );
  }
}

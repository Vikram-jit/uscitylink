class SecurityDriverModel {
  int? id;
  String? name;
  String? driverNumber;
  String? phoneNumber;
  String? licenseNumber;

  SecurityDriverModel({this.id, this.name, this.driverNumber, this.phoneNumber, this.licenseNumber});

  SecurityDriverModel.fromJson(Map<String, dynamic> json) {
    id = json['id'];
    name = json['name'];
    driverNumber = json['driverNumber']?.toString();
    phoneNumber = json['phoneNumber']?.toString();
    licenseNumber = json['licenseNumber']?.toString();
  }

  /// "Name (driver number)" — same as the web security dashboard dropdown.
  String get displayLabel {
    final n = (driverNumber ?? '').trim();
    return n.isEmpty ? (name ?? '') : '${name ?? ''} ($n)';
  }

  /// Search by name, driver number, phone (with or without formatting) or license number.
  bool matches(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    final phone = phoneNumber ?? '';
    final haystack = [
      name ?? '',
      driverNumber ?? '',
      phone,
      phone.replaceAll(RegExp(r'\D'), ''),
      licenseNumber ?? '',
    ].join(' ').toLowerCase();
    if (haystack.contains(q)) return true;
    // A typed phone like "(661) 555-12" still finds 6615551234.
    final digits = q.replaceAll(RegExp(r'\D'), '');
    return digits.length >= 3 && phone.replaceAll(RegExp(r'\D'), '').contains(digits);
  }
}

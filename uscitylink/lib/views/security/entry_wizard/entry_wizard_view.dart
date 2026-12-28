import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';
import 'package:uscitylink/controller/vehicle_entry_form_controller.dart';
import 'package:uscitylink/model/security/security_trailer_model.dart';
import 'package:uscitylink/model/security/security_truck_model.dart';
import 'package:uscitylink/model/security/trailer_status_check_result.dart';
import 'package:uscitylink/services/security/pending_entry_queue.dart';
import 'package:uscitylink/views/security/security_strings.dart';
import 'package:uscitylink/views/security/vehicle_entry_form_view.dart';
import 'package:uscitylink/views/security/widgets/address_autocomplete_field.dart';
import 'package:uscitylink/views/security/widgets/big_choice.dart';
import 'package:uscitylink/views/security/widgets/driver_multi_select_field.dart';
import 'package:uscitylink/views/security/widgets/entry_photos_field.dart';
import 'package:uscitylink/views/security/widgets/trailer_addon_field.dart';
import 'package:uscitylink/views/security/widgets/trailer_plate_check_field.dart';
import 'package:uscitylink/views/security/widgets/labeled_date_time_field.dart';
import 'package:uscitylink/views/security/widgets/security_responsive.dart';
import 'package:uscitylink/views/security/widgets/voice_answer_button.dart';

/// The four screens of the easy form.
enum WizardStep { truck, trailer, driver, review }

/// The question groups (sections) shown on those screens.
enum _Part { guard, truck, truckChecks, trailer, load, trailerChecks, delivery, driver }

/// Easy Vehicle Entry / Exit for gate guards: 4 screens with a few big sections each,
/// English / ਪੰਜਾਬੀ, optional speak-to-fill, and it saves on the phone when offline.
class EntryWizardView extends StatefulWidget {
  final VehicleEntryStatus status;
  const EntryWizardView({super.key, required this.status});

  /// Debug builds only (set inside an assert): lets the preview harness fill answers.
  @visibleForTesting
  static VehicleEntryFormController? debugController;

  @override
  State<EntryWizardView> createState() => _EntryWizardViewState();
}

class _EntryWizardViewState extends State<EntryWizardView> {
  // Unique per screen: "New Entry" from the Done screen replaces this page, and the old
  // page's dispose must not delete the new page's controller.
  late final String _tag = 'wizard_${widget.status.name}_${DateTime.now().microsecondsSinceEpoch}';
  late final VehicleEntryFormController c;
  final _lang = SecurityLang.to;
  final _scroll = ScrollController();

  static const _steps = WizardStep.values;
  WizardStep _step = WizardStep.truck;
  bool _guardKnown = false; // remembered on this phone: show "Guard: X · Change" only
  bool? _hasTrailer;
  bool _showMissing = false;
  bool _online = true;
  StreamSubscription? _connSub;

  // Set after submit: shows the Done screen.
  (SendOutcome, String?)? _result;

  bool get _isEntry => widget.status == VehicleEntryStatus.entry;
  Color get _color => _isEntry ? kWizardGreen : kWizardRed;

  @override
  void initState() {
    super.initState();
    c = Get.put(VehicleEntryFormController(widget.status), tag: _tag);
    assert(() {
      EntryWizardView.debugController = c;
      return true;
    }());
    PendingEntryQueue.to; // make sure the sender is running
    c.loadRememberedGuard().then((name) {
      if (name != null && mounted) setState(() => _guardKnown = true);
    });
    Connectivity().checkConnectivity().then(_setConn);
    _connSub = Connectivity().onConnectivityChanged.listen(_setConn);
  }

  void _setConn(List<ConnectivityResult> r) {
    if (!mounted) return;
    setState(() => _online = !r.contains(ConnectivityResult.none) && r.isNotEmpty);
  }

  @override
  void dispose() {
    _connSub?.cancel();
    _scroll.dispose();
    Get.delete<VehicleEntryFormController>(tag: _tag);
    super.dispose();
  }

  // ---- step flow ----------------------------------------------------------------

  List<_Part> _parts(WizardStep s) {
    switch (s) {
      case WizardStep.truck:
        return [_Part.guard, _Part.truck, _Part.truckChecks];
      case WizardStep.trailer:
        return [_Part.trailer, if (_hasTrailer == true) ...[_Part.load, _Part.trailerChecks]];
      case WizardStep.driver:
        return [
          if (VehicleEntryFormController.showDeliverySchedule && _hasTrailer == true && c.isLoaded) _Part.delivery,
          _Part.driver,
        ];
      case WizardStep.review:
        return const [];
    }
  }

  bool _answered(WizardStep s) => _parts(s).every(_partOk);

  bool _partOk(_Part p) {
    bool all(List<String?> v) => v.every((e) => e != null);
    bool filled(TextEditingController t) => t.text.trim().isNotEmpty;
    switch (p) {
      case _Part.guard:
        return c.selectedSecurity.value != null;
      case _Part.truck:
        return c.selectedTruck.value != null && filled(c.truckLicensePlateController) && c.truckFuel.value != null;
      case _Part.truckChecks:
        if (!all([c.truckKeyAttached.value, c.truckMatt.value, c.logBookStand.value, c.truckLogBook.value,
            c.prePass.value, c.truckPaperwork.value, c.truckAlarm.value])) {
          return false;
        }
        return !c.needsTruckAlarmDetails ||
            (filled(c.truckAlarmDescriptionController) &&
                c.photosFor(EntryPhotoCategory.truckAlarm).isNotEmpty);
      case _Part.trailer:
        if (_hasTrailer == null) return false;
        if (_hasTrailer == false) return true;
        if (c.trailerHasPlatePhoto && c.plateMatch.value == null) return false;
        if (c.platePhotoRequired && c.platePhoto.value == null) return false;
        return c.selectedTrailer.value != null && c.trailerFuel.value != null && filled(c.trailerLicensePlateController);
      case _Part.load:
        if (c.emptyLoaded.value == null) return false;
        if (c.asksTrailerAlarm) {
          if (c.alartm.value == null) return false;
          if (c.needsAlarmDetails &&
              (!filled(c.alarmDescriptionController) || c.photosFor(EntryPhotoCategory.alarm).isEmpty)) {
            return false;
          }
        }
        if (c.asksLoadLocks) {
          if (c.loadLocks.value == null) return false;
          if (c.needsLoadLockCount) {
            final n = int.tryParse(c.loadLockCountController.text.trim());
            if (n == null || n < 1 || n > 50) return false;
          }
        }
        if (c.isEmptyTrailer) return true;
        if (c.loadType.value == null || c.bol.value == null || c.scale.value == null || c.seal.value == null) {
          return false;
        }
        if (c.needsSealPhoto && c.photosFor(EntryPhotoCategory.seal).isEmpty) return false;
        return !c.isRefer ||
            (filled(c.setTempController) &&
                filled(c.runningTempController) &&
                c.photosFor(EntryPhotoCategory.temp).isNotEmpty);
      case _Part.trailerChecks:
        if (!all([c.fireExt.value, c.warningTriangles.value, c.logBookOk.value])) return false;
        if (!c.isEmptyTrailer) return true;
        if (!all([c.spareTyre.value, c.registration.value, c.damage.value])) return false;
        if (c.needsPaperworkPhoto && c.photosFor(EntryPhotoCategory.paperwork).isEmpty) return false;
        return !c.needsDamagePhoto || c.photosFor(EntryPhotoCategory.damage).isNotEmpty;
      case _Part.delivery:
        final at = c.deliverAt.value;
        return filled(c.deliveryAddressController) && at != null && at.isAfter(DateTime.now());
      case _Part.driver:
        return c.fuelCard.value != null && c.securityGuardInspect.value != null;
    }
  }

  void _goTo(WizardStep s) {
    FocusScope.of(context).unfocus();
    setState(() {
      _step = s;
      _showMissing = false;
    });
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  Future<void> _next() async {
    if (!_answered(_step)) {
      setState(() => _showMissing = true);
      HapticFeedback.mediumImpact();
      if (_scroll.hasClients) _scroll.animateTo(0, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
      return;
    }
    if (_step == WizardStep.truck) {
      c.rememberGuard(c.selectedSecurity.value!);
      _guardKnown = true;
    }
    if (_step == WizardStep.trailer && !await _trailerReadyOk()) return;
    final i = _steps.indexOf(_step);
    if (i < _steps.length - 1) _goTo(_steps[i + 1]);
  }

  void _back() {
    final i = _steps.indexOf(_step);
    if (i > 0) {
      _goTo(_steps[i - 1]);
    } else {
      Get.back();
    }
  }

  void _set(VoidCallback f) {
    f();
    setState(() {});
  }

  // ---- Exit: empty trailer must be ready (same rule as the full form) ------------

  Future<bool> _trailerReadyOk() async {
    final blocked = await c.checkTrailerReadiness();
    if (blocked == null || !mounted) return true;
    await _showBlocked(blocked);
    return false;
  }

  Future<void> _showBlocked(TrailerStatusCheckResult r) {
    final label = VehicleEntryFormController.readyStatusLabel(r.readyStatus);
    final number = r.trailerNumber ?? c.selectedTrailer.value?.number ?? '';
    return showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Row(children: [
          const Icon(Icons.block_rounded, color: kWizardRed, size: 32),
          const SizedBox(width: 10),
          Expanded(child: Text(st('trailer_not_ready'), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
        ]),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                st('trailer_not_ready_body', {'n': number, 'why': label.isEmpty ? '—' : label}),
                style: const TextStyle(fontSize: 18, height: 1.4),
              ),
              if (r.readyTrailers.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text(st('pick_ready_trailer'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
                for (final t in r.readyTrailers)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: SizedBox(
                      width: double.infinity,
                      height: 56,
                      child: OutlinedButton.icon(
                        icon: const Icon(Icons.rv_hookup_rounded, color: kWizardGreen),
                        label: Text('#${t.number}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                        onPressed: () {
                          c.selectReadyTrailer(t);
                          Navigator.of(ctx).pop();
                          setState(() {});
                        },
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text(st('close'), style: const TextStyle(fontSize: 18)),
          ),
        ],
      ),
    );
  }

  // ---- submit ---------------------------------------------------------------

  Future<void> _submit() async {
    if (c.submitting.value) return;
    final missing = c.validate();
    if (missing != null) {
      Get.snackbar(st('answer_all'), missing,
          backgroundColor: Colors.white, snackPosition: SnackPosition.TOP, margin: const EdgeInsets.all(16));
      return;
    }
    if (c.photosUploading) {
      Get.snackbar(st('q_photos'), st('photos_wait'),
          backgroundColor: Colors.white, snackPosition: SnackPosition.TOP, margin: const EdgeInsets.all(16));
      return;
    }
    if (!await _trailerReadyOk()) return;
    final result = await c.submitViaQueue();
    if (!mounted) return;
    setState(() => _result = result);
  }

  // ---- voice (optional, one mic per card) ------------------------------------------

  /// Server voice step for each card (what that card's mic may fill).
  static const _voiceStep = {
    _Part.guard: 'guard',
    _Part.truck: 'truckCard',
    _Part.truckChecks: 'truckChecks',
    _Part.trailer: 'trailer',
    _Part.load: 'load',
    _Part.trailerChecks: 'trailerChecks',
    _Part.delivery: 'delivery',
    _Part.driver: 'driver',
  };

  List<String> _applyVoice(Map<String, dynamic> f) {
    final filled = c.applyVoiceFields(f);
    if (filled.contains('hasTrailer')) _hasTrailer = false;
    if (filled.contains('trailerId') || f['hasTrailer'] == true) _hasTrailer = true;
    setState(() => _showMissing = false);
    return filled;
  }

  // ---- build ------------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      // Rebuild on language change. Gurmukhi glyphs render smaller than Latin at the
      // same size, so Punjabi text gets a little extra scale.
      final pa = _lang.lang.value == 'pa';
      final mq = MediaQuery.of(context);
      return MediaQuery(
        data: pa ? mq.copyWith(textScaler: TextScaler.linear((mq.textScaler.scale(14) / 14 * 1.1).clamp(1.0, 2.0))) : mq,
        child: AnnotatedRegion<SystemUiOverlayStyle>(
          value: SystemUiOverlayStyle.light,
          child: Scaffold(
            backgroundColor: const Color(0xFFF3F4F6),
            body: Column(
              children: [
                _header(),
                Expanded(
                  child: _result != null
                      ? _done()
                      : c.loadingFormData.value
                          ? Center(child: CircularProgressIndicator(color: _color))
                          : _body(),
                ),
                if (_result == null && !c.loadingFormData.value) _footer(),
              ],
            ),
          ),
        ),
      );
    });
  }

  static const _maxWidth = 1100.0;

  static const _stepLabel = {
    WizardStep.truck: 'step_truck',
    WizardStep.trailer: 'step_trailer',
    WizardStep.driver: 'step_driver',
    WizardStep.review: 'step_review',
  };

  Widget _header() {
    final n = _steps.indexOf(_step) + 1;
    final top = MediaQuery.paddingOf(context).top;
    return Container(
      color: _color,
      padding: EdgeInsets.fromLTRB(8, top + 6, 12, 14),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: _maxWidth),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  IconButton(
                    onPressed: () => Get.back(),
                    icon: const Icon(Icons.close_rounded, color: Colors.white, size: 30),
                  ),
                  Icon(_isEntry ? Icons.login_rounded : Icons.logout_rounded, color: Colors.white, size: 28),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(st(_isEntry ? 'entry_title' : 'exit_title'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800)),
                  ),
                  if (!_online) ...[
                    const Icon(Icons.wifi_off_rounded, color: Colors.white, size: 20),
                    const SizedBox(width: 4),
                    Text(st('offline'),
                        style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700)),
                    const SizedBox(width: 12),
                  ],
                  if (_result == null) ...[
                    GestureDetector(
                      onTap: () => Get.off(() => VehicleEntryFormView(status: widget.status)),
                      child: Text(st('full_form'),
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                              decoration: TextDecoration.underline,
                              decorationColor: Colors.white)),
                    ),
                    const SizedBox(width: 14),
                  ],
                  _langSwitch(),
                ],
              ),
              if (_result == null) ...[
                const SizedBox(height: 12),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: Row(
                    children: [
                      for (final s in _steps) ...[
                        if (s != _steps.first) const SizedBox(width: 8),
                        Expanded(child: _stepChip(s, _steps.indexOf(s) + 1, n)),
                      ],
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  /// One of the 4 numbered steps in the header: done ✓ / current (white) / later (faded).
  Widget _stepChip(WizardStep s, int number, int current) {
    final done = number < current;
    final now = number == current;
    return GestureDetector(
      // Jump back to a finished screen; forward only through Next.
      onTap: done ? () => _goTo(s) : null,
      child: Container(
        height: 48,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: now ? Colors.white : Colors.white.withValues(alpha: done ? 0.28 : 0.14),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(children: [
          Container(
            width: 28,
            height: 28,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: now ? _color : Colors.white, shape: BoxShape.circle),
            child: done
                ? Icon(Icons.check_rounded, size: 20, color: _color)
                : Text('$number',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: now ? Colors.white : _color)),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(st(_stepLabel[s]!),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: now ? _color : Colors.white)),
          ),
        ]),
      ),
    );
  }

  Widget _langSwitch() {
    Widget seg(String code, String text) {
      final on = _lang.lang.value == code;
      return GestureDetector(
        onTap: () => _lang.setLang(code),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: on ? Colors.white : Colors.transparent,
            borderRadius: BorderRadius.circular(20),
          ),
          child: Text(text,
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: on ? _color : Colors.white)),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: Colors.white, width: 1.5),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [seg('en', 'EN'), seg('pa', 'ਪੰਜਾਬੀ')]),
    );
  }

  Widget _body() {
    return SingleChildScrollView(
      controller: _scroll,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: _maxWidth),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_showMissing && !_answered(_step))
                Container(
                  margin: const EdgeInsets.only(bottom: 14),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: const Color(0xFFFCA5A5), width: 2),
                  ),
                  child: Row(children: [
                    const Icon(Icons.touch_app_rounded, color: kWizardRed, size: 28),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(st('answer_all'),
                          style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700, color: Color(0xFFB91C1C))),
                    ),
                  ]),
                ),
              _screen(),
            ],
          ),
        ),
      ),
    );
  }

  /// Sections of the current screen; two columns on a wide iPad, one column on phones.
  Widget _screen() {
    switch (_step) {
      case WizardStep.truck:
        return SecurityColumns(
          minWidth: 860,
          left: [_section(_Part.guard), _section(_Part.truck)],
          right: [_section(_Part.truckChecks)],
        );
      case WizardStep.trailer:
        return SecurityColumns(
          minWidth: 860,
          left: [_section(_Part.trailer), if (_hasTrailer == true) _section(_Part.load)],
          right: [if (_hasTrailer == true) _section(_Part.trailerChecks)],
        );
      case WizardStep.driver:
        final delivery =
            VehicleEntryFormController.showDeliverySchedule && _hasTrailer == true && c.isLoaded;
        return SecurityColumns(
          minWidth: 860,
          left: [if (delivery) _section(_Part.delivery) else _section(_Part.driver)],
          right: [if (delivery) _section(_Part.driver)],
        );
      case WizardStep.review:
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _review());
    }
  }

  static const _partTitle = {
    _Part.guard: ('q_guard', Icons.badge_rounded),
    _Part.truck: ('s_truck', Icons.local_shipping_rounded),
    _Part.truckChecks: ('q_truck_checks', Icons.fact_check_rounded),
    _Part.trailer: ('s_trailer', Icons.rv_hookup_rounded),
    _Part.load: ('s_load', Icons.inventory_2_rounded),
    _Part.trailerChecks: ('q_trailer_checks', Icons.fact_check_rounded),
    _Part.delivery: ('s_delivery', Icons.route_rounded),
    _Part.driver: ('s_driver', Icons.person_pin_rounded),
  };

  /// A white card with a numbered-feel title and the part's questions.
  Widget _section(_Part p) {
    final (key, icon) = _partTitle[p]!;
    final ok = _partOk(p);
    final missing = _showMissing && !ok;
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: missing ? kWizardRed : const Color(0xFFE5E7EB), width: missing ? 2 : 1),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(color: _color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
              child: Icon(icon, color: _color, size: 26),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(st(key), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: Color(0xFF111827))),
            ),
            if (ok) const Icon(Icons.check_circle_rounded, color: kWizardGreen, size: 28),
          ]),
          const SizedBox(height: 12),
          // The remembered guard needs no mic: there is nothing to say.
          if (!(p == _Part.guard && _guardKnown)) ...[
            VoiceAnswerButton(
              key: ValueKey('voice_${p.name}'),
              step: _voiceStep[p]!,
              color: _color,
              guards: p == _Part.guard ? kSecurityGuardOptions : const [],
              onFields: _applyVoice,
            ),
            const SizedBox(height: 14),
          ],
          ..._partContent(p),
        ],
      ),
    );
  }

  Widget _sub(String text) => Padding(
        padding: const EdgeInsets.only(top: 6, bottom: 10),
        child: Text(text, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Color(0xFF1F2937))),
      );

  Widget _yn(String key, IconData icon, Rxn<String> rx) => BigYesNoRow(
        label: st(key),
        icon: icon,
        value: rx.value,
        highlight: _showMissing,
        onChanged: (v) => _set(() => rx.value = v),
      );

  Widget _remarkGrid(Rxn<String> rx) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _sub(st('logbook_remark')),
          BigChoiceGrid<String>(
            options: [
              BigOption('Not provided by driver', st('remark_not_provided')),
              BigOption('Lost', st('remark_lost')),
            ],
            value: rx.value,
            color: _color,
            height: 64,
            onChanged: (v) => _set(() => rx.value = v),
          ),
          const SizedBox(height: 14),
        ],
      );

  Widget _plateBox(TextEditingController ctl) => Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            BigTextBox(
              label: st('plate'),
              controller: ctl,
              highlight: _showMissing,
              onChanged: (_) => setState(() {}),
            ),
            Text(st('plate_ok'), style: TextStyle(fontSize: 16, color: Colors.grey.shade600)),
          ],
        ),
      );

  List<Widget> _partContent(_Part p) {
    switch (p) {
      case _Part.guard:
        if (_guardKnown && c.selectedSecurity.value != null) {
          return [
            Row(children: [
              Expanded(
                child: Text(c.selectedSecurity.value!,
                    style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: Color(0xFF111827))),
              ),
              TextButton.icon(
                onPressed: () => setState(() => _guardKnown = false),
                icon: Icon(Icons.swap_horiz_rounded, color: _color),
                label: Text(st('not_you'),
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: _color)),
              ),
            ]),
          ];
        }
        return [
          BigChoiceGrid<String>(
            options: [for (final g in kSecurityGuardOptions) BigOption(g, g, icon: Icons.person_rounded)],
            value: c.selectedSecurity.value,
            color: _color,
            height: 64,
            onChanged: (v) => _set(() => c.selectedSecurity.value = v),
          ),
        ];

      case _Part.truck:
        return [
          BigDropdownPicker<SecurityTruckModel>(
            label: st('which_truck'),
            items: c.trucks,
            number: (t) => t.number ?? '',
            subtitle: (t) => t.licensePlateNumber,
            selected: c.selectedTruck.value,
            color: _color,
            icon: Icons.local_shipping_rounded,
            highlight: _showMissing,
            voiceStep: 'truck',
            voiceField: 'truckId',
            idOf: (t) => t.id,
            onSelected: (t) => _set(() => c.selectTruck(t)),
          ),
          if (c.selectedTruck.value != null) _plateBox(c.truckLicensePlateController),
          const SizedBox(height: 6),
          _sub(st('q_truck_fuel')),
          FuelGaugePicker(
            value: c.truckFuel.value,
            color: _color,
            onChanged: (v) => _set(() => c.truckFuel.value = v),
          ),
        ];

      case _Part.truckChecks:
        return [
          _yn('c_key', Icons.key_rounded, c.truckKeyAttached),
          _yn('c_mat', Icons.crop_landscape_rounded, c.truckMatt),
          _yn('c_logstand', Icons.menu_book_rounded, c.logBookStand),
          _yn('c_truck_logbook', Icons.menu_book_rounded, c.truckLogBook),
          if (c.truckLogBook.value == 'no') _remarkGrid(c.truckLogBookRemark),
          _yn('c_prepass', Icons.verified_user_rounded, c.prePass),
          _yn('c_truck_paperwork', Icons.description_rounded, c.truckPaperwork),
          _yn('c_truck_alarm', Icons.notifications_active_rounded, c.truckAlarm),
          TrailerAddonField(controller: c, part: TrailerAddonPart.truckAlarm, accentColor: _color, tablet: true, extrasOnly: true),
        ];

      case _Part.trailer:
        return [
          _sub(st('q_trailer')),
          BigChoiceGrid<bool>(
            options: [
              BigOption(true, st('trailer_yes'), icon: Icons.rv_hookup_rounded),
              BigOption(false, st('trailer_no'), icon: Icons.do_not_disturb_alt_rounded, color: const Color(0xFF4B5563)),
            ],
            value: _hasTrailer,
            color: _color,
            height: 72,
            onChanged: (v) => _set(() {
              _hasTrailer = v;
              if (!v) c.selectTrailer(null);
            }),
          ),
          if (_hasTrailer == true) ...[
            const SizedBox(height: 16),
            BigDropdownPicker<SecurityTrailerModel>(
              label: st('which_trailer'),
              items: c.trailers,
              number: (t) => t.number ?? '',
              subtitle: (t) => t.licensePlateNumber,
              selected: c.selectedTrailer.value,
              color: _color,
              icon: Icons.rv_hookup_rounded,
              highlight: _showMissing,
              voiceStep: 'trailer',
              voiceField: 'trailerId',
              idOf: (t) => t.id,
              onSelected: (t) => _set(() => c.selectTrailer(t)),
            ),
            if (c.selectedTrailer.value != null) ...[
              _plateBox(c.trailerLicensePlateController),
              TrailerPlateCheckField(controller: c, accentColor: _color, tablet: true),
              const SizedBox(height: 12),
            ],
            const SizedBox(height: 6),
            _sub(st('trailer_fuel')),
            FuelGaugePicker(
              value: c.trailerFuel.value,
              color: _color,
              onChanged: (v) => _set(() => c.trailerFuel.value = v),
            ),
          ],
        ];

      case _Part.load:
        return [
          BigChoiceGrid<String>(
            options: [
              BigOption('empty', st('empty'), icon: Icons.check_box_outline_blank_rounded),
              BigOption('loaded', st('loaded'), icon: Icons.inventory_2_rounded),
            ],
            value: c.emptyLoaded.value,
            color: _color,
            height: 72,
            onChanged: (v) => _set(() => c.emptyLoaded.value = v),
          ),
          if (c.isLoaded) ...[
            const SizedBox(height: 14),
            _sub(st('load_type')),
            BigChoiceGrid<String>(
              options: [
                BigOption('refer', st('refer'), icon: Icons.ac_unit_rounded, color: const Color(0xFF2563EB)),
                BigOption('dry', st('dry'), icon: Icons.wb_sunny_rounded, color: const Color(0xFFD97706)),
              ],
              value: c.loadType.value,
              color: _color,
              height: 68,
              onChanged: (v) => _set(() => c.loadType.value = v),
            ),
            const SizedBox(height: 8),
            _yn('c_bol', Icons.description_rounded, c.bol),
            TrailerAddonField(controller: c, part: TrailerAddonPart.bol, accentColor: _color, tablet: true, extrasOnly: true),
            _yn('c_scale', Icons.scale_rounded, c.scale),
            if (c.isRefer) ...[
              const SizedBox(height: 14),
              Row(children: [
                Expanded(
                  child: BigTextBox(
                    label: st('set_temp'),
                    controller: c.setTempController,
                    keyboardType: const TextInputType.numberWithOptions(signed: true, decimal: true),
                    highlight: _showMissing,
                    onChanged: (_) => setState(() {}),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: BigTextBox(
                    label: st('running_temp'),
                    controller: c.runningTempController,
                    keyboardType: const TextInputType.numberWithOptions(signed: true, decimal: true),
                    highlight: _showMissing,
                    onChanged: (_) => setState(() {}),
                  ),
                ),
              ]),
              TrailerAddonField(controller: c, part: TrailerAddonPart.tempPhotos, accentColor: _color, tablet: true, extrasOnly: true),
            ],
            const SizedBox(height: 8),
            _yn('c_seal', Icons.lock_rounded, c.seal),
            TrailerAddonField(controller: c, part: TrailerAddonPart.sealPhotos, accentColor: _color, tablet: true, extrasOnly: true),
            if (c.isSealedLoaded) ...[
              const SizedBox(height: 10),
              _sub(st('c_loadlocks')),
              BigChoiceGrid<String>(
                options: [
                  BigOption('yes', st('yes'), icon: Icons.check_rounded, color: const Color(0xFF16A34A)),
                  BigOption('no', st('no'), icon: Icons.close_rounded, color: const Color(0xFFDC2626)),
                  BigOption('sealed', st('sealed'), icon: Icons.verified_rounded, color: const Color(0xFF2563EB)),
                ],
                value: c.loadLocks.value,
                color: _color,
                height: 64,
                onChanged: (v) => _set(() => c.loadLocks.value = v),
              ),
              TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _color, tablet: true, extrasOnly: true),
            ],
          ],
          if (c.isEmptyTrailer) ...[
            const SizedBox(height: 14),
            _yn('c_loadlocks', Icons.lock_outline_rounded, c.loadLocks),
            TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _color, tablet: true, extrasOnly: true),
          ],
          // Trailer Any Alarm: asked for every trailer.
          if (c.asksTrailerAlarm) ...[
            _yn('c_alarm', Icons.notifications_active_rounded, c.alartm),
            TrailerAddonField(controller: c, part: TrailerAddonPart.alarm, accentColor: _color, tablet: true, extrasOnly: true),
          ],
        ];

      case _Part.trailerChecks:
        return [
          if (c.isEmptyTrailer) ...[
            _yn('c_spare', Icons.tire_repair_rounded, c.spareTyre),
            _yn('c_paperwork', Icons.description_outlined, c.registration),
            TrailerAddonField(controller: c, part: TrailerAddonPart.paperwork, accentColor: _color, tablet: true, extrasOnly: true),
          ],
          _yn('c_fire', Icons.fire_extinguisher_rounded, c.fireExt),
          _yn('c_triangles', Icons.warning_amber_rounded, c.warningTriangles),
          _yn('c_logbook', Icons.menu_book_rounded, c.logBookOk),
          if (c.logBookOk.value == 'no') _remarkGrid(c.logBookRemark),
          if (c.isEmptyTrailer) ...[
            _yn('c_damage', Icons.car_crash_rounded, c.damage),
            if (c.damage.value == 'yes')
              BigTextBox(label: st('damage_describe'), controller: c.damageDescriptionController, maxLines: 3),
            TrailerAddonField(controller: c, part: TrailerAddonPart.damagePhotos, accentColor: _color, tablet: true),
          ],
        ];

      case _Part.delivery:
        return [
          if (!_online)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Row(children: [
                const Icon(Icons.wifi_off_rounded, color: Color(0xFFD97706)),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(st('offline_address'),
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Color(0xFFB45309))),
                ),
              ]),
            ),
          _bigFieldTheme(
            AddressAutocompleteField(
              label: st('delivery_address'),
              required: true,
              controller: c.deliveryAddressController,
              onPlaceSelected: (d) => _set(() => c.applyPlaceDetails(d)),
            ),
          ),
          Obx(() {
            final label = c.routeInfoLabel;
            if (label == null) return const SizedBox(height: 8);
            return Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(label, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: _color)),
            );
          }),
          const SizedBox(height: 14),
          _bigFieldTheme(Obx(() => LabeledDateTimeField(
                label: st('deliver_at'),
                required: true,
                value: c.deliverAt.value,
                onChanged: (dt) => _set(() => c.setDeliverAt(dt)),
              ))),
          const SizedBox(height: 14),
          _bigFieldTheme(Obx(() => LabeledDateTimeField(
                label: st('departure_at'),
                value: c.departureAt.value,
                onChanged: (dt) => c.departureAt.value = dt,
              ))),
        ];

      case _Part.driver:
        return [
          _bigFieldTheme(Obx(() => DriverMultiSelectField(
                label: st('drivers'),
                drivers: c.drivers,
                selectedIds: c.selectedDriverIds.toList(),
                onChanged: (ids) => c.selectedDriverIds.value = ids,
              ))),
          const SizedBox(height: 14),
          // Sign-off question (moved from the truck checks), asked last like the web.
          _yn('c_inspect', Icons.search_rounded, c.securityGuardInspect),
          _yn('c_fuelcard', Icons.credit_card_rounded, c.fuelCard),
          if (c.fuelCard.value == 'no') BigTextBox(label: st('fuelcard_remark'), controller: c.fuelCardRemarkController),
          BigTextBox(label: st('notes'), controller: c.descriptionController, maxLines: 3),
        ];
    }
  }

  /// Makes the existing form widgets (address, drivers, date) bigger inside the wizard.
  Widget _bigFieldTheme(Widget child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear((MediaQuery.textScalerOf(context).scale(14) / 14 * 1.35).clamp(1.0, 2.0)),
        ),
        child: child,
      );

  // ---- review -----------------------------------------------------------------

  String _yesNo(String? v) => v == null ? '—' : st(v);

  Widget _reviewCard(WizardStep goTo, String title, List<(String, String)> rows) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 8, 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE5E7EB)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text(title, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800))),
            TextButton.icon(
              onPressed: () => _goTo(goTo),
              icon: Icon(Icons.edit_rounded, color: _color),
              label: Text(st('change'), style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: _color)),
            ),
          ]),
          for (final row in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    flex: 3,
                    child: Text(row.$1, style: TextStyle(fontSize: 17, color: Colors.grey.shade600)),
                  ),
                  Expanded(
                    flex: 2,
                    child: Text(row.$2.isEmpty ? '—' : row.$2,
                        style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: row.$2 == st('no') ? kWizardRed : const Color(0xFF111827))),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  List<Widget> _review() {
    final df = DateFormat('MMM d, h:mm a');
    final truck = _reviewCard(WizardStep.truck, st('s_truck'), [
      (st('guard'), c.selectedSecurity.value ?? '—'),
      ('#', c.selectedTruck.value?.number ?? '—'),
      (st('plate'), c.truckLicensePlateController.text),
      (st('fuel'), FuelGaugePicker.label(c.truckFuel.value)),
      (st('c_key'), _yesNo(c.truckKeyAttached.value)),
      (st('c_mat'), _yesNo(c.truckMatt.value)),
      (st('c_logstand'), _yesNo(c.logBookStand.value)),
      (st('c_truck_logbook'), _yesNo(c.truckLogBook.value)),
      (st('c_prepass'), _yesNo(c.prePass.value)),
      (st('c_truck_paperwork'), _yesNo(c.truckPaperwork.value)),
      (st('c_truck_alarm'), _yesNo(c.truckAlarm.value)),
      if (c.needsTruckAlarmDetails) (st('truck_alarm_details'), c.truckAlarmDescriptionController.text),
    ]);
    final trailer = _reviewCard(
      WizardStep.trailer,
      st('s_trailer'),
      _hasTrailer == true
          ? [
              ('#', c.selectedTrailer.value?.number ?? '—'),
              (st('plate'), c.trailerLicensePlateController.text),
              (st('fuel'), FuelGaugePicker.label(c.trailerFuel.value)),
              if (c.emptyLoaded.value != null) (st('q_load'), st(c.emptyLoaded.value!)),
              if (c.isLoaded && c.loadType.value != null) (st('load_type'), st(c.loadType.value!)),
              if (c.isRefer) (st('set_temp'), c.setTempController.text),
              if (c.isRefer) (st('running_temp'), c.runningTempController.text),
              if (c.trailerHasPlatePhoto) (st('plate_same_q'), _yesNo(c.plateMatch.value)),
              if (c.isLoaded) (st('c_bol'), _yesNo(c.bol.value)),
              if (c.isLoaded) (st('c_scale'), _yesNo(c.scale.value)),
              if (c.isLoaded) (st('c_seal'), _yesNo(c.seal.value)),
              if (c.asksTrailerAlarm) (st('c_alarm'), _yesNo(c.alartm.value)),
              (st('c_logbook'), _yesNo(c.logBookOk.value)),
              if (c.needsAlarmDetails) (st('alarm_details'), c.alarmDescriptionController.text),
              if (c.asksLoadLocks) (st('c_loadlocks'), _yesNo(c.loadLocks.value)),
              if (c.needsLoadLockCount) (st('load_lock_count'), c.loadLockCountController.text),
              if (c.isEmptyTrailer) (st('c_spare'), _yesNo(c.spareTyre.value)),
              if (c.isEmptyTrailer) (st('c_paperwork'), _yesNo(c.registration.value)),
              (st('c_fire'), _yesNo(c.fireExt.value)),
              (st('c_triangles'), _yesNo(c.warningTriangles.value)),
              if (c.isEmptyTrailer) (st('c_damage'), _yesNo(c.damage.value)),
              if (c.needsDamagePhoto) (st('damage_describe'), c.damageDescriptionController.text),
            ]
          : [(st('q_trailer'), st('trailer_no'))],
    );
    final driver = _reviewCard(WizardStep.driver, st('step_driver'), [
      if (VehicleEntryFormController.showDeliverySchedule && _hasTrailer == true && c.isLoaded) ...[
        (st('delivery_address'), c.deliveryAddressController.text),
        (st('deliver_at'), c.deliverAt.value == null ? '—' : df.format(c.deliverAt.value!)),
        (st('departure_at'), c.departureAt.value == null ? '—' : df.format(c.departureAt.value!)),
      ],
      (st('drivers'), c.drivers.where((d) => c.selectedDriverIds.contains(d.id)).map((d) => d.displayLabel).join(', ')),
      (st('c_fuelcard'), _yesNo(c.fuelCard.value)),
      (st('c_inspect'), _yesNo(c.securityGuardInspect.value)),
    ]);
    final photos = Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE5E7EB)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(st('q_photos'), style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Text(st('h_photos'), style: TextStyle(fontSize: 16, color: Colors.grey.shade600)),
          const SizedBox(height: 12),
          EntryPhotosField(controller: c, accentColor: _color, tablet: true),
        ],
      ),
    );
    return [
      Text(st('h_review'), style: TextStyle(fontSize: 18, color: Colors.grey.shade700, fontWeight: FontWeight.w600)),
      const SizedBox(height: 12),
      SecurityColumns(
        minWidth: 860,
        gap: 12,
        left: [truck, photos],
        right: [trailer, driver],
      ),
    ];
  }

  // ---- footer -----------------------------------------------------------------

  Widget _footer() {
    final isReview = _step == WizardStep.review;
    final ok = _answered(_step);
    final bottom = MediaQuery.paddingOf(context).bottom;
    return Container(
      padding: EdgeInsets.fromLTRB(16, 12, 16, 12 + bottom),
      decoration: const BoxDecoration(
        color: Colors.white,
        boxShadow: [BoxShadow(color: Color(0x1A000000), blurRadius: 12, offset: Offset(0, -2))],
      ),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 760),
          child: Row(
            children: [
              Expanded(
                flex: 2,
                child: SizedBox(
                  height: 64,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      side: const BorderSide(color: Color(0xFFD1D5DB), width: 2),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    onPressed: _back,
                    icon: const Icon(Icons.arrow_back_rounded, size: 28, color: Color(0xFF374151)),
                    label: Text(st('back'),
                        style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800, color: Color(0xFF374151))),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                flex: 3,
                child: SizedBox(
                  height: 64,
                  child: Obx(() {
                    final busy = c.submitting.value;
                    return ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: ok ? _color : const Color(0xFF9CA3AF),
                        foregroundColor: Colors.white,
                        elevation: 0,
                        side: BorderSide.none,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                      ),
                      onPressed: busy ? null : (isReview ? _submit : _next),
                      child: busy
                          ? const SizedBox(
                              width: 28, height: 28, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 3))
                          : Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Text(
                                  isReview ? st('submit') : st('next'),
                                  style: const TextStyle(fontSize: 23, fontWeight: FontWeight.w900),
                                ),
                                const SizedBox(width: 8),
                                Icon(isReview ? Icons.send_rounded : Icons.arrow_forward_rounded, size: 28),
                              ],
                            ),
                    );
                  }),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ---- done -------------------------------------------------------------------

  Widget _done() {
    final (outcome, error) = _result!;
    final (icon, color, title, sub) = switch (outcome) {
      SendOutcome.sent => (Icons.check_circle_rounded, kWizardGreen, st('saved'), c.summaryLabel),
      SendOutcome.queued => (Icons.cloud_upload_rounded, const Color(0xFFD97706), st('saved_offline'), st('saved_offline_sub')),
      SendOutcome.failed => (Icons.error_rounded, kWizardRed, st('saved_failed'), error ?? ''),
    };
    Widget big(String label, IconData i, Color bg, VoidCallback onTap) => SizedBox(
          height: 68,
          width: double.infinity,
          child: ElevatedButton.icon(
            style: ElevatedButton.styleFrom(
              backgroundColor: bg,
              foregroundColor: Colors.white,
              elevation: 0,
              side: BorderSide.none,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            ),
            onPressed: onTap,
            icon: Icon(i, size: 28),
            label: Text(label, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          ),
        );
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 560),
          child: Column(
            children: [
              const SizedBox(height: 24),
              Icon(icon, size: 140, color: color),
              const SizedBox(height: 12),
              Text(title,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 34, fontWeight: FontWeight.w900, color: color)),
              const SizedBox(height: 8),
              Text(sub,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 20, color: Colors.grey.shade700, fontWeight: FontWeight.w600)),
              const SizedBox(height: 36),
              if (outcome == SendOutcome.failed) ...[
                big(st('back'), Icons.edit_rounded, const Color(0xFF4B5563), () => setState(() => _result = null)),
                const SizedBox(height: 12),
              ],
              big(st('new_entry'), Icons.login_rounded, kWizardGreen,
                  () => Get.off(() => const EntryWizardView(status: VehicleEntryStatus.entry), preventDuplicates: false)),
              const SizedBox(height: 12),
              big(st('new_exit'), Icons.logout_rounded, kWizardRed,
                  () => Get.off(() => const EntryWizardView(status: VehicleEntryStatus.depart), preventDuplicates: false)),
              const SizedBox(height: 12),
              big(st('home'), Icons.home_rounded, const Color(0xFF1F2937), () => Get.back()),
            ],
          ),
        ),
      ),
    );
  }
}

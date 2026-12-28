import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:uscitylink/controller/vehicle_entry_form_controller.dart';
import 'package:uscitylink/model/security/security_trailer_model.dart';
import 'package:uscitylink/model/security/security_truck_model.dart';
import 'package:uscitylink/model/security/trailer_status_check_result.dart';
import 'package:uscitylink/services/security/pending_entry_queue.dart';
import 'package:uscitylink/utils/utils.dart';
import 'security_strings.dart';
import 'widgets/address_autocomplete_field.dart';
import 'widgets/choice_pills.dart';
import 'widgets/compact_yes_no_toggle.dart';
import 'widgets/driver_multi_select_field.dart';
import 'widgets/entry_photos_field.dart';
import 'widgets/trailer_addon_field.dart';
import 'widgets/trailer_plate_check_field.dart';
import 'widgets/labeled_date_time_field.dart';
import 'widgets/labeled_dropdown.dart';
import 'widgets/labeled_text_field.dart';
import 'widgets/section_card.dart';
import 'widgets/security_responsive.dart';
import 'widgets/security_table.dart';
import 'widgets/vehicle_search_field.dart';
import 'widgets/voice_answer_button.dart';
import 'widgets/yes_no_toggle.dart';
import 'vehicle_entry_list_view.dart';

const _fuelOptions = ['empty', '1Q', 'half', '3Q', 'full'];

String _fuelLabel(String v) {
  switch (v) {
    case 'empty':
      return st('fuel_empty');
    case '1Q':
      return '1Q';
    case 'half':
      return 'half';
    case '3Q':
      return '3Q';
    case 'full':
      return st('fuel_full');
    default:
      return v;
  }
}

class VehicleEntryFormView extends StatefulWidget {
  final VehicleEntryStatus status;

  const VehicleEntryFormView({super.key, required this.status});

  @override
  State<VehicleEntryFormView> createState() => _VehicleEntryFormViewState();
}

class _VehicleEntryFormViewState extends State<VehicleEntryFormView> {
  late final String _tag;
  late final VehicleEntryFormController _controller;

  @override
  void initState() {
    super.initState();
    _tag = widget.status.name;
    _controller = Get.put(VehicleEntryFormController(widget.status), tag: _tag);
    _revealNext();
  }

  /// Phone form sections shown so far. The first one draws with the page and one
  /// more is added each frame after, so the screen opens straight away instead
  /// of building the whole form before the first frame.
  int _shown = 1;
  static const _phoneSectionCount = 7;

  void _revealNext() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _shown >= _phoneSectionCount) return;
      setState(() => _shown++);
      _revealNext();
    });
  }

  bool get _loadingList =>
      _controller.loadingFormData.value && _controller.trucks.isEmpty;

  final _lang = SecurityLang.to;

  /// "Speak to fill" mic at the top of a card (same as the step-by-step screens):
  /// the guard speaks in Punjabi or English and that card's answers are filled.
  List<Widget> _voice(String step) => [
        VoiceAnswerButton(
          key: ValueKey('voice_$step'),
          step: step,
          color: _accentColor,
          onFields: _applyVoice,
        ),
        const SizedBox(height: 14),
      ];

  List<String> _applyVoice(Map<String, dynamic> f) {
    final filled = _controller.applyVoiceFields(f);
    // Exit: a spoken trailer / empty-loaded answer gets the same "trailer not ready" check as a tap.
    if (filled.contains('trailerId') || filled.contains('emptyLoaded')) {
      _runTrailerReadinessCheck();
    }
    return filled;
  }

  /// EN | ਪੰਜਾਬੀ switch in the app bar. The choice is shared with the step-by-step screens.
  Widget _langSwitch() {
    Widget seg(String code, String text) {
      final on = _lang.lang.value == code;
      return GestureDetector(
        onTap: () => _lang.setLang(code),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(
            color: on ? Colors.white : Colors.transparent,
            borderRadius: BorderRadius.circular(16),
          ),
          child: Text(text,
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: on ? _accentColor : Colors.white)),
        ),
      );
    }

    return Obx(() => Container(
          margin: const EdgeInsets.only(right: 10),
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: Colors.white, width: 1.2),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [seg('en', 'EN'), seg('pa', 'ਪੰਜਾਬੀ')]),
        ));
  }

  String get _title => st(widget.status == VehicleEntryStatus.entry ? 'entry_title' : 'exit_title');

  /// Phone: one scrolling list of cards. ListView only lays out the cards on
  /// screen, so the long form scrolls smoothly.
  Widget _phoneForm(double side, double gap) {
    final c = _controller;
    final sections = <Widget>[
      _truckSection(),
      if (c.selectedTruck.value != null) _inspectionChecklistSection(),
      _trailerSection(),
      if (VehicleEntryFormController.showDeliverySchedule && c.hasTrailer && c.isLoaded) _deliverySection(),
      _notesSection(),
      _photosSection(),
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: _submitButton(),
      ),
    ];
    final shown = sections.take(_shown).toList();
    return ListView.separated(
      physics: const BouncingScrollPhysics(),
      padding: EdgeInsets.fromLTRB(side, gap, side, gap + 16),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      itemCount: shown.length,
      separatorBuilder: (_, __) => SizedBox(height: gap),
      itemBuilder: (_, i) => shown[i],
    );
  }

  @override
  void dispose() {
    Get.delete<VehicleEntryFormController>(tag: _tag);
    super.dispose();
  }

  Color get _accentColor => widget.status == VehicleEntryStatus.entry
      ? const Color(0xFF16A34A)
      : const Color(0xFFDC2626);

  /// Runs the Exit-only "empty trailer not ready" check and shows the blocking
  /// dialog if needed. Returns true when it's fine to proceed (not blocked, or
  /// the check doesn't apply for this status/empty-loaded combination).
  Future<bool> _runTrailerReadinessCheck() async {
    final blocked = await _controller.checkTrailerReadiness();
    if (blocked == null) return true;
    if (!mounted) return false;
    await _showTrailerBlockedDialog(blocked);
    return false;
  }

  Future<void> _showTrailerBlockedDialog(TrailerStatusCheckResult result) async {
    final label = VehicleEntryFormController.readyStatusLabel(result.readyStatus);
    final reason = label.isNotEmpty
        ? 'it is $label'
        : 'it was not found in the Daily Vehicle Sheet';
    final trailerNumber =
        result.trailerNumber ?? _controller.selectedTrailer.value?.number ?? '';

    return showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        title: const Row(
          children: [
            Icon(Icons.block_rounded, color: Color(0xFFDC2626)),
            SizedBox(width: 8),
            Expanded(
              child: Text('Trailer Not Ready',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'You cannot take trailer number $trailerNumber out, because '
                '$reason. Please contact the dispatch team to do this.',
                style: TextStyle(
                    fontSize: 13.5, color: Colors.grey.shade800, height: 1.4),
              ),
              if (result.readyTrailers.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text(
                  'Select a ready trailer instead',
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: Colors.grey.shade700),
                ),
                const SizedBox(height: 4),
                ...result.readyTrailers.map((t) => ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.rv_hookup_rounded,
                          color: Color(0xFF16A34A)),
                      title: Text('Trailer ${t.number}',
                          style: const TextStyle(fontWeight: FontWeight.w600)),
                      onTap: () {
                        _controller.selectReadyTrailer(t);
                        Navigator.of(dialogContext).pop();
                      },
                    )),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final side = SecurityResponsive.sideInset(context, phone: 16);
    final gap = SecurityResponsive.gap(context);
    final wide = SecurityResponsive.twoColumns(context);
    return SecurityTabletScope(
      child: AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
      ),
      child: Scaffold(
        backgroundColor: const Color(0xFFF5F6FA),
        appBar: SecurityResponsive.isTablet(context)
            ? SecurityTabletHeader(title: widget.status.label, subtitle: 'Complete the inspection details below', color: _accentColor)
            : AppBar(
          backgroundColor: _accentColor,
          elevation: 0,
          toolbarHeight: SecurityResponsive.size(context, kToolbarHeight, 68),
          iconTheme: IconThemeData(
              color: Colors.white,
              size: SecurityResponsive.size(context, 24, 28)),
          centerTitle: false,
          titleSpacing: 0,
          actions: [Center(child: _langSwitch())],
          title: Obx(() => Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.3,
                ),
              ),
              Text(
                st('form_subtitle'),
                style: TextStyle(
                  color: Colors.white.withOpacity(0.8),
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          )),
          shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(bottom: Radius.circular(24)),
          ),
        ),
        // Never wait on the network here: the saved list shows at once and the
        // pickers say "Loading…" until the first list ever arrives.
        body: Obx(() {
          _lang.lang.value; // rebuild the cards when EN / ਪੰਜਾਬੀ changes
          if (SecurityResponsive.isTablet(context)) return _tabletForm(context);
          if (!wide) return _phoneForm(side, gap);
          return SingleChildScrollView(
            physics: const BouncingScrollPhysics(),
            padding: EdgeInsets.fromLTRB(side, gap, side, gap),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Wide iPads: truck on the left, trailer on the right. Phones: one
                // column in the same order as before.
                SecurityColumns(
                  gap: gap,
                  left: [
                    _truckSection(),
                    if (_controller.selectedTruck.value != null)
                      _inspectionChecklistSection(),
                    if (wide) _notesSection(),
                  ],
                  right: [
                    _trailerSection(),
                    if (VehicleEntryFormController.showDeliverySchedule &&
                        _controller.hasTrailer &&
                        _controller.isLoaded)
                      _deliverySection(),
                  ],
                ),
                if (!wide) ...[
                  SizedBox(height: gap),
                  _notesSection(),
                ],
                SizedBox(height: gap),
                _photosSection(),
                const SizedBox(height: 24),
                _submitButton(),
                const SizedBox(height: 24),
              ],
            ),
          );
        }),
      ),
    ),
    );
  }

  Widget _groupHeader(String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(
        text.toUpperCase(),
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: Colors.grey.shade500,
          letterSpacing: 0.4,
        ),
      ),
    );
  }

  Widget _truckSection() {
    return SectionCard(
      title: st('sec_truck'),
      icon: Icons.local_shipping_rounded,
      accentColor: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ..._voice('truckCard'),
          VehicleSearchField<SecurityTruckModel>(
            label: st('which_truck'),
            required: true,
            items: _controller.trucks,
            selected: _controller.selectedTruck.value,
            titleOf: (t) => t.number ?? '',
            hint: _loadingList ? st('loading_trucks') : st('search_truck'),
            onSelected: _controller.selectTruck,
          ),
          const SizedBox(height: 14),
          LabeledDropdown<String>(
            label: st('truck_fuel'),
            required: true,
            value: _controller.truckFuel.value,
            options: _fuelOptions,
            labelBuilder: _fuelLabel,
            onChanged: (v) => _controller.truckFuel.value = v,
          ),
          const SizedBox(height: 14),
          LabeledTextField(
            label: st('truck_plate'),
            required: true,
            controller: _controller.truckLicensePlateController,
            hint: st('plate_hint'),
          ),
        ],
      ),
    );
  }

  Widget _inspectionChecklistSection() {
    final c = _controller;
    return SectionCard(
      title: st('sec_checklist'),
      icon: Icons.fact_check_rounded,
      accentColor: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ..._voice('truckChecks'),
          CompactYesNoToggle(
              label: st('c_key'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.truckKeyAttached.value,
              onChanged: (v) => c.truckKeyAttached.value = v),
          CompactYesNoToggle(
              label: st('c_mat'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.truckMatt.value,
              onChanged: (v) => c.truckMatt.value = v),
          CompactYesNoToggle(
              label: st('c_logstand'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.logBookStand.value,
              onChanged: (v) => c.logBookStand.value = v),
          TrailerAddonField(controller: c, part: TrailerAddonPart.truckLogBook, accentColor: _accentColor),
          CompactYesNoToggle(
              label: st('c_prepass'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.prePass.value,
              onChanged: (v) => c.prePass.value = v),
          CompactYesNoToggle(
              label: st('c_truck_paperwork'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.truckPaperwork.value,
              onChanged: (v) => c.truckPaperwork.value = v),
          TrailerAddonField(controller: c, part: TrailerAddonPart.truckAlarm, accentColor: _accentColor),
        ],
      ),
    );
  }

  Widget _trailerSection() {
    final c = _controller;
    return SectionCard(
      title: st('sec_trailer'),
      subtitle: c.hasTrailer ? null : st('trailer_optional'),
      icon: Icons.rv_hookup_rounded,
      accentColor: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ..._voice('trailerPage'),
          VehicleSearchField<SecurityTrailerModel>(
            label: st('trailer_number'),
            items: c.trailers,
            selected: c.selectedTrailer.value,
            titleOf: (t) => t.number ?? '',
            subtitleSpansOf: (t) {
              final badges = t.statusBadges;
              if (badges.isEmpty) return [];
              final spans = <InlineSpan>[const TextSpan(text: '(')];
              for (var i = 0; i < badges.length; i++) {
                if (i != 0) spans.add(const TextSpan(text: ', '));
                spans.add(TextSpan(
                  text: badges[i].label,
                  style: TextStyle(
                      color: badges[i].color, fontWeight: FontWeight.w700),
                ));
              }
              spans.add(const TextSpan(text: ')'));
              return spans;
            },
            hint: _loadingList ? st('loading_trailers') : st('search_trailer'),
            onSelected: (t) {
              c.selectTrailer(t);
              _runTrailerReadinessCheck();
            },
          ),
          if (c.hasTrailer) ...[
            const SizedBox(height: 14),
            LabeledDropdown<String>(
              label: st('trailer_fuel'),
              required: true,
              value: c.trailerFuel.value,
              options: _fuelOptions,
              labelBuilder: _fuelLabel,
              onChanged: (v) => c.trailerFuel.value = v,
            ),
            const SizedBox(height: 14),
            LabeledTextField(
              label: st('trailer_plate'),
              required: true,
              controller: c.trailerLicensePlateController,
            ),
            const SizedBox(height: 14),
            TrailerPlateCheckField(controller: c, accentColor: _accentColor),
            const SizedBox(height: 14),
            ChoicePills(
              label: st('empty_or_loaded'),
              required: true,
              value: c.emptyLoaded.value,
              options: [
                ChoicePillOption('empty', st('empty'), const Color(0xFF6B7280)),
                ChoicePillOption('loaded', st('loaded'), const Color(0xFF2563EB)),
              ],
              onChanged: (v) {
                c.emptyLoaded.value = v;
                _runTrailerReadinessCheck();
              },
            ),
            const SizedBox(height: 18),
            _groupHeader(st('trailer_condition')),
            if (c.isEmptyTrailer) ...[
              CompactYesNoToggle(
                  label: st('c_spare'),
                  required: true,
                  positiveLabel: st('yes'),
                  negativeLabel: st('no'),
                  value: c.spareTyre.value,
                  onChanged: (v) => c.spareTyre.value = v),
              TrailerAddonField(controller: c, part: TrailerAddonPart.paperwork, accentColor: _accentColor),
            ],
            CompactYesNoToggle(
                label: st('c_fire'),
                required: true,
                positiveLabel: st('yes'),
                negativeLabel: st('no'),
                value: c.fireExt.value,
                onChanged: (v) => c.fireExt.value = v),
            CompactYesNoToggle(
                label: st('c_triangles'),
                required: true,
                positiveLabel: st('yes'),
                negativeLabel: st('no'),
                value: c.warningTriangles.value,
                onChanged: (v) => c.warningTriangles.value = v),
            TrailerAddonField(controller: c, part: TrailerAddonPart.trailerLogBook, accentColor: _accentColor),
            // Trailer Any Alarm: asked as soon as a trailer is picked.
            if (c.asksTrailerAlarm) ...[
              CompactYesNoToggle(
                  label: st('c_alarm'),
                  required: true,
                  positiveLabel: st('yes'),
                  negativeLabel: st('no'),
                  value: c.alartm.value,
                  onChanged: (v) => c.alartm.value = v),
              TrailerAddonField(controller: c, part: TrailerAddonPart.alarm, accentColor: _accentColor),
            ],
            if (c.isEmptyTrailer) ...[
              CompactYesNoToggle(
                  label: st('c_damage'),
                  required: true,
                  positiveLabel: st('yes'),
                  negativeLabel: st('no'),
                  value: c.damage.value,
                  onChanged: (v) => c.damage.value = v),
              if (c.damage.value == 'yes') ...[
                const SizedBox(height: 6),
                LabeledTextField(
                  label: st('damage_describe'),
                  controller: c.damageDescriptionController,
                  maxLines: 3,
                  hint: st('damage_hint'),
                ),
              ],
              TrailerAddonField(controller: c, part: TrailerAddonPart.damagePhotos, accentColor: _accentColor),
            ],
            if (c.isLoaded) ...[
              const SizedBox(height: 14),
              _groupHeader(st('load_details')),
              ChoicePills(
                label: st('load_type'),
                required: true,
                value: c.loadType.value,
                options: [
                  ChoicePillOption('refer', st('refer'), const Color(0xFF0EA5E9)),
                  ChoicePillOption('dry', st('dry'), const Color(0xFF9333EA)),
                ],
                onChanged: (v) => c.loadType.value = v,
              ),
              const SizedBox(height: 4),
              TrailerAddonField(controller: c, part: TrailerAddonPart.bol, accentColor: _accentColor),
              TrailerAddonField(controller: c, part: TrailerAddonPart.scale, accentColor: _accentColor),
              CompactYesNoToggle(
                  label: st('c_seal'),
                  required: true,
                  positiveLabel: st('yes'),
                  negativeLabel: st('no'),
                  value: c.seal.value,
                  onChanged: (v) => c.seal.value = v),
              TrailerAddonField(controller: c, part: TrailerAddonPart.sealPhotos, accentColor: _accentColor),
              TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _accentColor),
              if (c.isRefer) ...[
                const SizedBox(height: 10),
                LabeledTextField(
                  label: st('set_temp'),
                  required: true,
                  controller: c.setTempController,
                  keyboardType: TextInputType.number,
                  hint: '°F',
                ),
                const SizedBox(height: 14),
                LabeledTextField(
                  label: st('running_temp'),
                  required: true,
                  controller: c.runningTempController,
                  keyboardType: TextInputType.number,
                  hint: '°F',
                ),
                TrailerAddonField(controller: c, part: TrailerAddonPart.tempPhotos, accentColor: _accentColor),
              ],
            ],
            if (c.isEmptyTrailer) ...[
              const SizedBox(height: 14),
              _groupHeader(st('load_details')),
              TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _accentColor),
            ],
          ],
        ],
      ),
    );
  }

  Widget _deliverySection() {
    final c = _controller;
    return SectionCard(
      title: st('sec_delivery'),
      subtitle: c.deliveryDistanceMiles.value == null
          ? st('delivery_hint')
          : null,
      icon: Icons.route_rounded,
      accentColor: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ..._voice('delivery'),
          AddressAutocompleteField(
            label: st('delivery_address'),
            required: true,
            controller: c.deliveryAddressController,
            onPlaceSelected: c.applyPlaceDetails,
          ),
          Obx(() {
            final label = c.routeInfoLabel;
            if (label == null) return const SizedBox.shrink();
            return Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Container(
                width: double.infinity,
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: _accentColor.withOpacity(0.1),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: _accentColor.withOpacity(0.25)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.route_rounded, size: 16, color: _accentColor),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        label,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          color: _accentColor,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 14),
          LabeledDateTimeField(
            label: st('deliver_at'),
            required: true,
            value: c.deliverAt.value,
            onChanged: c.setDeliverAt,
          ),
          const SizedBox(height: 14),
          LabeledDateTimeField(
            label: st('departure_edit'),
            value: c.departureAt.value,
            onChanged: (dt) => c.departureAt.value = dt,
          ),
        ],
      ),
    );
  }

  Widget _notesSection() {
    final c = _controller;
    return SectionCard(
      title: st('sec_notes'),
      icon: Icons.edit_note_rounded,
      accentColor: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ..._voice('driver'),
          Obx(() => DriverMultiSelectField(
                label: st('drivers'),
                drivers: c.drivers,
                selectedIds: c.selectedDriverIds.toList(),
                onChanged: (ids) => c.selectedDriverIds.value = ids,
              )),
          const SizedBox(height: 14),
          YesNoToggle(
              label: st('c_fuelcard'),
              yesLabel: st('yes'),
              noLabel: st('no'),
              value: c.fuelCard.value,
              onChanged: (v) => c.fuelCard.value = v),
          if (c.fuelCard.value == 'no') ...[
            const SizedBox(height: 14),
            LabeledTextField(
              label: st('fuelcard_remark'),
              controller: c.fuelCardRemarkController,
              hint: st('fuelcard_remark'),
            ),
          ],
          const SizedBox(height: 14),
          SecurityColumns(
            gap: 14,
            left: [
              LabeledTextField(
                label: st('description'),
                controller: c.descriptionController,
                maxLines: 4,
                hint: st('notes_hint'),
              ),
            ],
            right: [
              LabeledDropdown<String>(
                label: st('security'),
                required: true,
                value: c.selectedSecurity.value,
                options: kSecurityGuardOptions,
                labelBuilder: (v) => v,
                hint: st('select_security'),
                onChanged: (v) => c.selectedSecurity.value = v,
              ),
            ],
          ),
          // Moved here from the truck checklist: the guard signs off on the inspection.
          CompactYesNoToggle(
              label: st('c_inspect'),
              required: true,
              positiveLabel: st('yes'),
              negativeLabel: st('no'),
              value: c.securityGuardInspect.value,
              onChanged: (v) => c.securityGuardInspect.value = v),
        ],
      ),
    );
  }

  Widget _photosSection() {
    return SectionCard(
      title: st('q_photos'),
      subtitle: st('optional'),
      icon: Icons.photo_camera_rounded,
      accentColor: _accentColor,
      child: EntryPhotosField(controller: _controller, accentColor: _accentColor),
    );
  }

  Future<void> _onSubmit() async {
    if (!await _runTrailerReadinessCheck()) return;
    // Same path as the step-by-step screens: with no internet the entry is kept
    // on the phone and sent later, instead of being lost.
    final (outcome, error) = await _controller.submitViaQueue();
    if (!mounted) return;
    switch (outcome) {
      case SendOutcome.sent:
        Utils.snackBar(st('saved'), _title);
        Get.off(() => VehicleEntryListView(status: widget.status));
      case SendOutcome.queued:
        Utils.snackBar(st('saved_offline'), st('saved_offline_sub'));
        Get.back();
      case SendOutcome.failed:
        Utils.snackBar(st('saved_failed'), error ?? st('check_form'));
    }
  }

  // ---- iPad layout: numbered full-width sections, fields side by side, fixed footer ----

  Widget _yn(String label, Rxn<String> rx, {bool required = true}) => CompactYesNoToggle(
      label: label, required: required, value: rx.value, onChanged: (v) => rx.value = v);

  Widget _tabletForm(BuildContext context) {
    final c = _controller;
    final side = SecurityResponsive.sideInset(context);
    var step = 0;
    final sections = <Widget>[
      _tabletTruck(++step),
      _tabletTrailer(++step),
      if (VehicleEntryFormController.showDeliverySchedule && c.hasTrailer && c.isLoaded) _tabletDelivery(++step),
      SecurityFormSection(
        number: ++step,
        title: 'Photos',
        subtitle: 'Optional — photos of the truck, trailer, seal or any damage',
        color: _accentColor,
        child: EntryPhotosField(controller: c, accentColor: _accentColor, tablet: true),
      ),
      _tabletSignOff(++step),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: SingleChildScrollView(
            physics: const BouncingScrollPhysics(),
            padding: EdgeInsets.fromLTRB(side, 24, side, 32),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var i = 0; i < sections.length; i++) ...[
                  if (i > 0) const SizedBox(height: 20),
                  sections[i],
                ],
              ],
            ),
          ),
        ),
        _tabletFooter(side),
      ],
    );
  }

  Widget _tabletTruck(int n) {
    final c = _controller;
    return SecurityFormSection(
      number: n,
      title: 'Truck',
      subtitle: 'Select the truck, then record its fuel level and licence plate',
      color: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SecurityFieldRow(flex: const [3, 2, 3], [
            VehicleSearchField<SecurityTruckModel>(
              label: 'Truck Number',
              required: true,
              items: c.trucks,
              selected: c.selectedTruck.value,
              titleOf: (t) => t.number ?? '',
              hint: _loadingList ? 'Loading trucks…' : 'Search truck number...',
              onSelected: c.selectTruck,
            ),
            LabeledDropdown<String>(
              label: 'Truck Fuel',
              required: true,
              value: c.truckFuel.value,
              options: _fuelOptions,
              labelBuilder: _fuelLabel,
              onChanged: (v) => c.truckFuel.value = v,
            ),
            LabeledTextField(
              label: 'Truck License Plate',
              required: true,
              controller: c.truckLicensePlateController,
              hint: 'License plate number',
            ),
          ]),
          if (c.selectedTruck.value != null) ...[
            const SecurityFormSubhead('Truck checklist'),
            SecurityCheckGrid([
              _yn('Truck Key Attached', c.truckKeyAttached),
              _yn('Truck Matt', c.truckMatt),
              _yn('Log Book Stand', c.logBookStand),
              _yn('Log Book OK? (Truck)', c.truckLogBook),
              _yn('Pre Pass', c.prePass),
              _yn('Paperwork', c.truckPaperwork),
              _yn('Any Alarm (Truck)', c.truckAlarm),
            ]),
            TrailerAddonField(controller: c, part: TrailerAddonPart.truckLogBook, accentColor: _accentColor, tablet: true, extrasOnly: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.truckAlarm, accentColor: _accentColor, tablet: true, extrasOnly: true),
          ],
        ],
      ),
    );
  }

  Widget _tabletTrailer(int n) {
    final c = _controller;
    final search = VehicleSearchField<SecurityTrailerModel>(
      label: 'Trailer Number',
      items: c.trailers,
      selected: c.selectedTrailer.value,
      titleOf: (t) => t.number ?? '',
      subtitleSpansOf: (t) {
        final badges = t.statusBadges;
        if (badges.isEmpty) return [];
        final spans = <InlineSpan>[const TextSpan(text: '(')];
        for (var i = 0; i < badges.length; i++) {
          if (i != 0) spans.add(const TextSpan(text: ', '));
          spans.add(TextSpan(
            text: badges[i].label,
            style: TextStyle(color: badges[i].color, fontWeight: FontWeight.w700),
          ));
        }
        spans.add(const TextSpan(text: ')'));
        return spans;
      },
      hint: _loadingList ? 'Loading trailers…' : 'Search trailer number...',
      onSelected: (t) {
        c.selectTrailer(t);
        _runTrailerReadinessCheck();
      },
    );
    return SecurityFormSection(
      number: n,
      title: 'Trailer',
      subtitle: c.hasTrailer
          ? 'Trailer details, condition and load'
          : 'Optional — leave blank for a truck-only entry',
      color: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SecurityFieldRow(flex: const [3, 2, 3], [
            search,
            if (c.hasTrailer)
              LabeledDropdown<String>(
                label: 'Trailer Fuel',
                required: true,
                value: c.trailerFuel.value,
                options: _fuelOptions,
                labelBuilder: _fuelLabel,
                onChanged: (v) => c.trailerFuel.value = v,
              )
            else
              const SizedBox(),
            if (c.hasTrailer)
              LabeledTextField(
                label: 'Trailer License Plate',
                required: true,
                controller: c.trailerLicensePlateController,
                hint: 'License plate number',
              )
            else
              const SizedBox(),
          ]),
          if (c.hasTrailer) ...[
            const SizedBox(height: 20),
            TrailerPlateCheckField(controller: c, accentColor: _accentColor, tablet: true),
            const SizedBox(height: 20),
            SecurityFieldRow([
              ChoicePills(
                label: 'Empty or Loaded',
                required: true,
                value: c.emptyLoaded.value,
                options: const [
                  ChoicePillOption('empty', 'Empty', Color(0xFF6B7280)),
                  ChoicePillOption('loaded', 'Loaded', Color(0xFF2563EB)),
                ],
                onChanged: (v) {
                  c.emptyLoaded.value = v;
                  _runTrailerReadinessCheck();
                },
              ),
              if (c.isLoaded)
                ChoicePills(
                  label: 'Load Type',
                  required: true,
                  value: c.loadType.value,
                  options: const [
                    ChoicePillOption('refer', 'Refer', Color(0xFF0EA5E9)),
                    ChoicePillOption('dry', 'Dry', Color(0xFF9333EA)),
                  ],
                  onChanged: (v) => c.loadType.value = v,
                )
              else
                const SizedBox(),
            ]),
            if (c.isLoaded && c.isRefer) ...[
              const SizedBox(height: 20),
              SecurityFieldRow([
                LabeledTextField(
                  label: 'Set Temp (°F)',
                  required: true,
                  controller: c.setTempController,
                  keyboardType: TextInputType.number,
                  hint: '°F',
                ),
                LabeledTextField(
                  label: 'Running Temp (°F)',
                  required: true,
                  controller: c.runningTempController,
                  keyboardType: TextInputType.number,
                  hint: '°F',
                ),
              ]),
              TrailerAddonField(controller: c, part: TrailerAddonPart.tempPhotos, accentColor: _accentColor, tablet: true),
            ],
            const SecurityFormSubhead('Trailer checklist'),
            SecurityCheckGrid([
              if (c.isEmptyTrailer) _yn('Spare Tyre', c.spareTyre),
              if (c.isEmptyTrailer) _yn('Registration', c.registration),
              _yn('Fire Ext.', c.fireExt),
              _yn('Warning Triangles', c.warningTriangles),
              _yn('Log Book OK? (Trailer)', c.logBookOk),
              if (c.isEmptyTrailer) _yn('Damage', c.damage),
              if (c.isLoaded) _yn('Do you have BOL?', c.bol),
              if (c.isLoaded) _yn('Scale', c.scale),
              if (c.isLoaded) _yn('Seal', c.seal),
              if (c.asksTrailerAlarm) _yn('Any Alarm (Trailer)', c.alartm),
              if (c.isEmptyTrailer) _yn('Load Locks', c.loadLocks),
            ]),
            if (c.isEmptyTrailer && c.damage.value == 'yes') ...[
              const SizedBox(height: 20),
              LabeledTextField(
                label: 'Damage Description',
                controller: c.damageDescriptionController,
                maxLines: 3,
                hint: 'Describe the damage...',
              ),
            ],
            // Extras for the answers above (photos, counts, details); each shows only when it applies.
            TrailerAddonField(controller: c, part: TrailerAddonPart.trailerLogBook, accentColor: _accentColor, tablet: true, extrasOnly: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.paperwork, accentColor: _accentColor, tablet: true, extrasOnly: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.damagePhotos, accentColor: _accentColor, tablet: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.bol, accentColor: _accentColor, tablet: true, extrasOnly: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.sealPhotos, accentColor: _accentColor, tablet: true),
            if (c.isSealedLoaded) TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _accentColor, tablet: true) else TrailerAddonField(controller: c, part: TrailerAddonPart.loadLocks, accentColor: _accentColor, tablet: true, extrasOnly: true),
            TrailerAddonField(controller: c, part: TrailerAddonPart.alarm, accentColor: _accentColor, tablet: true),
          ],
        ],
      ),
    );
  }

  Widget _tabletDelivery(int n) {
    final c = _controller;
    return SecurityFormSection(
      number: n,
      title: 'Delivery schedule',
      subtitle: 'Pick the delivery address; departure time is calculated from it',
      color: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AddressAutocompleteField(
            label: 'Delivery Address',
            required: true,
            controller: c.deliveryAddressController,
            onPlaceSelected: c.applyPlaceDetails,
          ),
          Obx(() {
            final label = c.routeInfoLabel;
            if (label == null) return const SizedBox.shrink();
            return Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Row(children: [
                Icon(Icons.route_rounded, size: 18, color: _accentColor),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(label,
                      style: TextStyle(
                          fontSize: 13.5, fontWeight: FontWeight.w700, color: _accentColor)),
                ),
              ]),
            );
          }),
          const SizedBox(height: 20),
          SecurityFieldRow([
            LabeledDateTimeField(
              label: 'Deliver At',
              required: true,
              value: c.deliverAt.value,
              onChanged: c.setDeliverAt,
            ),
            LabeledDateTimeField(
              label: 'Departure At (auto, editable)',
              value: c.departureAt.value,
              onChanged: (dt) => c.departureAt.value = dt,
            ),
          ]),
        ],
      ),
    );
  }

  Widget _tabletSignOff(int n) {
    final c = _controller;
    return SecurityFormSection(
      number: n,
      title: 'Driver & sign-off',
      subtitle: 'Who brought the vehicle, paperwork and the guard on duty',
      color: _accentColor,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SecurityFieldRow([
            DriverMultiSelectField(
              label: 'Driver(s)',
              drivers: c.drivers,
              selectedIds: c.selectedDriverIds.toList(),
              onChanged: (ids) => c.selectedDriverIds.value = ids,
            ),
            LabeledDropdown<String>(
              label: 'Security',
              required: true,
              value: c.selectedSecurity.value,
              options: kSecurityGuardOptions,
              labelBuilder: (v) => v,
              hint: 'Select Security',
              onChanged: (v) => c.selectedSecurity.value = v,
            ),
          ]),
          const SizedBox(height: 20),
          _yn('Did Security Guard Inspect', c.securityGuardInspect),
          const SizedBox(height: 20),
          SecurityFieldRow([
            YesNoToggle(
                label: 'Fuel Card',
                value: c.fuelCard.value,
                onChanged: (v) => c.fuelCard.value = v),
            if (c.fuelCard.value == 'no')
              LabeledTextField(
                label: 'Fuel Card Remark',
                controller: c.fuelCardRemarkController,
                hint: 'What happened to the fuel card?',
              )
            else
              const SizedBox(),
          ]),
          const SizedBox(height: 20),
          LabeledTextField(
            label: 'Description',
            controller: c.descriptionController,
            maxLines: 3,
            hint: 'Any additional notes...',
          ),
        ],
      ),
    );
  }

  Widget _tabletFooter(double side) {
    final bottomInset = MediaQuery.of(context).padding.bottom;
    return Container(
      padding: EdgeInsets.fromLTRB(side, 16, side, 16 + bottomInset),
      decoration: BoxDecoration(
        color: Colors.white,
        border: const Border(top: BorderSide(color: Color(0xFFE5E7EB))),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.04),
            blurRadius: 12,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      child: Row(
        children: [
          Icon(Icons.info_outline_rounded, size: 20, color: Colors.grey.shade500),
          const SizedBox(width: 8),
          Expanded(
            child: Text.rich(
              TextSpan(children: [
                const TextSpan(text: 'Fields marked '),
                const TextSpan(
                    text: '*', style: TextStyle(color: Color(0xFFDC2626), fontWeight: FontWeight.w700)),
                const TextSpan(text: ' are required'),
              ]),
              style: TextStyle(fontSize: 14, color: Colors.grey.shade600),
            ),
          ),
          OutlinedButton(
            onPressed: () => Get.back(),
            style: OutlinedButton.styleFrom(
              foregroundColor: Colors.grey.shade800,
              side: const BorderSide(color: Color(0xFFD1D5DB)),
              padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 18),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
            ),
            child: const Text('Cancel'),
          ),
          const SizedBox(width: 14),
          Obx(() => SizedBox(
                width: 280,
                child: ElevatedButton.icon(
                  onPressed: _controller.submitting.value ? null : _onSubmit,
                  icon: _controller.submitting.value
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5),
                        )
                      : const Icon(Icons.check_rounded, size: 22),
                  label: Text('Submit ${widget.status.label}'),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _accentColor,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: _accentColor.withOpacity(0.6),
                    disabledForegroundColor: Colors.white,
                    elevation: 0,
                    padding: const EdgeInsets.symmetric(vertical: 18),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                  ),
                ),
              )),
        ],
      ),
    );
  }

  Widget _submitButton() {
    return Obx(() => SecurityContent(
          maxWidth: 520,
          child: SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: _controller.submitting.value ? null : _onSubmit,
            style: ElevatedButton.styleFrom(
              backgroundColor: _accentColor,
              foregroundColor: Colors.white,
              elevation: 0,
              padding: EdgeInsets.symmetric(
                  vertical: SecurityResponsive.size(context, 16, 20)),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)),
            ),
            child: _controller.submitting.value
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                        color: Colors.white, strokeWidth: 2.5),
                  )
                : Text(
                    st(widget.status == VehicleEntryStatus.entry ? 'submit_entry' : 'submit_exit'),
                    style: const TextStyle(
                        fontSize: 15, fontWeight: FontWeight.w700),
                  ),
          ),
        ),
        ));
  }
}

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:uscitylink/controller/login_controller.dart';
import 'package:uscitylink/utils/constant/colors.dart';
import 'package:uscitylink/utils/constant/image_strings.dart';
import 'package:uscitylink/utils/device/device_utility.dart';
import 'package:uscitylink/views/trip/track_load_view.dart';
import 'package:uscitylink/views/widgets/logo_widgets.dart';

/// Sign-in screen. Picks its layout from the screen size, so it adapts on its own:
/// - phone: the single column it has always had;
/// - iPad / tablet portrait: a centred sign-in card;
/// - iPad / tablet landscape: brand panel on the left, sign-in card on the right.
/// "Tablet" is a shortest side of 600+ points, the same rule the security dashboard uses.
class LoginView extends StatefulWidget {
  const LoginView({super.key});

  @override
  _LoginViewState createState() => _LoginViewState();
}

class _LoginViewState extends State<LoginView>
    with SingleTickerProviderStateMixin {
  late AnimationController _controller;
  late Animation<double> _fadeAnimation;

  // Access the LoginController to use the TextEditingController
  final loginController = Get.put(LoginController());

  static const double _tabletBreakpoint = 600;
  static const double _cardMaxWidth = 460;
  static const Color _border = Color(0xFFE2E8F0);

  @override
  void initState() {
    super.initState();

    _controller = AnimationController(
      duration: const Duration(seconds: 2),
      vsync: this,
    )..forward(); // Start the animation
    _fadeAnimation = Tween<double>(begin: 0, end: 1).animate(_controller);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    TDeviceUtils.hideKeyboard(context);
    loginController.loginApi(context);
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final isTablet = size.shortestSide >= _tabletBreakpoint;
    final isLandscape = size.width > size.height;

    Widget body;
    if (!isTablet) {
      body = _phoneLayout();
    } else if (isLandscape) {
      body = _tabletLandscapeLayout();
    } else {
      body = _tabletPortraitLayout();
    }

    return Scaffold(
      backgroundColor: isTablet ? TColors.primaryBackground : null,
      body: FadeTransition(opacity: _fadeAnimation, child: body),
    );
  }

  // ---- Phone: unchanged look ------------------------------------------------------------------

  Widget _phoneLayout() {
    return SingleChildScrollView(
      child: Padding(
        padding: const EdgeInsets.all(18.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.1),
            const LogoWidgets(),
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.01),
            _emailField(),
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.03),
            _loginButton(height: 50),
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.02),
            _orDivider(),
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.02),
            _trackLoadTile(),
            SizedBox(height: TDeviceUtils.getScreenHeight() * 0.01),
          ],
        ),
      ),
    );
  }

  // ---- iPad portrait: centred card --------------------------------------------------------------

  Widget _tabletPortraitLayout() {
    return SafeArea(
      child: _scrollCentered(
        padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 40),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: _cardMaxWidth + 40),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const LogoWidgets(height: 180),
              const SizedBox(height: 24),
              _signInCard(),
            ],
          ),
        ),
      ),
    );
  }

  // ---- iPad landscape: brand panel + card -------------------------------------------------------

  Widget _tabletLandscapeLayout() {
    return Row(
      children: [
        Expanded(flex: 5, child: _brandPanel()),
        Expanded(
          flex: 6,
          child: SafeArea(
            left: false,
            child: _scrollCentered(
              padding: const EdgeInsets.symmetric(horizontal: 48, vertical: 32),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: _cardMaxWidth),
                child: _signInCard(),
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _brandPanel() {
    return Container(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [TColors.primary, TColors.primaryStaff],
        ),
      ),
      child: SafeArea(
        right: false,
        child: LayoutBuilder(
          builder: (context, constraints) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: constraints.maxHeight),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(48, 40, 40, 40),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Image.asset(TImages.logoWhite, height: 110, fit: BoxFit.contain),
                    const SizedBox(height: 36),
                    const Text(
                      "Stay connected on every load",
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 30,
                        height: 1.2,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      "Drivers and dispatch in one place, wherever the road goes.",
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.75),
                        fontSize: 16,
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: 32),
                    _brandPoint(Icons.chat_bubble_outline_rounded, "Chat with dispatch in real time"),
                    _brandPoint(Icons.local_shipping_outlined, "Follow loads and trips live"),
                    _brandPoint(Icons.verified_user_outlined, "Secure sign-in with a one-time code or password"),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _brandPoint(IconData icon, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, color: Colors.white, size: 20),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Text(
              text,
              style: TextStyle(color: Colors.white.withValues(alpha: 0.9), fontSize: 15),
            ),
          ),
        ],
      ),
    );
  }

  // ---- Shared pieces ------------------------------------------------------------------------

  /// Centres [child] and keeps it scrollable when the keyboard takes part of the screen.
  Widget _scrollCentered({required EdgeInsets padding, required Widget child}) {
    return LayoutBuilder(
      builder: (context, constraints) => SingleChildScrollView(
        padding: padding,
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: constraints.maxHeight - padding.vertical),
          child: Center(child: child),
        ),
      ),
    );
  }

  Widget _signInCard() {
    return Container(
      padding: const EdgeInsets.fromLTRB(32, 32, 32, 28),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _border),
        boxShadow: [
          BoxShadow(
            color: TColors.primary.withValues(alpha: 0.06),
            blurRadius: 30,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            "Welcome back",
            style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: TColors.primary),
          ),
          const SizedBox(height: 6),
          Text(
            "Sign in with your mobile number or email address.",
            style: TextStyle(fontSize: 15, color: Colors.grey.shade600),
          ),
          const SizedBox(height: 28),
          _emailField(tablet: true),
          const SizedBox(height: 20),
          _loginButton(height: 54),
          const SizedBox(height: 24),
          _orDivider(),
          const SizedBox(height: 20),
          _trackLoadTile(),
        ],
      ),
    );
  }

  Widget _emailField({bool tablet = false}) {
    const hintStyle = TextStyle(
      color: Colors.grey,
      fontSize: 14,
      fontWeight: FontWeight.w600,
    );
    return TextField(
      controller: loginController.emailController.value,
      focusNode: loginController.emailFoucsNode.value,
      keyboardType: TextInputType.emailAddress,
      autocorrect: false,
      textInputAction: TextInputAction.go,
      onSubmitted: (_) => _submit(),
      style: tablet ? const TextStyle(fontSize: 16) : null,
      decoration: tablet
          ? InputDecoration(
              hintText: "Mobile number or email address",
              hintStyle: hintStyle.copyWith(fontSize: 15),
              prefixIcon: Icon(Icons.person_outline_rounded, color: Colors.grey.shade500),
              filled: true,
              fillColor: const Color(0xFFF8FAFC),
              contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: _border),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: _border),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: TColors.primary, width: 1.5),
              ),
            )
          : const InputDecoration(
              hintText: "Mobile number or email address",
              hintStyle: hintStyle,
            ),
    );
  }

  Widget _loginButton({required double height}) {
    return SizedBox(
      width: double.infinity,
      height: height,
      child: ElevatedButton(
        style: ElevatedButton.styleFrom(
          padding: const EdgeInsets.symmetric(vertical: 15),
        ),
        onPressed: _submit,
        child: const Text(
          "Log in",
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }

  Widget _orDivider() {
    return Row(children: [
      Expanded(child: Divider(color: Colors.grey.shade300)),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Text("or", style: TextStyle(color: Colors.grey.shade500)),
      ),
      Expanded(child: Divider(color: Colors.grey.shade300)),
    ]);
  }

  // Customers / shippers: follow a load with the code the carrier sent (no account)
  Widget _trackLoadTile() {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        key: const Key('trackLoadButton'),
        borderRadius: BorderRadius.circular(14),
        onTap: () => Get.to(() => const TrackLoadView()),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: _border),
          ),
          child: Row(children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(color: const Color(0xFF0B2545).withValues(alpha: 0.08), shape: BoxShape.circle),
              child: const Icon(Icons.local_shipping_rounded, color: Color(0xFF0B2545)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text("Track a load", style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text("Have a tracking code? See your shipment live", style: TextStyle(fontSize: 12.5, color: Colors.grey.shade600)),
              ]),
            ),
            Icon(Icons.chevron_right_rounded, color: Colors.grey.shade500),
          ]),
        ),
      ),
    );
  }
}

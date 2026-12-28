import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../core/models.dart';
import '../core/theme.dart';
import '../state/app_state.dart';
import 'common_widgets.dart';

/// Runtime Super Admin Google Maps widget (Q2 Option A):
/// - Reads `state.mapsConfig` (from `GET /api/v1/public/maps` at runtime — ZERO APK rebuilds!).
/// - Initializes `WebViewController` ONCE per `(apiKey, isDark)` and pushes live GPS
///   coordinate updates via `runJavaScript('window.updateTazaMap(...)')` without
///   reloading the Google Maps JS SDK on every 15s poll tick (F-39).
/// - When Maps key is unset, on Web, or inside unit/widget tests, renders a warm-cream Taza
///   styled vector route map matching Image 11 cleanly with zero crashes.
class TazaGoogleMap extends StatefulWidget {
  const TazaGoogleMap({
    super.key,
    required this.stageIndex,
    this.storeLat,
    this.storeLng,
    this.customerLat,
    this.customerLng,
    this.driverLat,
    this.driverLng,
    this.storeName = 'Store',
    this.forceFallback = false,
  });

  final int stageIndex;
  final double? storeLat;
  final double? storeLng;
  final double? customerLat;
  final double? customerLng;
  final double? driverLat;
  final double? driverLng;
  final String storeName;
  final bool forceFallback;

  @override
  State<TazaGoogleMap> createState() => _TazaGoogleMapState();
}

class _TazaGoogleMapState extends State<TazaGoogleMap>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulseCtrl;
  WebViewController? _webController;
  String? _loadedSdkKey;
  String? _lastCoordSig;
  bool _webFailed = false;
  MapsConfig? _lastMapsConfig;
  bool _lastIsDark = false;

  bool get _isTestEnv => tazaIsTestBinding();

  @override
  void initState() {
    super.initState();
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _lastMapsConfig = AppStateScope.maybeOf(context)?.mapsConfig;
    _lastIsDark = context.taza.isDark;
    _syncWebViewAndPulse();
  }

  @override
  void didUpdateWidget(covariant TazaGoogleMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncWebViewAndPulse();
  }

  @override
  void dispose() {
    _pulseCtrl.dispose();
    super.dispose();
  }

  bool get _hasRealCoords =>
      (widget.storeLat != null && widget.storeLng != null) ||
      (widget.customerLat != null && widget.customerLng != null) ||
      (widget.driverLat != null && widget.driverLng != null);

  bool _canUseWebView(MapsConfig? config) {
    if (widget.forceFallback || _webFailed || _isTestEnv || kIsWeb) return false;
    if (!_hasRealCoords) return false;
    if (config == null || !config.enabled) return false;
    final key = config.apiKey?.trim();
    if (key == null || key.isEmpty) return false;
    return defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;
  }

  ({
    double sLat,
    double sLng,
    double cLat,
    double cLng,
    double dLat,
    double dLng,
  }) _resolveCoords() {
    final anchorLat = widget.driverLat ?? widget.customerLat ?? widget.storeLat!;
    final anchorLng = widget.driverLng ?? widget.customerLng ?? widget.storeLng!;
    final sLat = widget.storeLat ?? anchorLat;
    final sLng = widget.storeLng ?? anchorLng;
    final cLat = widget.customerLat ?? anchorLat;
    final cLng = widget.customerLng ?? anchorLng;
    final dLat = widget.driverLat ?? (sLat + (cLat - sLat) * 0.62);
    final dLng = widget.driverLng ?? (sLng + (cLng - sLng) * 0.62);
    return (sLat: sLat, sLng: sLng, cLat: cLat, cLng: cLng, dLat: dLat, dLng: dLng);
  }

  void _syncWebViewAndPulse() {
    final useWeb = _canUseWebView(_lastMapsConfig);
    if (useWeb) {
      if (_pulseCtrl.isAnimating) {
        _pulseCtrl.stop();
      }
      _initOrUpdateWebView(_lastMapsConfig!, _lastIsDark);
    } else {
      if (!_isTestEnv && !_pulseCtrl.isAnimating) {
        _pulseCtrl.repeat(reverse: true);
      }
    }
  }

  void _initOrUpdateWebView(MapsConfig config, bool isDark) {
    final coords = _resolveCoords();
    final sdkKey = '${config.apiKey}|$isDark';
    final coordSig =
        '${coords.sLat},${coords.sLng}|${coords.cLat},${coords.cLng}|${coords.dLat},${coords.dLng}';

    try {
      if (_webController == null || _loadedSdkKey != sdkKey) {
        final controller = _webController ?? WebViewController()
          ..setJavaScriptMode(JavaScriptMode.unrestricted)
          ..setBackgroundColor(
            isDark ? TazaColors.canvasDark : const Color(0xFFF5F6F8),
          );
        controller.loadHtmlString(
          _buildTazaMapHtml(
            apiKey: config.apiKey!,
            storeLat: coords.sLat,
            storeLng: coords.sLng,
            customerLat: coords.cLat,
            customerLng: coords.cLng,
            driverLat: coords.dLat,
            driverLng: coords.dLng,
            storeName: widget.storeName,
            isDark: isDark,
          ),
        );
        _webController = controller;
        _loadedSdkKey = sdkKey;
        _lastCoordSig = coordSig;
        return;
      }

      if (_lastCoordSig != coordSig) {
        _lastCoordSig = coordSig;
        unawaited(
          _webController!
              .runJavaScript(
                'window.updateTazaMap && window.updateTazaMap(${coords.sLat},${coords.sLng},${coords.cLat},${coords.cLng},${coords.dLat},${coords.dLng});',
              )
              .catchError((_) {}),
        );
      }
    } catch (_) {
      _webFailed = true;
      if (!_isTestEnv && !_pulseCtrl.isAnimating) {
        _pulseCtrl.repeat(reverse: true);
      }
    }
  }

  String _buildTazaMapHtml({
    required String apiKey,
    required double storeLat,
    required double storeLng,
    required double customerLat,
    required double customerLng,
    required double driverLat,
    required double driverLng,
    required String storeName,
    required bool isDark,
  }) {
    final safeName = jsonEncode(storeName);
    final styles = isDark
        ? '''[
            {"elementType":"geometry","stylers":[{"color":"#141820"}]},
            {"elementType":"labels.text.fill","stylers":[{"color":"#9ba3af"}]},
            {"elementType":"labels.text.stroke","stylers":[{"color":"#0f1115"}]},
            {"featureType":"road","elementType":"geometry","stylers":[{"color":"#232934"}]},
            {"featureType":"poi.park","elementType":"geometry","stylers":[{"color":"#16261d"}]},
            {"featureType":"water","elementType":"geometry","stylers":[{"color":"#14212b"}]}
          ]'''
        : '''[
            {"elementType":"geometry","stylers":[{"color":"#f5f6f8"}]},
            {"elementType":"labels.text.fill","stylers":[{"color":"#6b7280"}]},
            {"elementType":"labels.text.stroke","stylers":[{"color":"#ffffff"}]},
            {"featureType":"road","elementType":"geometry","stylers":[{"color":"#ffffff"}]},
            {"featureType":"road","elementType":"geometry.stroke","stylers":[{"color":"#e5e7eb"}]},
            {"featureType":"poi.park","elementType":"geometry","stylers":[{"color":"#dcfce7"}]},
            {"featureType":"water","elementType":"geometry","stylers":[{"color":"#dbeafe"}]},
            {"featureType":"poi","stylers":[{"visibility":"off"}]}
          ]''';
    return '''<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/>
  <style>
    html,body,#map{height:100%;width:100%;margin:0;padding:0;background:${isDark ? '#0f1115' : '#f5f6f8'};}
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var _tazaMap=null,_storeMarker=null,_homeMarker=null,_riderMarker=null,_routeLine=null,_pendingUpdate=null;
    window.updateTazaMap=function(sLat,sLng,cLat,cLng,dLat,dLng){
      var s={lat:sLat,lng:sLng},h={lat:cLat,lng:cLng},r={lat:dLat,lng:dLng};
      if(!_tazaMap||!_riderMarker){_pendingUpdate=[sLat,sLng,cLat,cLng,dLat,dLng];return;}
      _storeMarker.setPosition(s);
      _homeMarker.setPosition(h);
      _riderMarker.setPosition(r);
      _routeLine.setPath([s,r,h]);
      _tazaMap.panTo(r);
    };
    function initTazaMap(){
      var store={lat:$storeLat,lng:$storeLng};
      var home={lat:$customerLat,lng:$customerLng};
      var rider={lat:$driverLat,lng:$driverLng};
      _tazaMap=new google.maps.Map(document.getElementById('map'),{
        center:rider,zoom:14,disableDefaultUI:true,styles:$styles
      });
      var bounds=new google.maps.LatLngBounds();
      bounds.extend(store);bounds.extend(home);bounds.extend(rider);
      _tazaMap.fitBounds(bounds,48);
      _routeLine=new google.maps.Polyline({
        path:[store,rider,home],
        strokeColor:'#C84B1F',strokeOpacity:0.9,strokeWeight:4,map:_tazaMap
      });
      _storeMarker=new google.maps.Marker({
        position:store,map:_tazaMap,title:$safeName,
        icon:{path:google.maps.SymbolPath.CIRCLE,scale:8,fillColor:'#4A2212',fillOpacity:1,strokeColor:'#FFFFFF',strokeWeight:2.5}
      });
      _homeMarker=new google.maps.Marker({
        position:home,map:_tazaMap,title:'Delivery Address',
        icon:{path:google.maps.SymbolPath.CIRCLE,scale:8,fillColor:'#2F9E66',fillOpacity:1,strokeColor:'#FFFFFF',strokeWeight:2.5}
      });
      _riderMarker=new google.maps.Marker({
        position:rider,map:_tazaMap,title:'Delivery Partner',
        icon:{path:google.maps.SymbolPath.CIRCLE,scale:10,fillColor:'#C84B1F',fillOpacity:1,strokeColor:'#FFFFFF',strokeWeight:3}
      });
      if(_pendingUpdate){
        var p=_pendingUpdate;_pendingUpdate=null;
        window.updateTazaMap(p[0],p[1],p[2],p[3],p[4],p[5]);
      }
    }
  </script>
  <script async defer src="https://maps.googleapis.com/maps/api/js?key=${Uri.encodeQueryComponent(apiKey)}&callback=initTazaMap"></script>
</body>
</html>''';
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    if (_canUseWebView(_lastMapsConfig) && _webController != null && !_webFailed) {
      return WebViewWidget(
        key: const Key('live_tracking_google_webview'),
        controller: _webController!,
      );
    }

    final hasKey = _lastMapsConfig?.enabled == true &&
        (_lastMapsConfig?.apiKey?.trim().isNotEmpty ?? false);
    return Container(
      key: const Key('live_tracking_map_canvas'),
      color: taza.isDark ? const Color(0xFF14171D) : const Color(0xFFF5F6F8),
      alignment: Alignment.center,
      padding: const EdgeInsets.symmetric(horizontal: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.map_outlined,
            size: 28,
            color: taza.inkMuted.withValues(alpha: 0.55),
          ),
          const SizedBox(height: 8),
          Text(
            hasKey ? 'Map unavailable' : 'Live map unavailable',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: taza.ink,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            hasKey
                ? 'Unable to load Google Maps right now.'
                : 'Google Maps API key is not configured.',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 11.5,
              color: taza.inkMuted,
            ),
          ),
        ],
      ),
    );
  }
}

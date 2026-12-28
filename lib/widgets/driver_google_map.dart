import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../core/models.dart';
import '../core/theme.dart';

/// Runtime Super Admin Google Maps widget (Zero APK Rebuild — fetches key from `/api/v1/public/maps`).
/// Initializes `WebViewController` once per API key and pushes live rider/pickup/dropoff
/// coordinates & route polylines incrementally via `controller.runJavaScript(...)` in
/// `didUpdateWidget()` without reloading Google Maps JS SDK on every GPS ping (F-39).
class DriverGoogleMap extends StatefulWidget {
  const DriverGoogleMap({
    super.key,
    this.mapsConfig,
    this.driverLat,
    this.driverLng,
    this.storeLat,
    this.storeLng,
    this.customerLat,
    this.customerLng,
    this.storeLabel = 'Pickup Store',
    this.customerLabel = 'Customer Dropoff',
    this.directions,
    this.fleetStops = const [],
    this.distanceKm,
    this.etaMinutes,
    this.height = 240,
    this.forceCanvasFallback = false,
  });

  final MapsConfig? mapsConfig;
  final double? driverLat;
  final double? driverLng;
  final double? storeLat;
  final double? storeLng;
  final double? customerLat;
  final double? customerLng;
  final String storeLabel;
  final String customerLabel;
  final DirectionsResult? directions;
  final List<FleetTripStop> fleetStops;
  final double? distanceKm;
  final int? etaMinutes;
  final double height;
  final bool forceCanvasFallback;

  @override
  State<DriverGoogleMap> createState() => _DriverGoogleMapState();
}

class _DriverGoogleMapState extends State<DriverGoogleMap> {
  WebViewController? _controller;
  String? _loadedApiKey;
  bool? _loadedIsDark;
  String? _lastPayloadSignature;
  bool _pageLoaded = false;

  bool get _canUseWebView {
    if (widget.forceCanvasFallback || kIsWeb) return false;
    final key = widget.mapsConfig?.apiKey;
    if (widget.mapsConfig?.hasValidKey != true || key == null || key.isEmpty) {
      return false;
    }
    return WebViewPlatform.instance != null;
  }

  bool get _isDark => Theme.of(context).brightness == Brightness.dark;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _initOrUpdateWebView(isDark: _isDark);
  }

  @override
  void didUpdateWidget(covariant DriverGoogleMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    _initOrUpdateWebView(isDark: _isDark);
  }

  Map<String, dynamic> _buildPayload() {
    final points = <Map<String, dynamic>>[];
    if (widget.driverLat != null && widget.driverLng != null) {
      points.add({
        'lat': widget.driverLat,
        'lng': widget.driverLng,
        'kind': 'driver',
        'label': 'You',
      });
    }
    if (widget.storeLat != null && widget.storeLng != null) {
      points.add({
        'lat': widget.storeLat,
        'lng': widget.storeLng,
        'kind': 'store',
        'label': widget.storeLabel,
      });
    }
    if (widget.customerLat != null && widget.customerLng != null) {
      points.add({
        'lat': widget.customerLat,
        'lng': widget.customerLng,
        'kind': 'customer',
        'label': widget.customerLabel,
      });
    }
    for (final stop in widget.fleetStops) {
      if (stop.lat != null && stop.lng != null) {
        points.add({
          'lat': stop.lat,
          'lng': stop.lng,
          'kind': stop.isDone ? 'done' : 'stop',
          'label': '#${stop.sequence} ${stop.label}',
        });
      }
    }

    final polylinePath = (widget.directions?.points ?? const <RoutePoint>[])
        .map((p) => {'lat': p.lat, 'lng': p.lng})
        .toList();

    final routeKey = jsonEncode({
      's': [widget.storeLat, widget.storeLng],
      'c': [widget.customerLat, widget.customerLng],
      'p': widget.directions?.polyline,
      'stops': widget.fleetStops.map((s) => [s.sequence, s.lat, s.lng]).toList(),
    });

    return {
      'markers': points,
      'path': polylinePath,
      'routeKey': routeKey,
    };
  }

  void _initOrUpdateWebView({required bool isDark}) {
    if (!_canUseWebView) {
      _controller = null;
      _loadedApiKey = null;
      _loadedIsDark = null;
      _lastPayloadSignature = null;
      _pageLoaded = false;
      return;
    }

    final apiKey = widget.mapsConfig!.apiKey!;
    final payload = _buildPayload();
    final payloadJson = jsonEncode(payload);
    final bgColor =
        isDark ? DriverColors.canvasDark : DriverColors.canvasLight;

    // Initialize WebView & load Google Maps JS SDK ONCE per API key.
    if (_controller == null || _loadedApiKey != apiKey) {
      _loadedApiKey = apiKey;
      _loadedIsDark = isDark;
      _lastPayloadSignature = payloadJson;
      _pageLoaded = false;

      try {
        final ctrl = _controller ?? WebViewController();
        ctrl
          ..setJavaScriptMode(JavaScriptMode.unrestricted)
          ..setBackgroundColor(bgColor)
          ..setNavigationDelegate(
            NavigationDelegate(
              onPageFinished: (_) {
                _pageLoaded = true;
                final latest = _lastPayloadSignature;
                if (latest != null) {
                  _pushJsUpdate(ctrl, latest);
                }
                if (_loadedIsDark != null) {
                  _pushThemeUpdate(ctrl, _loadedIsDark!);
                }
              },
            ),
          )
          ..loadHtmlString(
            _buildGoogleMapsHtml(apiKey, payloadJson, isDark: isDark),
          );
        _controller = ctrl;
      } catch (_) {
        _controller = null;
        _loadedApiKey = null;
        _loadedIsDark = null;
      }
      return;
    }

    // Dynamically update map background & Google Maps dark/light style when theme flips!
    if (_loadedIsDark != isDark && _controller != null) {
      _loadedIsDark = isDark;
      unawaited(_controller!.setBackgroundColor(bgColor));
      if (_pageLoaded) {
        _pushThemeUpdate(_controller!, isDark);
      }
    }

    // Subsequent GPS pings / marker / polyline updates push data via JS only!
    if (_lastPayloadSignature == payloadJson) return;
    _lastPayloadSignature = payloadJson;
    if (_pageLoaded && _controller != null) {
      _pushJsUpdate(_controller!, payloadJson);
    }
  }

  void _pushThemeUpdate(WebViewController controller, bool isDark) {
    unawaited(
      controller
          .runJavaScript(
            'if (window.setDriverMapTheme) { window.setDriverMapTheme(${isDark ? 'true' : 'false'}); }',
          )
          .catchError((Object _) {}),
    );
  }

  void _pushJsUpdate(WebViewController controller, String payloadJson) {
    unawaited(
      controller
          .runJavaScript(
            'if (window.updateDriverMapData) { window.updateDriverMapData($payloadJson); }',
          )
          .catchError((Object _) {}),
    );
  }

  String _buildGoogleMapsHtml(
    String apiKey,
    String initialPayloadJson, {
    required bool isDark,
  }) {
    final encodedKey = Uri.encodeQueryComponent(apiKey);
    final initialBgHex = isDark ? '#14100D' : '#FFFFFF';
    final initialDarkFlag = isDark ? 'true' : 'false';

    return '''
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="initial-scale=1.0, user-scalable=no" />
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; background: $initialBgHex; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    window.__driverMap = null;
    window.__driverMarkers = [];
    window.__driverPolyline = null;
    window.__lastRouteKey = null;
    window.__pendingPayload = $initialPayloadJson;
    window.__isDark = $initialDarkFlag;

    const LIGHT_STYLES = [
      { elementType: "geometry", stylers: [{ color: "#f8f9fb" }] },
      { elementType: "labels.text.fill", stylers: [{ color: "#4b5563" }] },
      { elementType: "labels.text.stroke", stylers: [{ color: "#ffffff" }] },
      { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
      { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#e5e7eb" }] },
      { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
      { featureType: "water", elementType: "geometry", stylers: [{ color: "#dbeafe" }] },
      { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#dcfce7" }] }
    ];

    const DARK_STYLES = [
      { elementType: "geometry", stylers: [{ color: "#1c1714" }] },
      { elementType: "labels.text.fill", stylers: [{ color: "#bba99b" }] },
      { elementType: "labels.text.stroke", stylers: [{ color: "#14100d" }] },
      { featureType: "road", elementType: "geometry", stylers: [{ color: "#2c241e" }] },
      { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#3d3229" }] },
      { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#4a382c" }] },
      { featureType: "water", elementType: "geometry", stylers: [{ color: "#132238" }] },
      { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#162a1e" }] }
    ];

    window.setDriverMapTheme = function(dark) {
      window.__isDark = !!dark;
      const bg = window.__isDark ? "#14100D" : "#FFFFFF";
      document.documentElement.style.background = bg;
      document.body.style.background = bg;
      const el = document.getElementById("map");
      if (el) el.style.background = bg;
      if (window.__driverMap) {
        window.__driverMap.setOptions({
          styles: window.__isDark ? DARK_STYLES : LIGHT_STYLES
        });
      }
    };

    window.updateDriverMapData = function(payload) {
      window.__pendingPayload = payload;
      if (!window.__driverMap || typeof google === "undefined" || !google.maps) {
        return;
      }
      const map = window.__driverMap;
      const markers = Array.isArray(payload.markers) ? payload.markers : [];
      const path = Array.isArray(payload.path) ? payload.path : [];

      window.__driverMarkers.forEach(m => m.setMap(null));
      window.__driverMarkers = [];

      const bounds = new google.maps.LatLngBounds();
      markers.forEach(m => {
        const pos = { lat: m.lat, lng: m.lng };
        bounds.extend(pos);
        const color = m.kind === "driver" ? "#2563EB" : (m.kind === "store" ? (window.__isDark ? "#FAF6F1" : "#18181B") : (m.kind === "done" ? "#2F9E66" : "#C84B1F"));
        const marker = new google.maps.Marker({
          position: pos,
          map,
          title: m.label,
          zIndex: m.kind === "driver" ? 30 : 10,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: m.kind === "driver" ? 8 : 9,
            fillColor: color,
            fillOpacity: 1,
            strokeColor: window.__isDark ? "#14100D" : "#FFFFFF",
            strokeWeight: 2.5
          }
        });
        window.__driverMarkers.push(marker);
      });

      if (window.__driverPolyline) {
        window.__driverPolyline.setMap(null);
        window.__driverPolyline = null;
      }
      if (path.length > 1) {
        path.forEach(p => bounds.extend(p));
        window.__driverPolyline = new google.maps.Polyline({
          path: path,
          geodesic: true,
          strokeColor: "#C84B1F",
          strokeOpacity: 0.92,
          strokeWeight: 4,
          map
        });
      }

      const routeChanged = window.__lastRouteKey !== payload.routeKey;
      window.__lastRouteKey = payload.routeKey;
      if (routeChanged && (markers.length > 1 || path.length > 1)) {
        map.fitBounds(bounds, 48);
      } else if (routeChanged && markers.length === 1) {
        map.setCenter({ lat: markers[0].lat, lng: markers[0].lng });
      }
    };

    function initDriverMap() {
      const initial = window.__pendingPayload || { markers: [], path: [] };
      const markers = Array.isArray(initial.markers) ? initial.markers : [];
      const fallback = markers.length > 0 ? { lat: markers[0].lat, lng: markers[0].lng } : { lat: 12.9716, lng: 77.5946 };
      window.__driverMap = new google.maps.Map(document.getElementById("map"), {
        center: fallback,
        zoom: 14,
        disableDefaultUI: true,
        zoomControl: false,
        styles: window.__isDark ? DARK_STYLES : LIGHT_STYLES
      });
      window.updateDriverMapData(initial);
    }
  </script>
  <script async defer src="https://maps.googleapis.com/maps/api/js?key=$encodedKey&callback=initDriverMap"></script>
</body>
</html>
''';
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final effDist = widget.directions?.totalDistanceKm != null &&
            widget.directions!.totalDistanceKm > 0
        ? widget.directions!.totalDistanceKm
        : widget.distanceKm;
    final effEta = widget.directions?.totalDurationMinutes != null &&
            widget.directions!.totalDurationMinutes > 0
        ? widget.directions!.totalDurationMinutes
        : widget.etaMinutes;

    return ClipRRect(
      borderRadius: BorderRadius.circular(16),
      child: Container(
        height: widget.height,
        decoration: BoxDecoration(
          color: p.surfaceSoft,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: p.border),
        ),
        child: Stack(
          children: [
            if (_controller != null && _canUseWebView)
              Positioned.fill(
                child: WebViewWidget(controller: _controller!),
              )
            else
              Positioned.fill(
                child: Container(
                  key: const Key('driver_route_canvas_map'),
                  color: p.canvas,
                  alignment: Alignment.center,
                  padding: const EdgeInsets.symmetric(horizontal: 24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.map_outlined,
                        size: 28,
                        color: p.muted.withValues(alpha: 0.6),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        widget.mapsConfig?.hasValidKey == true
                            ? 'Map unavailable'
                            : 'Route map unavailable',
                        style: TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: p.ink,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        widget.mapsConfig?.hasValidKey == true
                            ? 'Unable to load Google Maps right now.'
                            : 'Google Maps API key is not configured by Super Admin.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontFamily: DriverType.fontFamily,
                          fontSize: 11.5,
                          color: p.muted,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            // Top-left Maps engine badge
            Positioned(
              top: 10,
              left: 10,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: p.surface.withValues(alpha: 0.94),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: p.border),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: widget.mapsConfig?.hasValidKey == true
                            ? DriverColors.mintBorder
                            : p.muted,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      widget.mapsConfig?.hasValidKey == true
                          ? 'Google Maps Live'
                          : 'Maps Not Configured',
                      style: TextStyle(
                        fontFamily: DriverType.fontFamily,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: p.ink,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            // Top-right Distance / ETA glass badge
            if (effDist != null || effEta != null)
              Positioned(
                top: 10,
                right: 10,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: p.isDark
                        ? p.surfaceSoft.withValues(alpha: 0.95)
                        : DriverColors.inkLight.withValues(alpha: 0.92),
                    borderRadius: BorderRadius.circular(999),
                    border: p.isDark ? Border.all(color: p.border) : null,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.route_rounded,
                        size: 13,
                        color: DriverColors.brandGlow,
                      ),
                      const SizedBox(width: 5),
                      Text(
                        '${DriverType.distance(effDist)} · ${DriverType.eta(effEta)}',
                        style: DriverType.tabular(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            // Bottom legend strip
            Positioned(
              bottom: 10,
              left: 10,
              right: 10,
              child: Row(
                children: [
                  _MapLegendChip(
                    color: p.ink,
                    label: widget.storeLabel,
                    surface: p.surface,
                    border: p.border,
                    textColor: p.ink,
                  ),
                  const SizedBox(width: 6),
                  _MapLegendChip(
                    color: DriverColors.brand,
                    label: widget.fleetStops.isNotEmpty
                        ? '${widget.fleetStops.length} Stops'
                        : widget.customerLabel,
                    surface: p.surface,
                    border: p.border,
                    textColor: p.ink,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MapLegendChip extends StatelessWidget {
  const _MapLegendChip({
    required this.color,
    required this.label,
    required this.surface,
    required this.border,
    required this.textColor,
  });

  final Color color;
  final String label;
  final Color surface;
  final Color border;
  final Color textColor;

  @override
  Widget build(BuildContext context) {
    return Flexible(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: surface.withValues(alpha: 0.92),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: border),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: textColor,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

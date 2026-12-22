import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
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

  @override
  void initState() {
    super.initState();
    _initOrUpdateWebView();
  }

  @override
  void didUpdateWidget(covariant DriverGoogleMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    _initOrUpdateWebView();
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

  void _initOrUpdateWebView() {
    if (!_canUseWebView) {
      _controller = null;
      _loadedApiKey = null;
      _lastPayloadSignature = null;
      _pageLoaded = false;
      return;
    }

    final apiKey = widget.mapsConfig!.apiKey!;
    final payload = _buildPayload();
    final payloadJson = jsonEncode(payload);

    // Initialize WebView & load Google Maps JS SDK ONCE per API key.
    if (_controller == null || _loadedApiKey != apiKey) {
      _loadedApiKey = apiKey;
      _lastPayloadSignature = payloadJson;
      _pageLoaded = false;

      try {
        final ctrl = _controller ?? WebViewController();
        ctrl
          ..setJavaScriptMode(JavaScriptMode.unrestricted)
          ..setBackgroundColor(DriverColors.canvasLight)
          ..setNavigationDelegate(
            NavigationDelegate(
              onPageFinished: (_) {
                _pageLoaded = true;
                final latest = _lastPayloadSignature;
                if (latest != null) {
                  _pushJsUpdate(ctrl, latest);
                }
              },
            ),
          )
          ..loadHtmlString(_buildWarmGoogleMapsHtml(apiKey, payloadJson));
        _controller = ctrl;
      } catch (_) {
        _controller = null;
        _loadedApiKey = null;
      }
      return;
    }

    // Subsequent GPS pings / marker / polyline updates push data via JS only!
    if (_lastPayloadSignature == payloadJson) return;
    _lastPayloadSignature = payloadJson;
    if (_pageLoaded && _controller != null) {
      _pushJsUpdate(_controller!, payloadJson);
    }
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

  String _buildWarmGoogleMapsHtml(String apiKey, String initialPayloadJson) {
    final encodedKey = Uri.encodeQueryComponent(apiKey);

    return '''
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="initial-scale=1.0, user-scalable=no" />
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; background: #FAF8F4; }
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

    const WARM_STYLES = [
      { elementType: "geometry", stylers: [{ color: "#faf6ef" }] },
      { elementType: "labels.text.fill", stylers: [{ color: "#5e4e43" }] },
      { elementType: "labels.text.stroke", stylers: [{ color: "#ffffff" }] },
      { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
      { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#eae3d8" }] },
      { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#fff8f1" }] },
      { featureType: "water", elementType: "geometry", stylers: [{ color: "#dcebf7" }] },
      { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#e5f3e9" }] }
    ];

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
        const color = m.kind === "driver" ? "#2563EB" : (m.kind === "store" ? "#1F1712" : (m.kind === "done" ? "#2F9E66" : "#C84B1F"));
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
            strokeColor: "#FFFFFF",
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
        styles: WARM_STYLES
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
                child: CustomPaint(
                  key: const Key('driver_route_canvas_map'),
                  painter: _WarmRouteCanvasPainter(
                    isDark: p.isDark,
                    driverLat: widget.driverLat,
                    driverLng: widget.driverLng,
                    storeLat: widget.storeLat,
                    storeLng: widget.storeLng,
                    customerLat: widget.customerLat,
                    customerLng: widget.customerLng,
                    polylinePoints: widget.directions?.points ?? const [],
                    fleetStops: widget.fleetStops,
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
                            : DriverColors.brand,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      widget.mapsConfig?.hasValidKey == true
                          ? 'Google Maps Live'
                          : 'Taza Route Map',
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
                    color: DriverColors.inkLight.withValues(alpha: 0.9),
                    borderRadius: BorderRadius.circular(999),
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
                    color: DriverColors.inkLight,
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

/// Crisp warm-Taza-styled vector route canvas when Maps key is unset or inside tests.
class _WarmRouteCanvasPainter extends CustomPainter {
  _WarmRouteCanvasPainter({
    required this.isDark,
    this.driverLat,
    this.driverLng,
    this.storeLat,
    this.storeLng,
    this.customerLat,
    this.customerLng,
    this.polylinePoints = const [],
    this.fleetStops = const [],
  });

  final bool isDark;
  final double? driverLat;
  final double? driverLng;
  final double? storeLat;
  final double? storeLng;
  final double? customerLat;
  final double? customerLng;
  final List<RoutePoint> polylinePoints;
  final List<FleetTripStop> fleetStops;

  @override
  void paint(Canvas canvas, Size size) {
    // 1. Warm map background
    final bgPaint = Paint()
      ..color = isDark ? const Color(0xFF211A15) : const Color(0xFFF6F1E7);
    canvas.drawRect(Offset.zero & size, bgPaint);

    // 2. Subtle warm urban street grid blocks
    final gridPaint = Paint()
      ..color = isDark ? const Color(0xFF2F261F) : const Color(0xFFE7DEC9)
      ..strokeWidth = 1.2;
    const step = 36.0;
    for (double x = 18; x < size.width; x += step) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), gridPaint);
    }
    for (double y = 18; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    // Subtle park / water decorative zones
    final parkPaint = Paint()
      ..color = isDark
          ? const Color(0xFF192B20).withValues(alpha: 0.65)
          : const Color(0xFFE5F3E9);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(size.width * 0.64, size.height * 0.14, 72, 46),
        const Radius.circular(12),
      ),
      parkPaint,
    );

    // 3. Collect all geographic points to compute normalized bounds
    final geo = <RoutePoint>[];
    if (storeLat != null && storeLng != null) {
      geo.add(RoutePoint(lat: storeLat!, lng: storeLng!));
    }
    if (customerLat != null && customerLng != null) {
      geo.add(RoutePoint(lat: customerLat!, lng: customerLng!));
    }
    if (driverLat != null && driverLng != null) {
      geo.add(RoutePoint(lat: driverLat!, lng: driverLng!));
    }
    for (final s in fleetStops) {
      if (s.lat != null && s.lng != null) {
        geo.add(RoutePoint(lat: s.lat!, lng: s.lng!));
      }
    }
    geo.addAll(polylinePoints);

    Offset project(double lat, double lng) {
      if (geo.length < 2) {
        return Offset(size.width * 0.5, size.height * 0.52);
      }
      var minLat = geo.first.lat;
      var maxLat = geo.first.lat;
      var minLng = geo.first.lng;
      var maxLng = geo.first.lng;
      for (final p in geo) {
        minLat = math.min(minLat, p.lat);
        maxLat = math.max(maxLat, p.lat);
        minLng = math.min(minLng, p.lng);
        maxLng = math.max(maxLng, p.lng);
      }
      final latSpan = math.max(0.004, maxLat - minLat);
      final lngSpan = math.max(0.004, maxLng - minLng);
      const padX = 48.0;
      const padTop = 52.0;
      const padBottom = 46.0;
      final usableW = math.max(20.0, size.width - padX * 2);
      final usableH = math.max(20.0, size.height - padTop - padBottom);
      final nx = (lng - minLng) / lngSpan;
      final ny = 1.0 - ((lat - minLat) / latSpan);
      return Offset(padX + nx * usableW, padTop + ny * usableH);
    }

    // 4. Route path (real polyline or smooth curve between store -> customer / stops)
    final routeOffsets = <Offset>[];
    if (polylinePoints.length >= 2) {
      for (final p in polylinePoints) {
        routeOffsets.add(project(p.lat, p.lng));
      }
    } else if (fleetStops.isNotEmpty) {
      for (final s in fleetStops) {
        if (s.lat != null && s.lng != null) {
          routeOffsets.add(project(s.lat!, s.lng!));
        }
      }
    } else if (storeLat != null &&
        storeLng != null &&
        customerLat != null &&
        customerLng != null) {
      final a = project(storeLat!, storeLng!);
      final b = project(customerLat!, customerLng!);
      final mid = Offset((a.dx + b.dx) / 2, (a.dy + b.dy) / 2 - 22);
      routeOffsets.addAll([a, mid, b]);
    } else {
      // Decorative schematic route when coordinates aren't set yet
      routeOffsets.addAll([
        Offset(size.width * 0.22, size.height * 0.68),
        Offset(size.width * 0.48, size.height * 0.44),
        Offset(size.width * 0.78, size.height * 0.34),
      ]);
    }

    if (routeOffsets.length >= 2) {
      final path = Path()..moveTo(routeOffsets.first.dx, routeOffsets.first.dy);
      for (var i = 1; i < routeOffsets.length; i++) {
        path.lineTo(routeOffsets[i].dx, routeOffsets[i].dy);
      }
      // Soft burnt-orange halo
      canvas.drawPath(
        path,
        Paint()
          ..color = DriverColors.brand.withValues(alpha: 0.22)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 9
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
      canvas.drawPath(
        path,
        Paint()
          ..color = DriverColors.brand
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3.5
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    }

    // 5. Markers
    void drawPin(Offset pt, Color fill, {double radius = 7.5, bool pulse = false}) {
      if (pulse) {
        canvas.drawCircle(
          pt,
          radius * 2.2,
          Paint()..color = fill.withValues(alpha: 0.18),
        );
      }
      canvas.drawCircle(pt, radius + 2.5, Paint()..color = Colors.white);
      canvas.drawCircle(pt, radius, Paint()..color = fill);
    }

    if (storeLat != null && storeLng != null) {
      drawPin(project(storeLat!, storeLng!), DriverColors.inkLight);
    } else if (fleetStops.isEmpty) {
      drawPin(routeOffsets.first, DriverColors.inkLight);
    }

    if (customerLat != null && customerLng != null) {
      drawPin(project(customerLat!, customerLng!), DriverColors.brand);
    } else if (fleetStops.isEmpty) {
      drawPin(routeOffsets.last, DriverColors.brand);
    }

    for (final stop in fleetStops) {
      if (stop.lat != null && stop.lng != null) {
        drawPin(
          project(stop.lat!, stop.lng!),
          stop.isDone ? DriverColors.mintBorder : DriverColors.brand,
          radius: 7,
        );
      }
    }

    if (driverLat != null && driverLng != null) {
      drawPin(
        project(driverLat!, driverLng!),
        DriverColors.info,
        radius: 6.5,
        pulse: true,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _WarmRouteCanvasPainter old) {
    return old.isDark != isDark ||
        old.driverLat != driverLat ||
        old.driverLng != driverLng ||
        old.storeLat != storeLat ||
        old.customerLat != customerLat ||
        old.polylinePoints.length != polylinePoints.length ||
        old.fleetStops.length != fleetStops.length;
  }
}

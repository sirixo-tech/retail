import 'dart:js_interop';
import 'dart:js_interop_unsafe';

@JS('eval')
external JSAny? _jsEval(JSString code);

bool _installed = false;

void _ensureWebAudioHelper() {
  if (_installed) return;
  _installed = true;
  try {
    _jsEval('''
      (function() {
        if (window.__selfxPlayTone) return;
        let ctx = null;
        function getCtx() {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          if (!ctx) ctx = new AC();
          if (ctx.state === 'suspended') ctx.resume();
          return ctx;
        }
        function tone(ac, freq, startOffset, dur, vol, wave) {
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = wave || 'sine';
          osc.frequency.setValueAtTime(freq, ac.currentTime + startOffset);
          gain.gain.setValueAtTime(0.0001, ac.currentTime + startOffset);
          gain.gain.exponentialRampToValueAtTime(Math.max(0.01, vol * 0.28), ac.currentTime + startOffset + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + startOffset + dur);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(ac.currentTime + startOffset);
          osc.stop(ac.currentTime + startOffset + dur + 0.02);
        }
        window.__selfxPlayBeep = function(freq, durMs, volume) {
          const ac = getCtx();
          if (!ac) return;
          const v = Math.min(1, Math.max(0.05, Number(volume) || 0.7));
          tone(ac, Number(freq) || 1000, 0, Math.max(0.02, (Number(durMs) || 65) / 1000), v, 'sine');
        };
        window.__selfxPlayTone = function(effect, volume) {
          const ac = getCtx();
          if (!ac) return;
          const v = Math.min(1, Math.max(0.05, Number(volume) || 0.7));
          if (effect === 'scanBeep') {
            tone(ac, 1760, 0, 0.075, v, 'sine');
            tone(ac, 2093, 0.075, 0.075, v * 0.85, 'sine');
          } else if (effect === 'cartAdd') {
            tone(ac, 784, 0, 0.06, v * 0.8, 'triangle');
            tone(ac, 1046, 0.045, 0.075, v * 0.85, 'sine');
          } else if (effect === 'paymentSuccess') {
            tone(ac, 523.25, 0, 0.11, v, 'sine');
            tone(ac, 659.25, 0.09, 0.12, v, 'sine');
            tone(ac, 783.99, 0.18, 0.14, v, 'sine');
            tone(ac, 1046.5, 0.28, 0.24, v, 'sine');
          } else if (effect === 'newOrderChime') {
            tone(ac, 880, 0, 0.14, v, 'sine');
            tone(ac, 1174.66, 0.14, 0.22, v, 'sine');
            tone(ac, 880, 0.38, 0.14, v, 'sine');
            tone(ac, 1318.5, 0.52, 0.26, v, 'sine');
          } else if (effect === 'errorBuzz') {
            tone(ac, 240, 0, 0.12, v, 'sawtooth');
            tone(ac, 185, 0.12, 0.18, v, 'sawtooth');
          } else {
            tone(ac, 960, 0, 0.06, v, 'sine');
          }
        };
      })();
    '''.toJS);
  } catch (_) {}
}

Future<void> playNativeBeep({
  required int freqHz,
  required int durationMs,
  double volume = 0.75,
  String? effectName,
}) async {
  try {
    _ensureWebAudioHelper();
    globalContext.callMethod('__selfxPlayBeep'.toJS, freqHz.toJS, durationMs.toJS, volume.toJS);
  } catch (_) {}
}

Future<void> playNativeTone(
  String effectName,
  double volume, {
  int? freqHz,
  int? durationMs,
}) async {
  try {
    _ensureWebAudioHelper();
    globalContext.callMethod('__selfxPlayTone'.toJS, effectName.toJS, volume.toJS);
  } catch (_) {}
}

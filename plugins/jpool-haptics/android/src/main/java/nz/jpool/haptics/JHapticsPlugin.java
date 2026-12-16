package nz.jpool.haptics;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Sharp haptics for J Pool. The web's navigator.vibrate only runs the motor for a time at
 * one fixed strength, which feels like a buzz. This plays the phone's own click and tick
 * effects at a strength from 0 to 1, so the strike can be one hard, short knock and the
 * cue's travel a light tick.
 *
 * play({ steps: [{ p: "click" | "tick" | "lowtick" | "thud", s: 0..1, d: delay ms }] })
 *
 * It also passes the phone's Back gesture to the game as a "back" event, so Back steps out
 * one level (shot view to aiming, game to the start menu) instead of closing the app. The
 * game calls leave() when Back should close it.
 */
@CapacitorPlugin(name = "JHaptics")
public class JHapticsPlugin extends Plugin {

    private Vibrator vib;

    @Override
    public void load() {
        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        if (hasListeners("back")) {
                            notifyListeners("back", new JSObject(), true);
                        } else {
                            setEnabled(false);
                            getActivity().getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                }
            );
        Context c = getContext();
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager vm = (VibratorManager) c.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vib = vm != null ? vm.getDefaultVibrator() : null;
        } else {
            vib = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
        }
    }

    @PluginMethod
    public void leave(PluginCall call) {
        call.resolve();
        getActivity().runOnUiThread(() -> getActivity().finish());
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("vibrator", vib != null && vib.hasVibrator());
        r.put("amplitude", vib != null && vib.hasAmplitudeControl());
        r.put("primitives", Build.VERSION.SDK_INT >= 30 && vib != null && vib.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK, VibrationEffect.Composition.PRIMITIVE_TICK));
        call.resolve(r);
    }

    @PluginMethod
    public void play(PluginCall call) {
        if (vib == null || !vib.hasVibrator()) {
            call.resolve();
            return;
        }
        JSArray arr = call.getArray("steps");
        List<String> kinds = new ArrayList<>();
        List<Float> scales = new ArrayList<>();
        List<Integer> delays = new ArrayList<>();
        try {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                kinds.add(o.optString("p", "click"));
                scales.add((float) Math.max(0, Math.min(1, o.optDouble("s", 1))));
                delays.add(Math.max(0, o.optInt("d", 0)));
            }
        } catch (Exception e) {
            call.reject("bad steps");
            return;
        }
        if (kinds.isEmpty()) {
            call.resolve();
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= 30 && vib.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK, VibrationEffect.Composition.PRIMITIVE_TICK)) {
                VibrationEffect.Composition comp = VibrationEffect.startComposition();
                for (int i = 0; i < kinds.size(); i++) {
                    comp.addPrimitive(primitive(kinds.get(i)), scales.get(i), delays.get(i));
                }
                vib.vibrate(comp.compose());
            } else if (kinds.size() == 1 && delays.get(0) == 0 && Build.VERSION.SDK_INT >= 29) {
                // the phone's own preset clicks, at their own strength
                String k = kinds.get(0);
                int id = k.equals("tick") || k.equals("lowtick")
                    ? VibrationEffect.EFFECT_TICK
                    : scales.get(0) > 0.75f ? VibrationEffect.EFFECT_HEAVY_CLICK : VibrationEffect.EFFECT_CLICK;
                vib.vibrate(VibrationEffect.createPredefined(id));
            } else {
                // older phones: short full-strength pulses, as short as the motor allows
                boolean amp = vib.hasAmplitudeControl();
                long[] t = new long[kinds.size() * 2];
                int[] a = new int[kinds.size() * 2];
                for (int i = 0; i < kinds.size(); i++) {
                    String k = kinds.get(i);
                    t[i * 2] = delays.get(i);
                    a[i * 2] = 0;
                    t[i * 2 + 1] = k.equals("thud") ? 30 : k.contains("tick") ? 10 : 16;
                    a[i * 2 + 1] = amp ? Math.max(1, Math.round(255 * scales.get(i))) : VibrationEffect.DEFAULT_AMPLITUDE;
                }
                vib.vibrate(VibrationEffect.createWaveform(t, a, -1));
            }
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        call.resolve();
    }

    private int primitive(String k) {
        if (Build.VERSION.SDK_INT >= 31 && vib.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_THUD, VibrationEffect.Composition.PRIMITIVE_LOW_TICK)) {
            if (k.equals("thud")) return VibrationEffect.Composition.PRIMITIVE_THUD;
            if (k.equals("lowtick")) return VibrationEffect.Composition.PRIMITIVE_LOW_TICK;
        }
        if (k.equals("tick") || k.equals("lowtick")) return VibrationEffect.Composition.PRIMITIVE_TICK;
        return VibrationEffect.Composition.PRIMITIVE_CLICK;
    }
}

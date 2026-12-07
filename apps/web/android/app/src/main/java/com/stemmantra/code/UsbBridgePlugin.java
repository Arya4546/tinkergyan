package com.stemmantra.code;

import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbConfiguration;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.text.TextUtils;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * UsbBridge: Android's USB host API, shaped like the browser's WebUSB.
 *
 * The app's WebView has neither Web Serial nor WebUSB, so on its own it can't
 * reach a board. src/lib/native-usb.ts wraps these methods in a WebUSB-style
 * device object, and the editor's existing drivers (CDC for Arduino Uno/Mega,
 * CH340, CP210x) and uploaders run on top unchanged, exactly as they do in
 * Android Chrome. The phone must support USB OTG; the board is plugged in with
 * an OTG adapter or a USB-C cable.
 *
 * Devices are addressed by Android's device name (e.g. /dev/bus/usb/001/002).
 * Transfers run on a thread pool so a read waiting for data never blocks a
 * write; data crosses the bridge as base64.
 */
@CapacitorPlugin(name = "UsbBridge")
public class UsbBridgePlugin extends Plugin {

    private static final String ACTION_PERMISSION = "com.stemmantra.code.USB_PERMISSION";
    private static final int READ_POLL_MS = 200;
    private static final int WRITE_TIMEOUT_MS = 5000;
    private static final int CONTROL_TIMEOUT_MS = 2000;

    /** One opened board. */
    private static final class Open {
        final UsbDevice device;
        final UsbDeviceConnection connection;
        final List<UsbInterface> claimed = new ArrayList<>();
        volatile boolean closed = false;

        Open(UsbDevice device, UsbDeviceConnection connection) {
            this.device = device;
            this.connection = connection;
        }
    }

    private final Map<String, Open> open = new HashMap<>();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private UsbManager usb;
    private PluginCall pendingPermission;
    private UsbDevice pendingDevice;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (ACTION_PERMISSION.equals(action)) {
                PluginCall call = pendingPermission;
                UsbDevice device = pendingDevice;
                pendingPermission = null;
                pendingDevice = null;
                if (call == null || device == null) return;
                if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                    call.resolve(describe(device));
                } else {
                    call.reject("Permission to use the board was not given.", "NotFoundError");
                }
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                UsbDevice device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice.class);
                if (device == null) return;
                String id = device.getDeviceName();
                if (pendingDevice != null && id.equals(pendingDevice.getDeviceName()) && pendingPermission != null) {
                    PluginCall call = pendingPermission;
                    pendingPermission = null;
                    pendingDevice = null;
                    call.reject("The board was unplugged.", "NetworkError");
                }
                closeQuietly(id);
                JSObject event = new JSObject();
                event.put("id", id);
                notifyListeners("disconnect", event);
            }
        }
    };

    @Override
    public void load() {
        usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_PERMISSION);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        // System broadcasts (USB_DEVICE_DETACHED) and system-delivered PendingIntents
        // require RECEIVER_EXPORTED when targeting Android 13+ (API 33+).
        ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        try {
            getContext().unregisterReceiver(receiver);
        } catch (IllegalArgumentException ignored) {
            // never registered
        }
        for (String id : new ArrayList<>(open.keySet())) closeQuietly(id);
        pool.shutdownNow();
    }

    // ── Picking a board ──────────────────────────────────────────────────────

    @PluginMethod
    public void requestDevice(PluginCall call) {
        if (usb == null) {
            call.reject("This phone does not support USB Host mode.", "NoDevice");
            return;
        }
        List<Integer> vendorIds = new ArrayList<>();
        JSArray ids = call.getArray("vendorIds", new JSArray());
        for (int i = 0; i < ids.length(); i++) {
            try {
                vendorIds.add(ids.getInt(i));
            } catch (JSONException ignored) {
                // skip
            }
        }
        Map<String, UsbDevice> allDevices = usb.getDeviceList();
        if (allDevices.isEmpty()) {
            boolean hasUsbHost = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST);
            if (!hasUsbHost) {
                call.reject(
                    "This phone does not support USB OTG (USB Host). Use another Android phone or a computer.",
                    "NoDevice"
                );
                return;
            }
            call.reject(
                "No USB board detected. On Oppo, Realme, OnePlus or Vivo phones, turn ON 'OTG connection' in Phone Settings first, and use a USB OTG adapter with a data cable (not charge-only or direct C-to-C).",
                "NoDevice"
            );
            return;
        }
        List<UsbDevice> found = new ArrayList<>();
        for (UsbDevice d : allDevices.values()) {
            if (vendorIds.isEmpty() || vendorIds.contains(d.getVendorId()) || hasCdcCommInterface(d)) {
                found.add(d);
            }
        }
        if (found.isEmpty()) {
            List<String> seen = new ArrayList<>();
            for (UsbDevice d : allDevices.values()) seen.add(label(d));
            call.reject(
                "USB device found (" + TextUtils.join(", ", seen) + "), but it is not a supported Arduino or ESP USB-serial chip.",
                "NoDevice"
            );
            return;
        }
        if (found.size() == 1) {
            askPermission(call, found.get(0));
            return;
        }
        String[] labels = new String[found.size()];
        for (int i = 0; i < found.size(); i++) labels[i] = label(found.get(i));
        getActivity().runOnUiThread(() ->
            new AlertDialog.Builder(getActivity())
                .setTitle("Choose your board")
                .setItems(labels, (dialog, which) -> askPermission(call, found.get(which)))
                .setOnCancelListener((dialog) -> call.reject("No board selected.", "NotFoundError"))
                .show()
        );
    }

    private void askPermission(PluginCall call, UsbDevice device) {
        if (usb.hasPermission(device)) {
            call.resolve(describe(device));
            return;
        }
        if (pendingPermission != null) pendingPermission.reject("No board selected.", "NotFoundError");
        pendingPermission = call;
        pendingDevice = device;
        Intent intent = new Intent(ACTION_PERMISSION).setPackage(getContext().getPackageName());
        // The system adds EXTRA_PERMISSION_GRANTED, so the PendingIntent must be mutable.
        // Android 14+ (API 34+) also requires FLAG_ALLOW_UNSAFE_IMPLICIT_INTENT for implicit mutable intents.
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            flags |= PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_ALLOW_UNSAFE_IMPLICIT_INTENT;
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        usb.requestPermission(device, PendingIntent.getBroadcast(getContext(), 0, intent, flags));
    }

    private static boolean hasCdcCommInterface(UsbDevice d) {
        for (int c = 0; c < d.getConfigurationCount(); c++) {
            UsbConfiguration cfg = d.getConfiguration(c);
            for (int i = 0; i < cfg.getInterfaceCount(); i++) {
                if (cfg.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_COMM) {
                    return true;
                }
            }
        }
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            if (d.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_COMM) {
                return true;
            }
        }
        return false;
    }

    private static String label(UsbDevice d) {
        String name = d.getProductName();
        String ids = String.format("%04x:%04x", d.getVendorId(), d.getProductId());
        return name != null && !name.trim().isEmpty() ? name.trim() + " (" + ids + ")" : "USB device " + ids;
    }

    /** The device's descriptors in WebUSB's shape (USBDevice.configurations). */
    private static JSObject describe(UsbDevice d) {
        JSObject out = new JSObject();
        out.put("id", d.getDeviceName());
        out.put("vendorId", d.getVendorId());
        out.put("productId", d.getProductId());
        out.put("productName", d.getProductName());
        JSONArray configs = new JSONArray();
        for (int c = 0; c < d.getConfigurationCount(); c++) {
            UsbConfiguration cfg = d.getConfiguration(c);
            Map<Integer, JSONArray> alternatesByIface = new java.util.LinkedHashMap<>();
            for (int i = 0; i < cfg.getInterfaceCount(); i++) {
                UsbInterface iface = cfg.getInterface(i);
                JSONArray endpoints = new JSONArray();
                for (int e = 0; e < iface.getEndpointCount(); e++) {
                    UsbEndpoint ep = iface.getEndpoint(e);
                    JSObject epo = new JSObject();
                    epo.put("endpointNumber", ep.getEndpointNumber());
                    epo.put("direction", ep.getDirection() == UsbConstants.USB_DIR_IN ? "in" : "out");
                    epo.put("type", endpointType(ep.getType()));
                    epo.put("packetSize", ep.getMaxPacketSize());
                    endpoints.put(epo);
                }
                JSObject alt = new JSObject();
                alt.put("alternateSetting", iface.getAlternateSetting());
                alt.put("interfaceClass", iface.getInterfaceClass());
                alt.put("interfaceSubclass", iface.getInterfaceSubclass());
                alt.put("interfaceProtocol", iface.getInterfaceProtocol());
                alt.put("endpoints", endpoints);
                JSONArray alts = alternatesByIface.get(iface.getId());
                if (alts == null) {
                    alts = new JSONArray();
                    alternatesByIface.put(iface.getId(), alts);
                }
                alts.put(alt);
            }
            JSONArray interfaces = new JSONArray();
            for (Map.Entry<Integer, JSONArray> entry : alternatesByIface.entrySet()) {
                JSObject io = new JSObject();
                io.put("interfaceNumber", entry.getKey());
                io.put("alternates", entry.getValue());
                interfaces.put(io);
            }
            JSObject co = new JSObject();
            co.put("configurationValue", cfg.getId());
            co.put("interfaces", interfaces);
            configs.put(co);
        }
        out.put("configurations", configs);
        return out;
    }

    private static String endpointType(int t) {
        if (t == UsbConstants.USB_ENDPOINT_XFER_INT) return "interrupt";
        if (t == UsbConstants.USB_ENDPOINT_XFER_ISOC) return "isochronous";
        return "bulk";
    }

    // ── Opening and closing ──────────────────────────────────────────────────

    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("id");
        UsbDevice device = id == null ? null : usb.getDeviceList().get(id);
        if (device == null) {
            call.reject("The board was unplugged.", "NetworkError");
            return;
        }
        synchronized (open) {
            if (open.containsKey(id)) {
                call.resolve();
                return;
            }
        }
        UsbDeviceConnection connection = usb.openDevice(device);
        if (connection == null) {
            call.reject("Couldn't open the board. Unplug it, plug it back in and try again.", "SecurityError");
            return;
        }
        synchronized (open) {
            open.put(id, new Open(device, connection));
        }
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        closeQuietly(call.getString("id"));
        call.resolve();
    }

    private void closeQuietly(String id) {
        Open o;
        synchronized (open) {
            o = id == null ? null : open.remove(id);
        }
        if (o == null) return;
        o.closed = true;
        for (UsbInterface iface : o.claimed) {
            try {
                o.connection.releaseInterface(iface);
            } catch (RuntimeException ignored) {
                // already gone
            }
        }
        o.connection.close();
    }

    @PluginMethod
    public void selectConfiguration(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        int value = call.getInt("configurationValue", 1);
        for (int c = 0; c < o.device.getConfigurationCount(); c++) {
            UsbConfiguration cfg = o.device.getConfiguration(c);
            if (cfg.getId() == value) {
                o.connection.setConfiguration(cfg);
                call.resolve();
                return;
            }
        }
        call.reject("The board has no configuration " + value + ".", "NotFoundError");
    }

    @PluginMethod
    public void claimInterface(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        UsbInterface iface = findInterface(o.device, call.getInt("interfaceNumber", -1));
        if (iface == null || !o.connection.claimInterface(iface, true)) {
            call.reject("Couldn't claim the board's USB interface.", "NetworkError");
            return;
        }
        if (!o.claimed.contains(iface)) o.claimed.add(iface);
        call.resolve();
    }

    @PluginMethod
    public void releaseInterface(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        UsbInterface iface = findInterface(o.device, call.getInt("interfaceNumber", -1));
        if (iface != null) {
            o.connection.releaseInterface(iface);
            o.claimed.remove(iface);
        }
        call.resolve();
    }

    private static UsbInterface findInterface(UsbDevice device, int number) {
        UsbInterface fallback = null;
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface iface = device.getInterface(i);
            if (iface.getId() == number) {
                if (iface.getAlternateSetting() == 0) return iface;
                if (fallback == null) fallback = iface;
            }
        }
        return fallback;
    }

    // ── Transfers ────────────────────────────────────────────────────────────

    @PluginMethod
    public void controlTransferOut(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        byte[] data = decode(call.getString("data"));
        int requestType = requestType(call, false);
        pool.execute(() -> {
            int n = o.connection.controlTransfer(
                requestType,
                call.getInt("request", 0),
                call.getInt("value", 0),
                call.getInt("index", 0),
                data,
                data.length,
                CONTROL_TIMEOUT_MS
            );
            JSObject r = new JSObject();
            r.put("status", n < 0 ? "stall" : "ok");
            r.put("bytesWritten", Math.max(n, 0));
            call.resolve(r);
        });
    }

    @PluginMethod
    public void controlTransferIn(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        int length = call.getInt("length", 0);
        int requestType = requestType(call, true);
        pool.execute(() -> {
            byte[] buf = new byte[length];
            int n = o.connection.controlTransfer(
                requestType,
                call.getInt("request", 0),
                call.getInt("value", 0),
                call.getInt("index", 0),
                buf,
                length,
                CONTROL_TIMEOUT_MS
            );
            JSObject r = new JSObject();
            r.put("status", n < 0 ? "stall" : "ok");
            r.put("data", n > 0 ? Base64.encodeToString(buf, 0, n, Base64.NO_WRAP) : "");
            call.resolve(r);
        });
    }

    /** Waits for data like WebUSB's transferIn: resolves only when bytes arrive or the board closes. */
    @PluginMethod
    public void transferIn(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        UsbEndpoint ep = findEndpoint(o, call.getInt("endpointNumber", -1), UsbConstants.USB_DIR_IN);
        if (ep == null) {
            call.reject("The board has no such USB endpoint.", "NotFoundError");
            return;
        }
        int length = Math.max(1, call.getInt("length", ep.getMaxPacketSize()));
        pool.execute(() -> {
            byte[] buf = new byte[length];
            while (!o.closed) {
                int n = o.connection.bulkTransfer(ep, buf, length, READ_POLL_MS);
                if (n > 0) {
                    JSObject r = new JSObject();
                    r.put("status", "ok");
                    r.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                    call.resolve(r);
                    return;
                }
                // n is 0 or -1 on a timeout with no data: keep waiting.
            }
            call.reject("The board was disconnected.", "NetworkError");
        });
    }

    @PluginMethod
    public void transferOut(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        UsbEndpoint ep = findEndpoint(o, call.getInt("endpointNumber", -1), UsbConstants.USB_DIR_OUT);
        if (ep == null) {
            call.reject("The board has no such USB endpoint.", "NotFoundError");
            return;
        }
        byte[] data = decode(call.getString("data"));
        pool.execute(() -> {
            int sent = 0;
            while (sent < data.length) {
                if (o.closed) {
                    call.reject("The board was disconnected.", "NetworkError");
                    return;
                }
                int n = o.connection.bulkTransfer(ep, data, sent, data.length - sent, WRITE_TIMEOUT_MS);
                if (n < 0) {
                    call.reject("Couldn't send data to the board.", "NetworkError");
                    return;
                }
                sent += n;
            }
            JSObject r = new JSObject();
            r.put("status", "ok");
            r.put("bytesWritten", sent);
            call.resolve(r);
        });
    }

    /** CLEAR_FEATURE(ENDPOINT_HALT): Android has no direct call for it. */
    @PluginMethod
    public void clearHalt(PluginCall call) {
        Open o = get(call);
        if (o == null) return;
        boolean in = "in".equals(call.getString("direction"));
        int address = call.getInt("endpointNumber", 0) | (in ? UsbConstants.USB_DIR_IN : 0);
        pool.execute(() -> {
            o.connection.controlTransfer(0x02, 0x01, 0, address, null, 0, CONTROL_TIMEOUT_MS);
            call.resolve();
        });
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private Open get(PluginCall call) {
        Open o;
        synchronized (open) {
            o = open.get(call.getString("id"));
        }
        if (o == null || o.closed) {
            call.reject("The board is not open.", "InvalidStateError");
            return null;
        }
        return o;
    }

    private static UsbEndpoint findEndpoint(Open o, int number, int direction) {
        for (UsbInterface iface : o.claimed) {
            for (int e = 0; e < iface.getEndpointCount(); e++) {
                UsbEndpoint ep = iface.getEndpoint(e);
                if (ep.getEndpointNumber() == number && ep.getDirection() == direction) return ep;
            }
        }
        return null;
    }

    /** bmRequestType from WebUSB's requestType + recipient strings. */
    private static int requestType(PluginCall call, boolean in) {
        String type = call.getString("requestType", "standard");
        String recipient = call.getString("recipient", "device");
        int t = "class".equals(type) ? 0x20 : "vendor".equals(type) ? 0x40 : 0x00;
        int r = "interface".equals(recipient) ? 0x01 : "endpoint".equals(recipient) ? 0x02 : "other".equals(recipient) ? 0x03 : 0x00;
        return (in ? 0x80 : 0x00) | t | r;
    }

    private static byte[] decode(String b64) {
        return b64 == null || b64.isEmpty() ? new byte[0] : Base64.decode(b64, Base64.DEFAULT);
    }
}

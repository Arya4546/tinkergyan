/**
 * native-usb.ts — WebUSB for the Android app.
 *
 * The app's WebView has no Web Serial and no WebUSB, so on its own it can't
 * reach a board. The app ships a small native plugin (android/.../
 * UsbBridgePlugin.java) over Android's USB host API; this file wraps it in the
 * same shape as `navigator.usb` and `USBDevice`. usb-serial.ts then uses it
 * exactly like the WebUSB path on Android Chrome, so the CDC (Uno, Mega …),
 * CH340 and CP210x drivers, the STK500/esptool uploaders and the Serial
 * Monitor all work unchanged.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { UsbDevice } from './usb-serial';

type Configuration = UsbDevice['configurations'][number];

interface Described {
  id: string;
  vendorId: number;
  productId: number;
  productName?: string;
  configurations: Configuration[];
}

interface UsbBridgePlugin {
  requestDevice(o: { vendorIds: number[] }): Promise<Described>;
  open(o: { id: string }): Promise<void>;
  close(o: { id: string }): Promise<void>;
  selectConfiguration(o: { id: string; configurationValue: number }): Promise<void>;
  claimInterface(o: { id: string; interfaceNumber: number }): Promise<void>;
  releaseInterface(o: { id: string; interfaceNumber: number }): Promise<void>;
  controlTransferOut(o: ControlSetup & { id: string; data: string }): Promise<{ status: string }>;
  controlTransferIn(
    o: ControlSetup & { id: string; length: number },
  ): Promise<{ status: string; data: string }>;
  transferIn(o: {
    id: string;
    endpointNumber: number;
    length: number;
  }): Promise<{ status: string; data: string }>;
  transferOut(o: { id: string; endpointNumber: number; data: string }): Promise<{ status: string }>;
  clearHalt(o: { id: string; direction: 'in' | 'out'; endpointNumber: number }): Promise<void>;
  addListener(event: 'disconnect', cb: (e: { id: string }) => void): Promise<PluginListenerHandle>;
}

interface ControlSetup {
  requestType: 'vendor' | 'class' | 'standard';
  recipient: 'device' | 'interface' | 'endpoint';
  request: number;
  value: number;
  index: number;
}

const UsbBridge = registerPlugin<UsbBridgePlugin>('UsbBridge');

function toBase64(data: BufferSource | undefined): string {
  if (!data) return '';
  const bytes =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromBase64(b64: string): DataView {
  const s = atob(b64 || '');
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new DataView(bytes.buffer);
}

/** Plugin errors carry a `code`; WebUSB callers look at `name` (e.g. NotFoundError = cancelled). */
function asDomError(err: unknown): Error {
  const code = (err as { code?: string }).code;
  const message = err instanceof Error ? err.message : String(err);
  if (code === 'NotFoundError' || code === 'InvalidStateError' || code === 'NetworkError') {
    return new DOMException(message, code);
  }
  return err instanceof Error ? err : new Error(message);
}

const call = async <T>(p: Promise<T>): Promise<T> => {
  try {
    return await p;
  } catch (err) {
    throw asDomError(err);
  }
};

class NativeUsbDevice implements UsbDevice {
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string | undefined;
  readonly configurations: Configuration[];
  opened = false;
  private selected: number | null = null;

  constructor(
    readonly id: string,
    d: Described,
  ) {
    this.vendorId = d.vendorId;
    this.productId = d.productId;
    this.productName = d.productName;
    this.configurations = d.configurations;
  }

  get configuration(): Configuration | null {
    if (!this.opened) return null;
    // Android puts a newly opened device in its first configuration.
    return (
      this.configurations.find((c) => c.configurationValue === this.selected) ??
      this.configurations[0] ??
      null
    );
  }

  async open() {
    await call(UsbBridge.open({ id: this.id }));
    this.opened = true;
  }
  async close() {
    this.opened = false;
    await call(UsbBridge.close({ id: this.id }));
  }
  async selectConfiguration(configurationValue: number) {
    await call(UsbBridge.selectConfiguration({ id: this.id, configurationValue }));
    this.selected = configurationValue;
  }
  async claimInterface(interfaceNumber: number) {
    await call(UsbBridge.claimInterface({ id: this.id, interfaceNumber }));
  }
  async releaseInterface(interfaceNumber: number) {
    await call(UsbBridge.releaseInterface({ id: this.id, interfaceNumber }));
  }
  async clearHalt(direction: 'in' | 'out', endpointNumber: number) {
    await call(UsbBridge.clearHalt({ id: this.id, direction, endpointNumber }));
  }
  async transferIn(endpointNumber: number, length: number) {
    const r = await call(UsbBridge.transferIn({ id: this.id, endpointNumber, length }));
    return { status: r.status as 'ok' | 'stall' | 'babble', data: fromBase64(r.data) };
  }
  async transferOut(endpointNumber: number, data: BufferSource) {
    return call(UsbBridge.transferOut({ id: this.id, endpointNumber, data: toBase64(data) }));
  }
  async controlTransferOut(setup: ControlSetup, data?: BufferSource) {
    return call(UsbBridge.controlTransferOut({ ...setup, id: this.id, data: toBase64(data) }));
  }
  async controlTransferIn(setup: ControlSetup, length: number) {
    const r = await call(UsbBridge.controlTransferIn({ ...setup, id: this.id, length }));
    return { status: r.status, data: fromBase64(r.data) };
  }
  async forget() {
    await this.close();
  }
}

type DisconnectCb = (e: { device: UsbDevice }) => void;

class NativeUsb {
  private devices = new Map<string, NativeUsbDevice>();
  private listeners = new Set<DisconnectCb>();

  constructor() {
    void UsbBridge.addListener('disconnect', ({ id }) => {
      const device = this.devices.get(id);
      if (!device) return;
      device.opened = false;
      this.devices.delete(id);
      this.listeners.forEach((cb) => cb({ device }));
    });
  }

  async requestDevice(options: {
    filters: Array<{ vendorId?: number; classCode?: number }>;
  }): Promise<UsbDevice> {
    const vendorIds = options.filters.flatMap((f) =>
      f.vendorId === undefined ? [] : [f.vendorId],
    );
    const d = await call(UsbBridge.requestDevice({ vendorIds }));
    const device = new NativeUsbDevice(d.id, d);
    this.devices.set(d.id, device);
    return device;
  }
  addEventListener(_type: 'disconnect', cb: DisconnectCb) {
    this.listeners.add(cb);
  }
  removeEventListener(_type: 'disconnect', cb: DisconnectCb) {
    this.listeners.delete(cb);
  }
}

let instance: NativeUsb | null = null;

/** `navigator.usb` for the Android app, or null in a browser. */
export function getNativeUsb(): NativeUsb | null {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('UsbBridge')) return null;
  return (instance ??= new NativeUsb());
}

/**
 * hand-trainer-engine.ts
 *
 * Hand training engine for AI Model Studio's Hand tab: finger counting and
 * hand gestures.
 *
 * How it works:
 *   1. MediaPipe Hands (shared with handEngine, downloaded once) finds the 21
 *      finger joints in each frame.
 *   2. hand-features.ts turns them into a shape vector that ignores the
 *      background, lighting, distance and where the hand is in the frame.
 *   3. A KNN classifier stores one vector per recorded frame and, when
 *      guessing, picks the class whose recorded shapes are closest.
 *
 * Same public API as poseTrainerEngine, so the trainer tab and aiEngine's
 * "if AI sees [class]" use either one the same way.
 */
import { handEngine } from './hand-engine';
import { handFeatures, type Point2D } from './hand-features';

let tfRef: any = null;

interface KNNClassifier {
  addExample: (example: any, label: string) => void;
  predictClass: (
    input: any,
    k?: number,
  ) => Promise<{ label: string; confidences: Record<string, number> }>;
  clearClass: (label: string) => void;
  clearAllClasses: () => void;
  getClassExampleCount: () => Record<string, number>;
  getClassifierDataset: () => Record<string, any>;
  setClassifierDataset: (d: Record<string, any>) => void;
  getNumClasses: () => number;
  dispose: () => void;
}

export interface HandPrediction {
  /** '' when no hand is in view. */
  label: string;
  confidence: number;
  allConfidences: Record<string, number>;
}

export type HandPredictionCallback = (result: HandPrediction) => void;

/** Keypoint shape the trainer tab draws (0–1 of the frame). */
export interface HandOverlayPoint {
  x: number;
  y: number;
  score: number;
}

class HandTrainerEngine {
  private classifier: KNNClassifier | null = null;
  private initPromise: Promise<void> | null = null;
  private detector: any = null;
  private predictionInterval: ReturnType<typeof setInterval> | null = null;
  private trackingInterval: ReturnType<typeof setInterval> | null = null;
  private _isInitialised = false;
  /**
   * Tracking, capture and prediction all use the one detector; calls are
   * queued rather than run on top of each other.
   */
  private detectQueue: Promise<unknown> = Promise.resolve();
  private readonly POLL_MS = 150;

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Loads TF.js and the KNN classifier. Pass `withDetector` to also load the
   * hand detector (not needed just to restore a saved dataset).
   */
  async init(withDetector = false): Promise<void> {
    if (!this._isInitialised) {
      // Concurrent callers share one load.
      if (!this.initPromise) {
        this.initPromise = (async () => {
          const [tfModule, knnModule] = await Promise.all([
            import('@tensorflow/tfjs'),
            import('@tensorflow-models/knn-classifier'),
          ]);
          tfRef = tfModule;
          await tfRef.ready();
          this.classifier = knnModule.create() as unknown as KNNClassifier;
          this._isInitialised = true;
        })().catch((err) => {
          this.initPromise = null;
          throw err;
        });
      }
      await this.initPromise;
    }
    if (withDetector && !this.detector) {
      this.detector = await handEngine.getDetector();
    }
  }

  get isInitialised(): boolean {
    return this._isInitialised;
  }

  get hasDetector(): boolean {
    return this.detector !== null;
  }

  dispose(): void {
    this.stopPredicting();
    this.stopTracking();
    this.classifier?.dispose();
    this.classifier = null;
    this.detector = null;
    this._isInitialised = false;
    this.initPromise = null;
  }

  // ── Detection ─────────────────────────────────────────────────────────────

  private sourceSize(source: HTMLVideoElement | HTMLImageElement): { w: number; h: number } {
    const w =
      ('videoWidth' in source ? source.videoWidth : 0) ||
      ('naturalWidth' in source ? source.naturalWidth : 0) ||
      1;
    const h =
      ('videoHeight' in source ? source.videoHeight : 0) ||
      ('naturalHeight' in source ? source.naturalHeight : 0) ||
      1;
    return { w, h };
  }

  /** The first hand's 21 landmarks in pixels, or null when there is no hand. */
  private detect(
    source: HTMLVideoElement | HTMLImageElement,
  ): Promise<Array<Point2D & { score: number }> | null> {
    const run = async () => {
      if (!this.detector) return null;
      if (source instanceof HTMLVideoElement && source.readyState < 2) return null;
      try {
        // Every frame is looked at on its own (no tracking from the last
        // one): the detector is shared with handEngine's hand blocks, which
        // do the same, so neither can disturb the other.
        const hands = (await this.detector.estimateHands(source, {
          staticImageMode: true,
        })) as Array<{ keypoints: Array<{ x: number; y: number; score?: number }> }>;
        const hand = hands?.[0];
        if (!hand || hand.keypoints.length < 21) return null;
        return hand.keypoints.map((k) => ({ x: k.x, y: k.y, score: k.score ?? 1 }));
      } catch {
        return null;
      }
    };
    const result = this.detectQueue.then(run, run);
    this.detectQueue = result.catch(() => null);
    return result;
  }

  /** Feature tensor for the hand in view; null when no hand is found. */
  private async extractFeatures(source: HTMLVideoElement | HTMLImageElement): Promise<any> {
    if (!tfRef) return null;
    const points = await this.detect(source);
    if (!points) return null;
    const feats = handFeatures(points);
    return feats ? tfRef.tensor1d(feats) : null;
  }

  // ── Hand overlay ──────────────────────────────────────────────────────────

  startTracking(videoEl: HTMLVideoElement, onKeypoints: (kps: HandOverlayPoint[]) => void): void {
    if (this.trackingInterval !== null) return;
    let busy = false;
    this.trackingInterval = setInterval(() => {
      // A slow device must not pile up detections faster than it runs them.
      if (busy) return;
      busy = true;
      void this.detect(videoEl).then((points) => {
        busy = false;
        if (this.trackingInterval === null) return;
        if (!points) {
          onKeypoints([]);
          return;
        }
        const { w, h } = this.sourceSize(videoEl);
        onKeypoints(points.map((p) => ({ x: p.x / w, y: p.y / h, score: p.score })));
      });
    }, 100);
  }

  stopTracking(): void {
    if (this.trackingInterval !== null) {
      clearInterval(this.trackingInterval);
      this.trackingInterval = null;
    }
  }

  // ── Training ──────────────────────────────────────────────────────────────

  /** Records the hand in view as one sample. False when no hand was found. */
  async captureFrame(source: HTMLVideoElement | HTMLImageElement, label: string): Promise<boolean> {
    if (!this.classifier) throw new Error('Hand engine not initialised');
    const feat = await this.extractFeatures(source);
    if (!feat) return false;
    this.classifier.addExample(feat, label);
    feat.dispose();
    return true;
  }

  /** Adds an uploaded photo as one sample. False when no hand was found in it. */
  async captureImage(img: HTMLImageElement, label: string): Promise<boolean> {
    return this.captureFrame(img, label);
  }

  getExampleCounts(): Record<string, number> {
    return this.classifier?.getClassExampleCount() ?? {};
  }

  clearClass(label: string): void {
    if (!this.classifier || this.getExampleCounts()[label] === undefined) return;
    this.classifier.clearClass(label);
  }

  renameClass(oldLabel: string, newLabel: string): void {
    if (!this.classifier || oldLabel === newLabel || !newLabel.trim()) return;
    const dataset = this.classifier.getClassifierDataset() ?? {};
    if (dataset[oldLabel]) {
      dataset[newLabel] = dataset[oldLabel];
      delete dataset[oldLabel];
    }
    this.classifier.setClassifierDataset(dataset);
    const counts = (this.classifier as any).classExampleCount as Record<string, number> | undefined;
    if (counts && counts[oldLabel] !== undefined) {
      counts[newLabel] = counts[oldLabel]!;
      delete counts[oldLabel];
    }
    const matrices = (this.classifier as any).classDatasetMatrices as
      | Record<string, unknown>
      | undefined;
    if (matrices && matrices[oldLabel] !== undefined) {
      matrices[newLabel] = matrices[oldLabel];
      delete matrices[oldLabel];
    }
  }

  clearAll(): void {
    this.classifier?.clearAllClasses();
  }

  get isReadyToPredict(): boolean {
    const counts = this.getExampleCounts();
    return Object.keys(counts).filter((k) => (counts[k] ?? 0) > 0).length >= 2;
  }

  // ── Inference ─────────────────────────────────────────────────────────────

  /**
   * Classifies the hand in one frame: whole-percent confidence per class.
   * `{ label: '' }` when no hand is in view; null when there is no model or
   * detector yet.
   */
  async classifyFrame(
    videoEl: HTMLVideoElement,
    k = 5,
  ): Promise<{ label: string; allConfidences: Record<string, number> } | null> {
    if (!this.classifier || !this.detector || this.classifier.getNumClasses() < 2) return null;
    const feat = await this.extractFeatures(videoEl);
    if (!feat) return { label: '', allConfidences: {} };
    try {
      const counts = this.classifier.getClassExampleCount();
      const minSamples = Math.min(...Object.values(counts));
      let kClamped = Math.min(k, Math.max(1, minSamples));
      if (kClamped > 1 && kClamped % 2 === 0) kClamped -= 1;
      const result = await this.classifier.predictClass(feat, kClamped);
      const allConfidences: Record<string, number> = {};
      for (const [label, conf] of Object.entries(result.confidences)) {
        allConfidences[label] = Math.round(conf * 100);
      }
      return { label: result.label, allConfidences };
    } catch {
      return null;
    } finally {
      feat.dispose();
    }
  }

  startPredicting(videoEl: HTMLVideoElement, callback: HandPredictionCallback, k = 5): void {
    if (this.predictionInterval !== null) return;
    let busy = false;
    this.predictionInterval = setInterval(() => {
      if (busy) return;
      busy = true;
      void this.classifyFrame(videoEl, k).then((result) => {
        busy = false;
        if (!result || this.predictionInterval === null) return;
        callback({
          label: result.label,
          confidence: result.allConfidences[result.label] ?? 0,
          allConfidences: result.allConfidences,
        });
      });
    }, this.POLL_MS);
  }

  stopPredicting(): void {
    if (this.predictionInterval !== null) {
      clearInterval(this.predictionInterval);
      this.predictionInterval = null;
    }
  }

  get isPredicting(): boolean {
    return this.predictionInterval !== null;
  }

  // ── Persistence ───────────────────────────────────────────────────────────

  async serializeDataset(): Promise<string | null> {
    if (!this.classifier || !tfRef || this.classifier.getNumClasses() === 0) return null;
    const dataset = this.classifier.getClassifierDataset();
    const serialised: Record<string, number[][]> = {};
    for (const [label, tensor] of Object.entries(dataset)) {
      serialised[label] = await tensor.array();
    }
    return JSON.stringify({ v: 1, classes: serialised });
  }

  deserializeDataset(jsonStr: string): void {
    if (!this.classifier || !tfRef) throw new Error('Hand engine not initialised');
    const parsed = JSON.parse(jsonStr) as { v: number; classes: Record<string, number[][]> };
    this.classifier.clearAllClasses();
    const tensorDataset: Record<string, any> = {};
    for (const [label, vectors] of Object.entries(parsed.classes)) {
      if (vectors.length > 0) tensorDataset[label] = tfRef.tensor2d(vectors);
    }
    this.classifier.setClassifierDataset(tensorDataset);
  }
}

export const handTrainerEngine = new HandTrainerEngine();

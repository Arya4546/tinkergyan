/**
 * PoseTrainerTab.tsx
 *
 * UI for the Pose and Hand training tabs in AI Model Studio. Both work the
 * same way: a detector finds points (17 on the body, or 21 on the hand), the
 * student records frames per class, a KNN learns them, and Preview guesses
 * live. Only the engine, the overlay and the wording differ (see VARIANTS).
 */
import { useState, useRef, useCallback, useEffect } from 'react';
import confetti from 'canvas-confetti';
import {
  Plus,
  MoreVertical,
  Pencil,
  ChevronDown,
  Info,
  PersonStanding,
  Play,
  Square,
  Camera,
  Check,
  Upload,
  Hand,
} from 'lucide-react';
import { poseTrainerEngine } from '../../lib/pose-trainer-engine';
import { handTrainerEngine } from '../../lib/hand-trainer-engine';
import { useAIStore } from '../../stores/ai.store';
import { RobotMascot } from '../illustrations/RobotMascot';
import { aiEngine } from '../../lib/ai-engine';

const COLOR = '#FF6F61';

// Skeleton connections for the 17-keypoint MoveNet model
const SKELETON_PAIRS = [
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10], // arms
  [5, 6],
  [5, 11],
  [6, 12],
  [11, 12], // torso
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16], // legs
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 4], // face
] as [number, number][];

// MediaPipe Hands' 21 points: wrist, then 4 per finger from the palm out.
const HAND_PAIRS = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4], // thumb
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8], // index
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12], // middle
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16], // ring
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20], // pinky
] as [number, number][];

const DEFAULT_POSE_CLASSES = ['Class 1', 'Class 2'];

type TrainerVariant = 'pose' | 'hand';

/** The trainer engine API both tabs use; poseTrainerEngine and handTrainerEngine match it. */
interface KeypointEngine {
  readonly isInitialised: boolean;
  getExampleCounts(): Record<string, number>;
  startTracking(
    video: HTMLVideoElement,
    onKeypoints: (kps: Array<{ x: number; y: number; score: number }>) => void,
  ): void;
  stopTracking(): void;
  captureFrame(video: HTMLVideoElement, label: string): Promise<boolean>;
  captureImage(img: HTMLImageElement, label: string): Promise<boolean>;
  startPredicting(
    video: HTMLVideoElement,
    cb: (r: { label: string; allConfidences: Record<string, number> }) => void,
  ): void;
  stopPredicting(): void;
  clearClass(label: string): void;
  renameClass(oldLabel: string, newLabel: string): void;
  clearAll(): void;
}

interface VariantConfig {
  engine: KeypointEngine;
  /** Loads the detector + classifier this tab needs. */
  prepare: () => Promise<void>;
  pairs: [number, number][];
  /** "pose" / "hand pose" — used in the wording. */
  noun: string;
  samplesLabel: string;
  recordHint: string;
  noSubject: (count: number, names: string) => string;
  noSubjectLive: string;
  tryHint: string;
  howItWorks: string;
  emptyHint: string;
  uploadTitle: string;
}

const VARIANTS: Record<TrainerVariant, VariantConfig> = {
  pose: {
    engine: poseTrainerEngine,
    prepare: async () => {
      // Only MoveNet is needed here — aiEngine.init() would also fetch
      // MobileNet, an image classifier this tab never calls.
      const detector = await aiEngine.ensurePoseDetector();
      await poseTrainerEngine.init(detector);
    },
    pairs: SKELETON_PAIRS,
    noun: 'pose',
    samplesLabel: 'Pose Samples',
    recordHint: 'Strike the pose in the Preview panel, then hold the button.',
    noSubject: (count, names) =>
      `No person found in ${count} photo${count === 1 ? '' : 's'} (${names}) — use photos where the whole body is visible`,
    noSubjectLive: 'Step into view so your whole body is visible.',
    tryHint: 'Strike a pose to see what it thinks.',
    howItWorks:
      'Your computer finds 17 points on your body (nose, elbows, knees and so on) and remembers where they are for each pose. When you strike a pose, it picks the class with the most similar positions. Nothing is uploaded.',
    emptyHint:
      "Click Webcam on a class, then record a few poses for each class. Once you have some, I'll help you train it! 🎉",
    uploadTitle: 'Upload photos of this pose (JPG, PNG, WEBP, BMP, GIF)',
  },
  hand: {
    engine: handTrainerEngine,
    prepare: () => handTrainerEngine.init(true),
    pairs: HAND_PAIRS,
    noun: 'hand pose',
    samplesLabel: 'Hand Samples',
    recordHint:
      'Hold your hand up in the Preview panel, then hold the button. Move it around a little and use both near and far so it learns the shape, not the spot.',
    noSubject: (count, names) =>
      `No hand found in ${count} photo${count === 1 ? '' : 's'} (${names}) — use photos where the hand is clearly visible`,
    noSubjectLive: 'Show your hand to the camera.',
    tryHint: 'Show your hand to see what it thinks.',
    howItWorks:
      'Your computer finds 21 points on your hand (wrist, knuckles and fingertips) and remembers the shape they make for each class: which fingers are up, how they bend. The background, light and where your hand is in the picture do not matter, so it is good at counting fingers and gestures. Nothing is uploaded.',
    emptyHint:
      "Click Webcam on a class, then record your hand for each class (for example one finger, two fingers…). Once you have some, I'll help you train it! 🎉",
    uploadTitle: 'Upload photos of this hand pose (JPG, PNG, WEBP, BMP, GIF)',
  },
};

function savedClassesFor(variant: TrainerVariant): string[] | null {
  const ai = useAIStore.getState();
  return variant === 'hand' ? ai.savedHandClasses : ai.savedPoseClasses;
}

function setModelLoadedFor(variant: TrainerVariant, loaded: boolean): void {
  const ai = useAIStore.getState();
  if (variant === 'hand') ai.setHandModelLoaded(loaded);
  else ai.setPoseModelLoaded(loaded);
}

function saveClassesFor(variant: TrainerVariant, classes: string[]): void {
  useAIStore
    .getState()
    .setSavedProjectAI(variant === 'hand' ? { handClasses: classes } : { poseClasses: classes });
}

function resolvePoseClasses(variant: TrainerVariant): string[] {
  // ONLY this tab's own names — never Image's savedImageClasses.
  const saved = savedClassesFor(variant);
  if (saved && saved.length > 0) return saved;
  const engine = VARIANTS[variant].engine;
  if (engine.isInitialised) {
    const counts = engine.getExampleCounts();
    const existing = Object.keys(counts).filter((k) => (counts[k] ?? 0) > 0);
    if (existing.length > 0) return existing;
  }
  return [...DEFAULT_POSE_CLASSES];
}

/** Photo types accepted for upload — the ones every browser decodes natively. */
const POSE_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'];
const POSE_IMAGE_ACCEPT = POSE_IMAGE_EXTS.map((e) => `.${e}`).join(',');
const MAX_POSE_IMAGE_BYTES = 15 * 1024 * 1024;

function checkPoseImage(file: File): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('video/') || type.startsWith('audio/')) {
    return 'is not a photo — upload a JPG, PNG, WEBP, BMP or GIF image';
  }
  const typeOk = /^image\/(jpeg|png|webp|bmp|gif)$/.test(type);
  if (!typeOk && !POSE_IMAGE_EXTS.includes(ext)) {
    return 'is not a supported image (use JPG, PNG, WEBP, BMP or GIF)';
  }
  if (file.size === 0) return 'is empty';
  if (file.size > MAX_POSE_IMAGE_BYTES) {
    return `is too large (${(file.size / 1024 / 1024).toFixed(0)} MB, max ${MAX_POSE_IMAGE_BYTES / 1024 / 1024} MB)`;
  }
  return null;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode failed'));
    };
    img.src = url;
  });
}

export function PoseTrainerTab() {
  return <KeypointTrainerTab variant="pose" />;
}

export function HandTrainerTab() {
  return <KeypointTrainerTab variant="hand" />;
}

function KeypointTrainerTab({ variant }: { variant: TrainerVariant }) {
  const cfg = VARIANTS[variant];
  const engine = cfg.engine;
  const [classes, setClasses] = useState<string[]>(() => resolvePoseClasses(variant));
  const [editingClass, setEditingClass] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [isIniting, setIsIniting] = useState(false);
  const [isWebcamOn, setIsWebcamOn] = useState(false);
  const [isCapturing, setIsCapturing] = useState<string | null>(null);
  const [uploadingClass, setUploadingClass] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [prediction, setPrediction] = useState<{
    label: string;
    confs: Record<string, number>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Trained only after an explicit Train click (or a restored pose model).
  const [isTrained, setIsTrained] = useState(() =>
    variant === 'hand'
      ? useAIStore.getState().handModelLoaded
      : useAIStore.getState().poseModelLoaded,
  );
  const [menuClass, setMenuClass] = useState<string | null>(null);
  const [openClass, setOpenClass] = useState<string | null>(null);
  const [showHood, setShowHood] = useState(false);
  const [exampleCounts, setExampleCounts] = useState<Record<string, number>>({});
  const [latestKeypoints, setLatestKeypoints] = useState<
    Array<{ x: number; y: number; score: number }>
  >([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const captureIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const syncCounts = useCallback(() => {
    if (engine.isInitialised) {
      setExampleCounts({ ...engine.getExampleCounts() });
    }
  }, [engine]);

  const poseModelLoaded = useAIStore((s) =>
    variant === 'hand' ? s.handModelLoaded : s.poseModelLoaded,
  );
  const savedPoseClasses = useAIStore((s) =>
    variant === 'hand' ? s.savedHandClasses : s.savedPoseClasses,
  );

  const isInitialMount = useRef(true);
  // Persist POSE class names only — never overwrite Image/Audio names.
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    saveClassesFor(variant, classes);
  }, [classes, variant]);

  // Sync from pose-specific store / engine. Never read Image class names.
  useEffect(() => {
    syncCounts();
    if (savedPoseClasses && savedPoseClasses.length > 0) {
      setClasses(savedPoseClasses);
    } else {
      setClasses(resolvePoseClasses(variant));
    }
    setIsTrained(poseModelLoaded);
  }, [syncCounts, poseModelLoaded, savedPoseClasses, variant]);

  // Draw skeleton overlay on canvas
  useEffect(() => {
    const drawSkeleton = () => {
      animFrameRef.current = requestAnimationFrame(drawSkeleton);
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video || !isWebcamOn) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (latestKeypoints.length === 0) return;

      // Draw connections
      ctx.strokeStyle = COLOR;
      ctx.lineWidth = 2;
      for (const [a, b] of cfg.pairs) {
        const kpA = latestKeypoints[a];
        const kpB = latestKeypoints[b];
        if (!kpA || !kpB || (kpA.score ?? 0) < 0.3 || (kpB.score ?? 0) < 0.3) continue;
        ctx.beginPath();
        ctx.moveTo(kpA.x * canvas.width, kpA.y * canvas.height);
        ctx.lineTo(kpB.x * canvas.width, kpB.y * canvas.height);
        ctx.stroke();
      }

      // Draw keypoints
      for (const kp of latestKeypoints) {
        if ((kp.score ?? 0) < 0.3) continue;
        ctx.beginPath();
        ctx.arc(kp.x * canvas.width, kp.y * canvas.height, 4, 0, 2 * Math.PI);
        ctx.fillStyle = 'white';
        ctx.fill();
      }
    };
    if (isWebcamOn) {
      animFrameRef.current = requestAnimationFrame(drawSkeleton);
    }
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isWebcamOn, latestKeypoints, cfg]);

  const handleStartWebcam = useCallback(async () => {
    setIsIniting(true);
    setError(null);
    try {
      await cfg.prepare();

      if (videoRef.current) {
        await aiEngine.startWebcam(videoRef.current);
        setIsWebcamOn(true);
        engine.startTracking(videoRef.current, (keypoints) => {
          setLatestKeypoints(keypoints);
        });
      }
    } catch (e) {
      setError(`Webcam error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setIsIniting(false);
    }
  }, [cfg, engine]);

  const handleStopWebcam = useCallback(() => {
    engine.stopPredicting();
    engine.stopTracking();
    aiEngine.stopWebcam();
    setIsWebcamOn(false);
    setIsTesting(false);
    setPrediction(null);
    setLatestKeypoints([]);
  }, [engine]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      engine.stopPredicting();
      engine.stopTracking();
      if (aiEngine.isWebcamActive) {
        aiEngine.stopWebcam();
      }
    };
  }, [engine]);

  const invalidatePoseTraining = useCallback(() => {
    setIsTrained(false);
    setModelLoadedFor(variant, false);
  }, [variant]);

  const handleCaptureStart = useCallback(
    (className: string) => {
      if (!isWebcamOn || !videoRef.current) return;
      invalidatePoseTraining();
      setIsCapturing(className);
      // One capture at a time: on a slow device the detector can take longer
      // than the 200 ms tick, and queued captures would keep adding samples
      // after the button is released.
      let busy = false;
      const capture = async () => {
        if (!videoRef.current || busy || captureIntervalRef.current === null) return;
        busy = true;
        try {
          const success = await engine.captureFrame(videoRef.current, className);
          if (success) syncCounts();
        } finally {
          busy = false;
        }
      };
      captureIntervalRef.current = setInterval(() => void capture(), 200);
      void capture();
    },
    [isWebcamOn, syncCounts, invalidatePoseTraining, engine],
  );

  const handleCaptureStop = useCallback(() => {
    setIsCapturing(null);
    if (captureIntervalRef.current) {
      clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
  }, []);

  const startTesting = useCallback(() => {
    if (!videoRef.current || !isWebcamOn) return;
    engine.startPredicting(videoRef.current, (result) => {
      setPrediction({ label: result.label, confs: result.allConfidences });
    });
    setIsTesting(true);
  }, [isWebcamOn, engine]);

  const stopTesting = useCallback(() => {
    engine.stopPredicting();
    setIsTesting(false);
    setPrediction(null);
  }, [engine]);

  /**
   * Adds uploaded photos to a class — one pose sample per photo, found by the
   * same detector the webcam uses. A photo with no person in it is skipped and
   * reported rather than silently counted.
   */
  const handlePoseUpload = useCallback(
    async (className: string, files: File[]) => {
      if (files.length === 0 || uploadingClass || isCapturing) return;
      setError(null);
      setNotice(null);
      // Refuse unsupported files first — no need to load the pose model for them.
      const problems: string[] = [];
      const valid: File[] = [];
      for (const file of files) {
        const problem = checkPoseImage(file);
        if (problem) problems.push(`"${file.name}" ${problem}`);
        else valid.push(file);
      }
      if (valid.length === 0) {
        const shown = problems.slice(0, 3).join('. ');
        setError(problems.length > 3 ? `${shown} (+${problems.length - 3} more)` : shown);
        return;
      }
      setUploadingClass(className);
      // The detector is shared with live tracking and prediction; keep them
      // off it while photos are processed so their state cannot interleave.
      stopTesting();
      engine.stopTracking();
      const noPerson: string[] = [];
      let added = 0;
      try {
        await cfg.prepare();
        for (let i = 0; i < valid.length; i++) {
          const file = valid[i]!;
          setUploadProgress(`${i + 1} / ${valid.length}`);
          try {
            const img = await loadImage(file);
            if (await engine.captureImage(img, className)) added += 1;
            else noPerson.push(file.name);
          } catch {
            problems.push(`"${file.name}" could not be opened as an image`);
          }
        }
      } catch (e) {
        problems.push(
          `${variant === 'hand' ? 'Hand' : 'Pose'} model error: ${e instanceof Error ? e.message : String(e)}`,
        );
      } finally {
        syncCounts();
        if (added > 0) invalidatePoseTraining();
        setUploadingClass(null);
        setUploadProgress('');
        // Resume the live skeleton if the camera is still on.
        if (isWebcamOn && videoRef.current) {
          engine.startTracking(videoRef.current, (keypoints) => {
            setLatestKeypoints(keypoints);
          });
        }
      }
      const messages = [...problems];
      if (noPerson.length > 0) {
        const names = noPerson.slice(0, 2).join(', ');
        messages.push(
          cfg.noSubject(noPerson.length, `${names}${noPerson.length > 2 ? ', …' : ''}`),
        );
      }
      if (messages.length > 0) {
        const shown = messages.slice(0, 3).join('. ');
        setError(messages.length > 3 ? `${shown} (+${messages.length - 3} more)` : shown);
      }
      if (added > 0) setNotice(`Added ${added} ${cfg.noun} sample${added === 1 ? '' : 's'}.`);
    },
    [
      uploadingClass,
      isCapturing,
      isWebcamOn,
      stopTesting,
      syncCounts,
      invalidatePoseTraining,
      engine,
      cfg,
      variant,
    ],
  );

  const handleToggleTest = useCallback(() => {
    if (!isWebcamOn || !videoRef.current) return;
    if (isTesting) {
      stopTesting();
    } else {
      startTesting();
    }
  }, [isWebcamOn, isTesting, stopTesting, startTesting]);

  const canTest = classes.filter((c) => (exampleCounts[c] ?? 0) > 0).length >= 2;

  // When model is trained and webcam is on, keep preview prediction active
  useEffect(() => {
    if (isTrained && isWebcamOn && !isCapturing && !isTesting) {
      startTesting();
    }
  }, [isTrained, isWebcamOn, isCapturing, isTesting, startTesting]);

  // If poses are deleted such that there are fewer than 2 classes with data, invalidate trained state
  useEffect(() => {
    if (isTrained && !canTest) {
      invalidatePoseTraining();
      stopTesting();
    }
  }, [isTrained, canTest, stopTesting, invalidatePoseTraining]);

  const CLASS_COLORS = ['#f59e0b', '#e11d48', '#10b981', '#6366f1', '#0ea5e9', '#a855f7'];
  const totalSamples = classes.reduce((sum, c) => sum + (exampleCounts[c] ?? 0), 0);
  // Progressive reveal, like the Image tab: Training appears once there is
  // something to train on, and Preview once a model is trained. The one
  // exception is while the camera is on (or starting): the live video that
  // shows the student their own pose is drawn inside Preview, so hiding it
  // then would leave them recording blind. It stays mounted (just hidden) so
  // the <video> element exists when the camera starts.
  const showTraining = totalSamples > 0;
  const showPreview = isTrained || isWebcamOn || isIniting;
  const gridCols =
    showTraining && showPreview
      ? 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px_340px]'
      : showTraining
        ? 'grid-cols-1 md:grid-cols-[minmax(0,1fr)_280px]'
        : showPreview
          ? 'grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px]'
          : 'grid-cols-[minmax(0,1fr)]';

  const card =
    'bg-white dark:bg-[#1b1b33] rounded-xl shadow-[0_2px_12px_rgba(20,20,40,0.06)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.35)] border border-slate-100 dark:border-white/5';
  const muted = 'text-slate-500 dark:text-white/50';
  const tile =
    'flex flex-col items-center justify-center gap-1.5 w-20 h-[72px] shrink-0 rounded-xl border border-[#FF6F61]/20 dark:border-[#FF6F61]/20 bg-[#FFEDEA] dark:bg-[#FF6F61]/15 text-[#FF6F61] dark:text-[#FFAB9E] hover:bg-[#FFDDD6] dark:hover:bg-[#FF6F61]/25 hover:border-[#FF6F61]/40 hover:scale-105 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100 transition-all';
  const primaryBtn =
    'bg-gradient-to-b from-[#FF7A6D] to-[#FF6F61] text-white shadow-[0_3px_10px_-2px_rgba(255,111,97,0.55)] hover:shadow-[0_5px_16px_-2px_rgba(255,111,97,0.65)] hover:-translate-y-0.5 active:translate-y-0 disabled:bg-none disabled:shadow-none disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-white/10 dark:disabled:text-white/30 transition-all';
  const grayBtn =
    'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-white/80 transition-colors';

  const handleRenameClass = useCallback(
    (oldName: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed || trimmed === oldName) {
        setEditingClass(null);
        return;
      }
      if (classes.includes(trimmed)) {
        setEditingClass(null);
        return;
      }
      engine.renameClass(oldName, trimmed);
      const nextClasses = classes.map((c) => (c === oldName ? trimmed : c));
      setClasses(nextClasses);
      saveClassesFor(variant, nextClasses);
      if (openClass === oldName) setOpenClass(trimmed);
      if (isCapturing === oldName) setIsCapturing(trimmed);
      setEditingClass(null);
      syncCounts();
    },
    [classes, openClass, isCapturing, syncCounts, engine, variant],
  );

  const handleTrain = async () => {
    // The pose model learns as you record, so training confirms there is enough data
    // and automatically starts live guessing in the Preview panel.
    if (canTest) {
      setIsTrained(true);
      // Persist trained flag so remounting the tab after leaving it keeps
      // "Model Trained" instead of resetting to untrained.
      setModelLoadedFor(variant, true);
      void confetti({
        particleCount: 70,
        spread: 65,
        origin: { y: 0.6 },
        colors: ['#FF6F61', '#E8584A', '#FFAB9E', '#ffffff'],
      });
      if (!isWebcamOn) {
        await handleStartWebcam();
      }
      startTesting();
    }
  };

  return (
    <div className="flex-1 flex justify-center items-stretch py-4 px-3 sm:py-10 sm:px-6 min-h-[calc(100vh-96px)]">
      <div className={`w-full max-w-[1400px] grid ${gridCols} gap-5 md:gap-9 items-stretch`}>
        {/* ── Classes ── */}
        <section className="min-w-0 flex flex-col gap-5">
          {classes.map((className, classIdx) => {
            const count = exampleCounts[className] ?? 0;
            const isOpen = openClass === className;
            const classColor = CLASS_COLORS[classIdx % CLASS_COLORS.length];
            return (
              <div
                key={className}
                className={`${card} overflow-hidden border-l-[5px]`}
                style={{ borderLeftColor: classColor }}
              >
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-white/10">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: classColor }}
                    />
                    {editingClass === className ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenameClass(className, editingValue);
                        }}
                        className="flex items-center gap-1.5 min-w-0"
                      >
                        <input
                          autoFocus
                          type="text"
                          value={editingValue}
                          onChange={(e) => setEditingValue(e.target.value)}
                          onBlur={(e) => {
                            const next = e.relatedTarget as HTMLElement | null;
                            if (next && e.currentTarget.form?.contains(next)) return;
                            handleRenameClass(className, editingValue);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleRenameClass(className, editingValue);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingClass(null);
                            }
                          }}
                          className="font-heading font-semibold text-lg md:text-xl bg-white dark:bg-[#1b1b33] px-2 py-0.5 rounded border border-[#FF6F61] outline-none text-slate-800 dark:text-white min-w-0"
                        />
                        <button
                          type="submit"
                          className="p-1 rounded text-emerald-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 shrink-0"
                          title="Save name"
                        >
                          <Check size={16} />
                        </button>
                      </form>
                    ) : (
                      <div
                        className="flex items-center gap-2 min-w-0 cursor-pointer group/title"
                        onClick={() => {
                          setEditingClass(className);
                          setEditingValue(className);
                        }}
                        title="Click to rename"
                      >
                        <span className="font-heading font-semibold text-xl text-slate-800 dark:text-white truncate">
                          {className}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingClass(className);
                            setEditingValue(className);
                          }}
                          title="Rename class"
                          className="p-1 rounded text-slate-400 group-hover/title:text-slate-700 dark:group-hover/title:text-white hover:text-slate-600 transition-colors shrink-0"
                        >
                          <Pencil size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="relative">
                    <button
                      onClick={() => setMenuClass(menuClass === className ? null : className)}
                      title="Class options"
                      className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
                    >
                      <MoreVertical size={16} />
                    </button>
                    {menuClass === className && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setMenuClass(null)} />
                        <div className="absolute right-0 top-full mt-1 z-20 w-56 rounded-lg bg-white dark:bg-[#24244a] shadow-lg border border-slate-200 dark:border-white/10 py-1">
                          <button
                            onClick={() => {
                              setMenuClass(null);
                              setEditingClass(className);
                              setEditingValue(className);
                            }}
                            className="w-full px-3 py-2 text-sm text-left hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-2 text-slate-700 dark:text-white/80"
                          >
                            <Pencil size={13} className="text-slate-400" />
                            Rename class
                          </button>
                          <button
                            disabled={count === 0}
                            onClick={() => {
                              setMenuClass(null);
                              engine.clearClass(className);
                              invalidatePoseTraining();
                              syncCounts();
                            }}
                            className="w-full px-3 py-2 text-sm text-left hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-40"
                          >
                            Delete all samples
                            <span className={`block text-xs ${muted}`}>{count} samples</span>
                          </button>
                          <button
                            disabled={classes.length <= 2}
                            onClick={() => {
                              setMenuClass(null);
                              engine.clearClass(className);
                              setClasses((p) => p.filter((c) => c !== className));
                              invalidatePoseTraining();
                              syncCounts();
                            }}
                            className="w-full px-3 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-40"
                          >
                            Delete this class
                            <span className={`block text-xs ${muted}`}>
                              {classes.length <= 2
                                ? 'You need at least 2 classes'
                                : 'Removes the class and its samples'}
                            </span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {isOpen && isWebcamOn ? (
                  <div className="px-5 py-4 space-y-3 bg-[#FFEDEA]/60 dark:bg-[#FF6F61]/10">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-[#FF6F61] dark:text-[#FFAB9E]">
                        Webcam
                      </span>
                      <button
                        onClick={() => setOpenClass(null)}
                        className="text-xs font-medium text-[#FF6F61] hover:underline"
                      >
                        Done
                      </button>
                    </div>
                    <p className={`text-sm ${muted}`}>
                      {count} {cfg.samplesLabel}
                    </p>
                    <button
                      onMouseDown={() => handleCaptureStart(className)}
                      onMouseUp={handleCaptureStop}
                      onMouseLeave={handleCaptureStop}
                      onTouchStart={() => handleCaptureStart(className)}
                      onTouchEnd={handleCaptureStop}
                      className={`w-full py-2.5 rounded-md text-sm font-semibold select-none ${
                        isCapturing === className ? 'bg-red-500 text-white' : primaryBtn
                      }`}
                    >
                      {isCapturing === className ? 'Recording…' : 'Hold to Record'}
                    </button>
                    <p className={`text-xs ${muted}`}>{cfg.recordHint}</p>
                  </div>
                ) : (
                  <div className="px-5 py-4 space-y-3">
                    <p className={`text-sm ${muted}`}>
                      {count === 0 ? `Add ${cfg.samplesLabel}:` : `${count} ${cfg.samplesLabel}`}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          if (!isWebcamOn) await handleStartWebcam();
                          setOpenClass(className);
                        }}
                        disabled={isIniting}
                        className={tile}
                      >
                        <Camera size={20} />
                        <span className="text-[11px] font-medium">Webcam</span>
                      </button>
                      <button
                        onClick={() => fileInputRefs.current[className]?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          void handlePoseUpload(className, Array.from(e.dataTransfer.files));
                        }}
                        disabled={isIniting || uploadingClass !== null}
                        title={cfg.uploadTitle}
                        className={tile}
                      >
                        <Upload size={20} />
                        <span className="text-[11px] font-medium tabular-nums">
                          {uploadingClass === className ? uploadProgress || '…' : 'Upload'}
                        </span>
                      </button>
                      <input
                        ref={(el) => {
                          fileInputRefs.current[className] = el;
                        }}
                        type="file"
                        accept={POSE_IMAGE_ACCEPT}
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const picked = Array.from(e.target.files ?? []);
                          e.target.value = '';
                          if (picked.length) void handlePoseUpload(className, picked);
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          <button
            onClick={() => {
              let nextNum = classes.length + 1;
              let nextName = `Class ${nextNum}`;
              while (classes.includes(nextName)) {
                nextNum++;
                nextName = `Class ${nextNum}`;
              }
              const next = [...classes, nextName];
              setClasses(next);
              saveClassesFor(variant, next);
            }}
            className="w-full py-5 rounded-xl border-2 border-dashed border-slate-300 dark:border-white/15 text-slate-500 dark:text-white/50 text-base flex items-center justify-center gap-2 hover:border-[#FF6F61] hover:text-[#FF6F61] hover:bg-[#FFEDEA]/50 dark:hover:bg-[#FF6F61]/10 hover:scale-[1.01] active:scale-[0.99] transition-all"
          >
            <Plus size={18} /> Add a class
          </button>
          <div className="flex justify-end pt-1">
            <button
              onClick={() => {
                engine.clearAll();
                stopTesting();
                setClasses([...DEFAULT_POSE_CLASSES]);
                saveClassesFor(variant, [...DEFAULT_POSE_CLASSES]);
                setModelLoadedFor(variant, false);
                setIsTrained(false);
                syncCounts();
              }}
              className={`text-xs font-medium px-3 py-1.5 rounded-md hover:text-red-500 hover:bg-red-500/10 transition-colors ${muted}`}
            >
              Start over
            </button>
          </div>

          {!showTraining && (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <RobotMascot className="w-24 opacity-90" />
              <p className={`text-sm max-w-xs ${muted}`}>{cfg.emptyHint}</p>
            </div>
          )}
        </section>

        {/* ── Training ── */}
        {showTraining && (
          <section className="flex flex-col pt-1 h-full animate-pop-in">
            <div className={`${card} p-5 flex-1 flex flex-col gap-4`}>
              <h2 className="text-lg font-semibold">Training</h2>
              <button
                onClick={handleTrain}
                disabled={!canTest || isTrained}
                className={`w-full py-2 rounded-md text-sm font-semibold ${isTrained ? grayBtn : primaryBtn}`}
              >
                {isTrained ? 'Model Trained' : 'Train Model'}
              </button>
              <p className={`text-xs leading-relaxed ${muted}`}>
                {isTrained
                  ? 'Your samples were learned as you recorded them. Try them in the Preview.'
                  : canTest
                    ? 'Press Train Model when every class has samples recorded.'
                    : 'Record samples for at least 2 classes first.'}
              </p>
              <div className="border-t border-slate-100 dark:border-white/10 pt-3">
                <button
                  onClick={() => setShowHood((v) => !v)}
                  className="w-full flex items-center justify-between text-sm font-medium text-slate-700 dark:text-white/80"
                >
                  <span className="flex items-center gap-1.5">
                    <Info size={14} /> How does this work?
                  </span>
                  <ChevronDown
                    size={15}
                    className={`transition-transform ${showHood ? 'rotate-180' : ''}`}
                  />
                </button>
                {showHood && (
                  <p className={`text-xs leading-relaxed mt-2 ${muted}`}>{cfg.howItWorks}</p>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── Preview ── */}
        <section className={`flex flex-col pt-1 h-full ${showPreview ? '' : 'hidden'}`}>
          <div className={`${card} overflow-hidden h-full flex flex-col`}>
            <div className="px-5 py-4">
              <h2 className="text-lg font-semibold">Preview</h2>
            </div>
            <div className="px-5 pb-4 space-y-3 border-t border-slate-100 dark:border-white/10 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700 dark:text-white/80">Input</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => (isWebcamOn ? handleStopWebcam() : void handleStartWebcam())}
                    disabled={isIniting}
                    title={isWebcamOn ? 'Turn camera off' : 'Turn camera on'}
                    className={`relative w-9 h-5 rounded-full transition-colors ${isWebcamOn ? 'bg-[#FF6F61]' : 'bg-slate-300 dark:bg-white/20'}`}
                  >
                    <span
                      className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${isWebcamOn ? 'left-[18px]' : 'left-0.5'}`}
                    />
                  </button>
                  <span className={`text-xs font-medium ${muted}`}>
                    {isIniting ? 'Starting…' : isWebcamOn ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>
              <div className="relative aspect-square rounded-md bg-slate-900 overflow-hidden">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                  style={{ transform: 'scaleX(-1)' }}
                />
                <canvas
                  ref={canvasRef}
                  width={640}
                  height={640}
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                  style={{ transform: 'scaleX(-1)' }}
                />
                {!isWebcamOn && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/50">
                    {variant === 'hand' ? <Hand size={24} /> : <PersonStanding size={24} />}
                    <span className="text-xs">Turn on your camera</span>
                  </div>
                )}
                {isCapturing && (
                  <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-red-500 text-white text-[11px] font-semibold">
                    Recording: {isCapturing}
                  </div>
                )}
              </div>
              {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
              {notice && !error && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>
              )}
              {isWebcamOn && isTrained && (
                <button
                  onClick={handleToggleTest}
                  className={`w-full py-2 rounded-md text-sm font-semibold flex items-center justify-center gap-2 ${
                    isTesting
                      ? 'bg-red-500 text-white'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {isTesting ? <Square size={12} /> : <Play size={12} />}
                  {isTesting ? 'Stop guessing' : 'Start guessing'}
                </button>
              )}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 dark:border-white/10 space-y-3">
              <span className="text-sm font-medium text-slate-700 dark:text-white/80">Output</span>
              {!isTesting || !prediction ? (
                <p className={`text-xs ${muted}`}>
                  {isTrained
                    ? cfg.tryHint
                    : 'You must train a model before you can preview it here.'}
                </p>
              ) : !prediction.label ? (
                <p className={`text-xs ${muted}`}>{cfg.noSubjectLive}</p>
              ) : (
                <div className="space-y-2">
                  {classes.map((label, idx) => {
                    const conf = prediction.confs[label] ?? 0;
                    const color = CLASS_COLORS[idx % CLASS_COLORS.length]!;
                    return (
                      <div
                        key={label}
                        className={`relative h-9 rounded-md bg-slate-50 dark:bg-white/5 overflow-hidden flex items-center px-3 ${
                          label === prediction.label ? 'ring-2 ring-[#FF6F61]' : ''
                        }`}
                      >
                        <div
                          className="absolute inset-y-0 left-0"
                          style={{ width: `${conf}%`, backgroundColor: color, opacity: 0.25 }}
                        />
                        <span className="relative text-sm font-semibold" style={{ color }}>
                          {label}
                        </span>
                        <span className="relative ml-auto text-xs font-semibold" style={{ color }}>
                          {conf}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
